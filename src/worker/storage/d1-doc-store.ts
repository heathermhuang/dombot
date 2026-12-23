import {
  CREDENTIALS_NAMESPACE,
  MARKET_CREDENTIALS_NAMESPACE,
} from '../../core/storage/names';
import { PROXIES_NAMESPACE } from '../../shared/proxy';
import { EncryptedDocStore } from '../../core/storage/encrypted';
import { sha256Hex } from '../../shared/sha256';
import { tenantDataCipher, tenantLegacyFingerprint } from '../keys';
import type {
  DocChange,
  DocCollectionCheck,
  DocPut,
  DocReadGuard,
  DocStore,
  DocUpdate,
  DocUpdateResult,
  DocWriteCheck,
  DocWriteCondition,
} from '../../core/storage/doc-store';

// DocStore over a D1 database: one `docs` table (migrations/0001_docs.sql).
// Strongly consistent, and the same table works on any SQL database if
// another host wants it. `loadAll` fetches every row in one query so a
// request can hydrate all namespaces with a single round trip.

export interface D1DocumentKey {
  ns: string;
  key: string;
}

export interface D1DocumentVersion extends D1DocumentKey {
  value: string | null;
}

interface Row extends D1DocumentKey {
  value: string;
}

type DocumentVersion = D1DocumentVersion | { ns: string; count: number };

interface WriteGuard {
  check: (versions: readonly D1DocumentVersion[]) => D1PreparedStatement;
  dependencies: (document: D1DocumentKey) => readonly D1DocumentKey[];
}

function documentId({ ns, key }: D1DocumentKey): string {
  return JSON.stringify([ns, key]);
}

const UPSERT_PREFIX = 'INSERT INTO docs (ns, key, value, updated_at) ';
const UPSERT_SUFFIX =
  'ON CONFLICT (ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at';
const UPSERT = UPSERT_PREFIX + 'VALUES (?1, ?2, ?3, ?4) ' + UPSERT_SUFFIX;
const UPSERT_WHERE_CURRENT =
  UPSERT_PREFIX +
  'SELECT ?1, ?2, ?3, ?4 WHERE (SELECT value FROM docs WHERE ns = ?5 AND key = ?6) IS ?7 ';
const UPSERT_IF_CURRENT =
  UPSERT_WHERE_CURRENT + UPSERT_SUFFIX + ' RETURNING key';
// Raw values contain the authenticated envelope and act as row versions.
function versionsMatch(parameter: number): string {
  return `NOT EXISTS (
    SELECT 1 FROM json_each(?${parameter}) AS expected
    WHERE CASE WHEN json_type(expected.value, '$.count') IS NOT NULL THEN (
      SELECT COUNT(*) FROM docs WHERE ns = json_extract(expected.value, '$.ns')
    ) != json_extract(expected.value, '$.count')
    ELSE (
      SELECT value FROM docs
      WHERE ns = json_extract(expected.value, '$.ns')
        AND key = json_extract(expected.value, '$.key')
    ) IS NOT json_extract(expected.value, '$.value') END
  )`;
}
const UPSERT_WITH_DEPENDENCIES =
  UPSERT_WHERE_CURRENT +
  'AND ' +
  versionsMatch(8) +
  ' ' +
  UPSERT_SUFFIX +
  ' RETURNING key';

/** Statements per `db.batch` call in `putMany`. */
const PUT_BATCH_SIZE = 100;

export class DocumentCollectionChanged extends Error {
  constructor() {
    super('The document collection changed before the batch was saved.');
  }
}

/** Host-owned reads that can share the document admission transaction. */
export class D1ReadGuard implements DocReadGuard {
  constructor(
    readonly db: D1Database,
    private readonly prepare: () => D1PreparedStatement | D1PreparedStatement[],
    readonly isLive: () => boolean = () => true,
  ) {}

  async isCurrent(
    additional: readonly D1PreparedStatement[] = [],
  ): Promise<boolean> {
    if (!this.isLive()) return false;
    const prepared = this.prepare();
    const selected = Array.isArray(prepared) ? prepared : [prepared];
    if (!selected.length) return false;
    const statements = [...additional, ...selected];
    if (statements.length === 1)
      return Boolean(await statements[0].first()) && this.isLive();
    const results = await this.db.batch(statements);
    return (
      results.length === statements.length &&
      results.every((result) => result.results.length > 0) &&
      this.isLive()
    );
  }
}

