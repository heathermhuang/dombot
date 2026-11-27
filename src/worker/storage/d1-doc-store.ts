import { EncryptedDocStore } from '../../core/storage/encrypted';
import { tenantDataCipher } from '../keys';
import type { DocStore } from '../../core/storage/doc-store';

// DocStore over a D1 database: one `docs` table (migrations/0001_docs.sql).
// Strongly consistent, and the same table works on any SQL database if
// another host wants it. `loadAll` fetches every row in one query so a
// request can hydrate all namespaces with a single round trip.

interface Row {
  ns: string;
  key: string;
  value: string;
}

const UPSERT =
  'INSERT INTO docs (ns, key, value, updated_at) VALUES (?1, ?2, ?3, ?4) ' +
  'ON CONFLICT (ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at';

/** Statements per `db.batch` call in `putMany`. */
const PUT_BATCH_SIZE = 100;

export class D1DocStore implements DocStore {
  constructor(private readonly db: D1Database) {}

  private writeGuard?: () => D1PreparedStatement;

  /** The Worker holds its request lock until this scope has drained writes. */
  async withWriteGuard<T>(
    guard: () => D1PreparedStatement,
    work: () => Promise<T>,
  ): Promise<T> {
    this.writeGuard = guard;
    try {
      return await work();
    } finally {
      this.writeGuard = undefined;
    }
  }

  private async write<T>(statement: D1PreparedStatement): Promise<D1Result<T>> {
    if (!this.writeGuard) return statement.run<T>();
    const [, result] = await this.db.batch<T>([this.writeGuard(), statement]);
    return result;
  }

  async get(ns: string, key: string): Promise<unknown | null> {
    const row = await this.db
      .prepare('SELECT value FROM docs WHERE ns = ?1 AND key = ?2')
      .bind(ns, key)
      .first<{ value: string }>();
    return row ? (JSON.parse(row.value) as unknown) : null;
  }

  async put(ns: string, key: string, value: unknown): Promise<void> {
    await this.write(
      this.db.prepare(UPSERT).bind(ns, key, JSON.stringify(value), Date.now()),
    );
  }

  /** Upserts in `db.batch` chunks: each batch is one subrequest and one
   *  transaction, so a 10,000-row import stays far under the Worker's
   *  per-request subrequest limit (1,000 on Free). */
  async putMany(ns: string, entries: [string, unknown][]): Promise<void> {
    const stmt = this.db.prepare(UPSERT);
    const now = Date.now();
    for (let i = 0; i < entries.length; i += PUT_BATCH_SIZE) {
      const writes = entries
        .slice(i, i + PUT_BATCH_SIZE)
        .map(([key, value]) => stmt.bind(ns, key, JSON.stringify(value), now));
      if (this.writeGuard) writes.unshift(this.writeGuard());
      await this.db.batch(writes);
    }
  }

  async delete(ns: string, key: string): Promise<void> {
    await this.write(
      this.db
        .prepare('DELETE FROM docs WHERE ns = ?1 AND key = ?2')
        .bind(ns, key),
    );
  }

  async list(ns: string): Promise<Record<string, unknown>> {
    const { results } = await this.db
      .prepare('SELECT key, value FROM docs WHERE ns = ?1')
      .bind(ns)
      .all<Pick<Row, 'key' | 'value'>>();
    const out: Record<string, unknown> = {};
    for (const r of results) out[r.key] = JSON.parse(r.value) as unknown;
    return out;
  }

  async take(ns: string, key: string): Promise<unknown | null> {
    // A single SQLite statement consumes the grant across Worker isolates.
    const statement = this.db
      .prepare('DELETE FROM docs WHERE ns = ?1 AND key = ?2 RETURNING value')
      .bind(ns, key);
    const row = this.writeGuard
      ? (await this.write<{ value: string }>(statement)).results[0]
      : await statement.first<{ value: string }>();
    return row ? (JSON.parse(row.value) as unknown) : null;
  }

  async clear(ns: string): Promise<void> {
    await this.write(
      this.db.prepare('DELETE FROM docs WHERE ns = ?1').bind(ns),
    );
  }

  /** Every namespace at once — one query for a full hydration. */
  async loadAll(): Promise<Record<string, Record<string, unknown>>> {
    const { results } = await this.db
      .prepare('SELECT ns, key, value FROM docs')
      .all<Row>();
    const out: Record<string, Record<string, unknown>> = {};
    for (const r of results) {
      (out[r.ns] ??= {})[r.key] = JSON.parse(r.value) as unknown;
    }
    return out;
  }
}

/** The raw view is used for schema migrations that must preserve ciphertext. */
export async function openTenantDocuments(db: D1Database, root: Uint8Array) {
  const raw = new D1DocStore(db);
  const store = new EncryptedDocStore(raw, await tenantDataCipher(root));
  return { raw, store };
}