export class D1DocStore implements DocStore {
  constructor(private readonly db: D1Database) {}

  private guardedScope?: { guard: WriteGuard; snapshot?: Map<string, string> };

  private collectionScope?: { namespaces: ReadonlySet<string>; rows?: Row[] };

  /** Compare collection membership and values from the next hydration. */
  async withCollectionSnapshot<T>(
    namespaces: readonly string[],
    work: () => Promise<T>,
  ): Promise<T> {
    this.collectionScope = { namespaces: new Set(namespaces) };
    try {
      return await work();
    } finally {
      this.collectionScope = undefined;
    }
  }

  /** The Worker holds its request lock until this scope has drained writes. */
  async withWriteGuard<T>(
    guard: WriteGuard,
    work: () => Promise<T>,
  ): Promise<T> {
    this.guardedScope = { guard };
    try {
      return await work();
    } finally {
      this.guardedScope = undefined;
    }
  }

  private async guardedBatch<T>(
    statements: D1PreparedStatement[],
    changes: D1DocumentVersion[],
    committed: (results: D1Result<T>[]) => boolean = () => true,
  ): Promise<D1Result<T>[]> {
    const scope = this.guardedScope;
    if (!scope) return this.db.batch<T>(statements);
    const { guard, snapshot } = scope;
    if (!snapshot)
      throw new Error('Guarded document writes require hydration.');

    const checks = changes.map((change) =>
      guard.check(
        [change, ...guard.dependencies(change)].map(({ ns, key }) => ({
          ns,
          key,
          value: snapshot.get(documentId({ ns, key })) ?? null,
        })),
      ),
    );
    const result = (await this.db.batch<T>([...checks, ...statements])).slice(
      checks.length,
    );
    if (committed(result)) {
      for (const change of changes) {
        const id = documentId(change);
        if (change.value === null) snapshot.delete(id);
        else snapshot.set(id, change.value);
      }
    }
    return result;
  }

  private async write<T>(
    statement: D1PreparedStatement,
    change: D1DocumentVersion,
  ): Promise<D1Result<T>> {
    if (!this.guardedScope) return statement.run<T>();
    const [result] = await this.guardedBatch<T>([statement], [change]);
    return result;
  }

  private readRow(ns: string, key: string) {
    return this.db
      .prepare('SELECT value FROM docs WHERE ns = ?1 AND key = ?2')
      .bind(ns, key)
      .first<{ value: string }>();
  }

  async get(ns: string, key: string): Promise<unknown | null> {
    const row = await this.readRow(ns, key);
    return row ? (JSON.parse(row.value) as unknown) : null;
  }

  async captureWriteCondition(
    checks: readonly DocWriteCheck[],
  ): Promise<DocWriteCondition | null> {
    if (!checks.length)
      throw new Error('A write condition needs at least one document.');
    const originals = await this.captureRows(checks);
    if (!originals) return null;
    const versions = JSON.stringify(originals);
    const isCurrent: DocWriteCondition['isCurrent'] = async (
      projected,
      guard,
    ) => {
      const expected = projected?.length
        ? await this.collectVersions(originals, undefined, projected)
        : versions;
      if (expected === null) return false;
      const admission = this.versionAdmission(expected);
      if (!guard) return Boolean(await admission.first());
      return guard instanceof D1ReadGuard && guard.db === this.db
        ? guard.isCurrent([admission])
        : false;
    };
    const commit: DocWriteCondition['commit'] = async (
      changes,
      collection,
      projected,
    ) => {
      if (
        this.guardedScope &&
        changes.some((change) => 'delete' in change && change.prefix)
      )
        throw new Error('A guarded document write cannot delete by prefix.');

      const scoped = this.collectionScope;
      const snapshot = this.collectionVersions();
      const namespaces = collection
        ? 'ns' in collection
          ? [collection]
          : collection
        : [];
      const expected =
        scoped || namespaces.length || projected?.length
          ? await this.collectVersions(
              [...originals, ...snapshot],
              namespaces,
              projected,
            )
          : versions;
      if (expected === null) return false;
      const check = () => this.versionAdmission(expected);
      if (!changes.length) return Boolean(await check().first());

      const dependent = (change: DocChange) =>
        scoped?.namespaces.has(change.ns) ||
        namespaces.some(({ ns }) => ns === change.ns) ||
        [...checks, ...(projected ?? [])].some(
          ({ ns, key }) =>
            change.ns === ns &&
            ('delete' in change && change.prefix
              ? key.startsWith(change.key)
              : change.key === key),
        );
      const finalChanges = changes.filter(dependent);
      if (new Set(finalChanges.map(documentId)).size !== finalChanges.length)
        throw new Error(
          'A conditional batch can change each condition row only once.',
        );

      const now = Date.now();
      const statement = (change: DocChange): D1PreparedStatement => {
        if ('delete' in change) {
          if (change.prefix && !change.key)
            throw new Error('A document key prefix must be nonempty.');
          const selection = change.prefix
            ? 'substr(key, 1, length(?2)) = ?2'
            : 'key = ?2';
          return this.db
            .prepare(
              `DELETE FROM docs WHERE ns = ?1 AND ${selection} AND ${versionsMatch(3)}`,
            )
            .bind(change.ns, change.key, expected);
        }
        return this.db
          .prepare(
            UPSERT_PREFIX +
              'SELECT ?1, ?2, ?3, ?4 WHERE ' +
              versionsMatch(5) +
              ' ' +
              UPSERT_SUFFIX,
          )
          .bind(
            change.ns,
            change.key,
            JSON.stringify(change.value),
            now,
            expected,
          );
      };

      // Observe the same original versions until the final statement. If the
      // batch replaces two condition rows, a single multi-row upsert changes
      // them together.
      const writes = changes
        .filter((change) => !dependent(change))
        .map(statement);
      if (finalChanges.length <= 1) {
        writes.push(...finalChanges.map(statement));
      } else {
        const deletes = finalChanges.filter((change) => 'delete' in change);
        if (deletes.length > 1 || deletes[0]?.prefix)
          throw new Error(
            'A conditional batch can release only one condition row alongside replacements.',
          );
        const rows = finalChanges
          .filter((change): change is DocPut => !('delete' in change))
          .map(({ ns, key, value }) => ({
            ns,
            key,
            value: JSON.stringify(value),
          }));
        writes.push(
          this.db
            .prepare(
              `
          WITH admission AS MATERIALIZED (SELECT ${versionsMatch(2)} AS allowed)
          INSERT INTO docs (ns, key, value, updated_at)
          SELECT json_extract(input.value, '$.ns'), json_extract(input.value, '$.key'),
                 json_extract(input.value, '$.value'), ?3
          FROM json_each(?1) AS input, admission WHERE allowed
          ${UPSERT_SUFFIX}
        `,
            )
            .bind(JSON.stringify(rows), expected, now),
        );
        // Run immediately after the guarded upsert, in the same D1 transaction.
        // A rejected upsert changes zero rows, so it cannot release the profile.
        if (deletes.length) {
          const [{ ns, key }] = deletes;
          writes.push(
            this.db
              .prepare(
                'DELETE FROM docs WHERE ns = ?1 AND key = ?2 AND changes() = ?3',
              )
              .bind(ns, key, rows.length),
          );
        }
      }
      const [result] = await this.guardedBatch(
        [check(), ...writes],
        changes.map(({ ns, key, ...change }) => ({
          ns,
          key,
          value: 'delete' in change ? null : JSON.stringify(change.value),
        })),
        ([admission]) => admission.results.length > 0,
      );
      if (scoped && !result.results.length)
        throw new DocumentCollectionChanged();
      return result.results.length > 0;
    };
    return {
      isCurrent,
      fingerprint: async (ns, key) => {
        const value = originals.find(
          (row) => row?.ns === ns && row.key === key,
        )?.value;
        return value == null ? null : sha256Hex(value);
      },
      commit,
      update: (ns, key, transform, collection, projected) =>
        this.updateDocument(
          ns,
          key,
          transform,
          originals,
          collection,
          projected,
        ),
    };
  }

  private async captureRows(checks: readonly DocWriteCheck[]) {
    const snapshots = await Promise.all(
      checks.map(async ({ ns, key, matches }) => {
        const value = (await this.readRow(ns, key))?.value ?? null;
        return (await matches(value === null ? null : JSON.parse(value)))
          ? { ns, key, value }
          : null;
      }),
    );
    const accepted = snapshots.filter((row) => row !== null);
    return accepted.length === snapshots.length ? accepted : null;
  }

  private collectionVersions(): DocumentVersion[] {
    const scope = this.collectionScope;
    if (!scope) return [];
    if (!scope.rows) throw new Error('Collection writes require hydration.');
    const counts = new Map([...scope.namespaces].map((ns) => [ns, 0]));
    for (const { ns } of scope.rows) counts.set(ns, (counts.get(ns) ?? 0) + 1);
    return [
      ...scope.rows,
      ...Array.from(counts, ([ns, count]) => ({ ns, count })),
    ];
  }

  private async collectVersions(
    originals: readonly DocumentVersion[],
    collections: readonly DocCollectionCheck[] = [],
    projected: readonly DocWriteCheck[] = [],
  ): Promise<string | null> {
    const current = await this.captureRows(projected);
    if (!current) return null;
    const versions: DocumentVersion[] = [...originals, ...current];
    for (const collection of collections) {
      const { ns } = collection;
      const rows = await this.readNamespaceRows(ns);
      const values = Object.fromEntries(
        rows.map(({ key, value }) => [key, JSON.parse(value)]),
      );
      if (!(await collection.matches(values))) return null;
      versions.push(
        { ns, count: rows.length },
        ...rows.map((row) => ({ ns, ...row })),
      );
    }
    return JSON.stringify(versions);
  }

  private versionAdmission(versions: string): D1PreparedStatement {
    return this.db.prepare('SELECT 1 WHERE ' + versionsMatch(1)).bind(versions);
  }

  async update(
    ns: string,
    key: string,
    transform: DocUpdate,
  ): Promise<unknown | null> {
    return (await this.updateDocument(ns, key, transform))?.value ?? null;
  }

  private async updateDocument(
    ns: string,
    key: string,
    transform: DocUpdate,
    dependencies?: readonly D1DocumentVersion[],
    collection?: DocCollectionCheck,
    projected?: readonly DocWriteCheck[],
  ): Promise<DocUpdateResult | null> {
    if (this.guardedScope || this.collectionScope)
      throw new Error('Guarded document changes require a batch.');

    const statement = this.db.prepare(
      dependencies || collection || projected?.length
        ? UPSERT_WITH_DEPENDENCIES
        : UPSERT_IF_CURRENT,
    );
    const versions = dependencies && JSON.stringify(dependencies);
    for (let attempt = 0; attempt < 3; attempt++) {
      const expected =
        collection || projected?.length
          ? await this.collectVersions(
              dependencies ?? [],
              collection ? [collection] : [],
              projected,
            )
          : versions;
      if (expected === null) return null;
      const row = await this.readRow(ns, key);
      const current = row ? (JSON.parse(row.value) as unknown) : null;
      const next = await transform(current);
      if (next !== undefined) {
        const changed = await statement
          .bind(
            ns,
            key,
            JSON.stringify(next),
            Date.now(),
            ns,
            key,
            row?.value ?? null,
            ...(expected ? [expected] : []),
          )
          .first();
        if (changed) return { value: next };
      } else if (!expected || (await this.versionAdmission(expected).first())) {
        return { value: current };
      }
      if (next === undefined && !collection && !projected?.length) return null;
      if (versions && !(await this.versionAdmission(versions).first()))
        return null;
    }
    throw new DocumentCollectionChanged();
  }

  async put(ns: string, key: string, value: unknown): Promise<void> {
    const serialized = JSON.stringify(value);
    await this.write(
      this.db.prepare(UPSERT).bind(ns, key, serialized, Date.now()),
      { ns, key, value: serialized },
    );
  }

  async putBatch(
    puts: readonly DocPut[],
    updatedAt = Date.now(),
  ): Promise<void> {
    if (!puts.length) return;
    const stmt = this.db.prepare(UPSERT);
    const changes = puts.map(({ ns, key, value }) => ({
      ns,
      key,
      value: JSON.stringify(value),
    }));
    if (this.collectionScope) {
      // Decide from one pre-write snapshot, including absent and added keys.
      const result = await this.db
        .prepare(
          `WITH admission AS MATERIALIZED (SELECT ${versionsMatch(2)} AS allowed)
        INSERT INTO docs (ns, key, value, updated_at)
        SELECT json_extract(put.value, '$.ns'), json_extract(put.value, '$.key'),
          json_extract(put.value, '$.value'), ?3
        FROM json_each(?1) AS put, admission
        WHERE admission.allowed
        ${UPSERT_SUFFIX}
        RETURNING key`,
        )
        .bind(
          JSON.stringify(changes),
          JSON.stringify(this.collectionVersions()),
          updatedAt,
        )
        .all();
      if (!result.results.length) throw new DocumentCollectionChanged();
      return;
    }
    await this.guardedBatch(
      changes.map(({ ns, key, value }) => stmt.bind(ns, key, value, updatedAt)),
      changes,
    );
  }

  /** Chunk imports without splitting the logical batches submitted by services. */
  async putMany(ns: string, entries: [string, unknown][]): Promise<void> {
    const now = Date.now();
    const chunkSize = this.guardedScope ? PUT_BATCH_SIZE / 2 : PUT_BATCH_SIZE;
    for (let i = 0; i < entries.length; i += chunkSize) {
      const puts = entries
        .slice(i, i + chunkSize)
        .map(([key, value]) => ({ ns, key, value }));
      await this.putBatch(puts, now);
    }
  }

  async delete(ns: string, key: string): Promise<void> {
    await this.write(
      this.db
        .prepare('DELETE FROM docs WHERE ns = ?1 AND key = ?2')
        .bind(ns, key),
      { ns, key, value: null },
    );
  }

  async deletePrefix(ns: string, prefix: string): Promise<void> {
    if (this.guardedScope || this.collectionScope)
      throw new Error('A guarded document write cannot delete by prefix.');
    if (!prefix) throw new Error('A document key prefix must be nonempty.');
    await this.db
      .prepare(
        'DELETE FROM docs WHERE ns = ?1 AND substr(key, 1, length(?2)) = ?2',
      )
      .bind(ns, prefix)
      .run();
  }

  private async readNamespaceRows(
    ns: string,
  ): Promise<Pick<Row, 'key' | 'value'>[]> {
    const { results } = await this.db
      .prepare('SELECT key, value FROM docs WHERE ns = ?1')
      .bind(ns)
      .all<Pick<Row, 'key' | 'value'>>();
    return results;
  }

  async list(ns: string): Promise<Record<string, unknown>> {
    return Object.fromEntries(
      (await this.readNamespaceRows(ns)).map(({ key, value }) => [
        key,
        JSON.parse(value) as unknown,
      ]),
    );
  }

  async take(ns: string, key: string): Promise<unknown | null> {
    // A single SQLite statement consumes the grant across Worker isolates.
    const statement = this.db
      .prepare('DELETE FROM docs WHERE ns = ?1 AND key = ?2 RETURNING value')
      .bind(ns, key);
    const row = this.guardedScope
      ? (
          await this.write<{ value: string }>(statement, {
            ns,
            key,
            value: null,
          })
        ).results[0]
      : await statement.first<{ value: string }>();
    return row ? (JSON.parse(row.value) as unknown) : null;
  }

  async clear(ns: string): Promise<void> {
    if (this.guardedScope)
      throw new Error('A guarded document write cannot clear a namespace.');
    await this.db.prepare('DELETE FROM docs WHERE ns = ?1').bind(ns).run();
  }

  /** Replay receipts are read by ID only. Never hydrate the entire history. */
  async loadAll(): Promise<Record<string, Record<string, unknown>>> {
    const { results } = await this.db
      .prepare("SELECT ns, key, value FROM docs WHERE ns <> 'single-renewals'")
      .all<Row>();
    const out: Record<string, Record<string, unknown>> = {};
    const snapshot = this.guardedScope ? new Map<string, string>() : undefined;
    for (const r of results) {
      (out[r.ns] ??= {})[r.key] = JSON.parse(r.value) as unknown;
      snapshot?.set(documentId(r), r.value);
    }
    if (this.collectionScope) {
      const scope = this.collectionScope;
      scope.rows = results.filter(({ ns }) => scope.namespaces.has(ns));
    }
    if (this.guardedScope) this.guardedScope.snapshot = snapshot;
    return out;
  }
}

/** The raw view is used for schema migrations that must preserve ciphertext. */
export async function openTenantDocuments(db: D1Database, root: Uint8Array) {
  const raw = new D1DocStore(db);
  const [cipher, fingerprintLegacy] = await Promise.all([
    tenantDataCipher(root),
    tenantLegacyFingerprint(root),
  ]);
  const store = new EncryptedDocStore(
    raw,
    cipher,
    undefined,
    fingerprintLegacy,
    new Set([
      CREDENTIALS_NAMESPACE,
      MARKET_CREDENTIALS_NAMESPACE,
      PROXIES_NAMESPACE,
    ]),
  );
  return { raw, store };
}
