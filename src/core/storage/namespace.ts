import { storageLogKey } from './names';
import {
  MemoryDocStore,
  type DocChange,
  type DocCollectionCheck,
  type DocDelete,
  type DocPut,
  type DocStore,
  type DocUpdateResult,
  type DocWriteCheck,
  type DocWriteCondition,
} from './doc-store';
import { sanitizeBundleDiagnostics } from './sanitize-diagnostics';

// The synchronous façade services use over the (async) DocStore.
//
// Every store DomBot keeps is small — a few hundred domains at most — so each
// namespace is loaded into memory once (`hydrateStores`, called by the host
// before it serves anything) and read synchronously from then on. That keeps
// the services exactly as they were on the desktop (a module-level in-memory
// copy, rewritten wholesale on each change) while the persistence underneath
// can be a JSON file, a D1 table, or a test double.
//
// Direct writes update memory immediately. Merges publish after persistence.
// Both use the same serialized queue, so a burst of changes lands in order
// and a failed write can't interleave with a later one. `set`/`delete`/`clear` return the write's
// promise: callers that must surface a failure (saving credentials) await it;
// the rest fire-and-forget, and the failure is logged. A host that must not
// answer before data is durable (a Worker request) awaits `flushWrites()`.

let store: DocStore = new MemoryDocStore();
const registry = new Set<Namespace<unknown>>();

/** Installs the host's DocStore. Drops every namespace's in-memory copy, so
 *  call `hydrateStores()` afterwards (tests: between cases). */
export function configureStore(next: DocStore): void {
  store = next;
  for (const ns of registry) ns.reset();
}

/** The configured DocStore (for hosts that need raw access, e.g. migration). */
export function getStore(): DocStore {
  return store;
}

// ── write queue ─────────────────────────────────────────────────────────────

let tail: Promise<void> = Promise.resolve();
/** The first write to fail since the last `flushWrites()` reported it. */
let unreportedFailure: unknown = null;
let failed = false;

function enqueue<Result>(
  label: string,
  write: () => Promise<Result>,
  reportFailure = true,
): Promise<Result> {
  const p = tail.then(write);
  // Keep the queue alive past a failure, and mark the rejection handled so a
  // fire-and-forget caller doesn't trip an unhandled-rejection warning. An
  // awaiting caller still receives the rejection from `p`. Required writes
  // also report their failures through the next `flushWrites()`.
  tail = p.then(
    () => undefined,
    (err) => {
      if (reportFailure && !failed) {
        failed = true;
        unreportedFailure = err;
      }
    },
  );
  if (reportFailure)
    p.catch((err) => console.error(`[storage] ${label} failed`, err));
  return p;
}

/**
 * Settles once every write issued so far has been persisted. Rejects with the
 * first failure since the previous flush, so a host that answers "saved" only
 * after the flush (a Worker request) never says so for data that isn't.
 */
export async function flushWrites(): Promise<void> {
  await tail;
  if (failed) {
    const err = unreportedFailure;
    failed = false;
    unreportedFailure = null;
    throw err;
  }
}

// ── namespaces ──────────────────────────────────────────────────────────────

// Names follow docs/storage-model.md: kebab-case `<subject>-<plural noun>`
// describing the data (`registrar-domains`, `domain-prices`). How a
// namespace is treated is declared here, not encoded in its name.
export interface NamespaceOptions {
  /** Re-fetchable from a registrar or lookup: "Clear cache" wipes it. */
  cache?: boolean;
  /** Belongs to this install only: never exported, never replaced by an import. */
  local?: boolean;
}

export interface NamespaceChange<Document extends DocChange = DocChange> {
  document: Document;
  stage(): (committed: boolean) => void;
  /** Uses ordinary optimistic namespace publication on single-writer hosts. */
  write(reportFailure?: boolean): Promise<void>;
}

export type NamespacePut = NamespaceChange<DocPut>;

/** Durable selection is required for a lifecycle change spanning Worker snapshots. */
export type NamespaceDeleteScope = 'hydrated' | 'durable';

export interface NamespaceMergeOptions {
  condition?: DocWriteCondition;
  collection?: DocCollectionCheck;
  onFailure?: (error: unknown) => void;
}

export function captureNamespaceCondition(...checks: DocWriteCheck[]) {
  return store.captureWriteCondition?.(checks);
}

/** Check projected rows on a host without a conditional writer. */
export async function matchPersistedDocuments(
  checks: readonly DocWriteCheck[],
): Promise<boolean> {
  const matched = await Promise.all(
    checks.map(({ ns, key, matches }) =>
      enqueue(`${storageLogKey(ns, key)} read`, async () =>
        matches(await store.get(ns, key)),
      ),
    ),
  );
  return matched.every(Boolean);
}

export function readNamespaceFingerprint(
  check: DocWriteCheck,
  condition?: DocWriteCondition,
) {
  return condition
    ? condition.fingerprint(check.ns, check.key)
    : store.readCheckedFingerprint?.(check);
}

export function supportsNamespaceBatches(): boolean {
  return typeof store.putBatch === 'function';
}

/** Publish grouped cache changes only after the durable batch succeeds. */
export async function commitNamespacePuts(
  puts: readonly NamespacePut[],
): Promise<void> {
  if (!puts.length) return;
  const putBatch = store.putBatch?.bind(store);
  if (!putBatch)
    throw new Error('The document store does not support atomic batches.');
  await commitNamespaceChangesIf(puts, async (documents) => {
    await putBatch(documents);
    return true;
  });
}

export async function commitNamespaceChangesIf<Document extends DocChange>(
  changes: readonly NamespaceChange<Document>[],
  commit: (documents: readonly Document[]) => Promise<boolean>,
  reportFailure = true,
): Promise<boolean> {
  if (!changes.length) return true;
  const publications = changes.map((change) => change.stage());
  return enqueue(
    'document batch',
    async () => {
      let committed = false;
      try {
        committed = await commit(changes.map((change) => change.document));
        return committed;
      } finally {
        for (const publish of publications) publish(committed);
      }
    },
    reportFailure,
  );
}

export class Namespace<T> {
  private data: Map<string, T> | null = null;
  private pendingPuts = new Map<string, { count: number }>();

  constructor(
    readonly name: string,
    readonly options: NamespaceOptions = {},
  ) {
    registry.add(this as Namespace<unknown>);
  }

  /** Forgets the in-memory copy (the next `load` re-reads the store). */
  reset(): void {
    this.pendingPuts.clear();
    this.data = null;
  }

  /** (Re)loads the namespace from the store. */
  async load(): Promise<void> {
    this.replace(await store.list(this.name));
  }

  /** Read persisted rows without replacing the request's existing snapshot. */
  readPersisted(): Promise<Record<string, T>> {
    return enqueue(
      this.name + ' read',
      async () => (await store.list(this.name)) as Record<string, T>,
    );
  }

  /** Read one durable row without changing the request's hydrated view. */
  readPersistedKey(key: string): Promise<T | undefined> {
    return enqueue(
      this.name + ' read',
      async () =>
        ((await store.get(this.name, key)) ?? undefined) as T | undefined,
    );
  }

  /** Installs a namespace's entries wholesale (used by hydrateStores). */
  replace(entries: Record<string, unknown>): void {
    this.pendingPuts.clear();
    this.data = new Map(Object.entries(entries) as [string, T][]);
  }

  get loaded(): boolean {
    return this.data !== null;
  }

  private ensure(): Map<string, T> {
    if (!this.data) {
      throw new Error(
        `[storage] namespace "${this.name}" read before hydrateStores()`,
      );
    }
    return this.data;
  }

  get(key: string): T | undefined {
    return this.ensure().get(key);
  }

  captureWriteCondition(
    key: string,
    matches: (value: unknown) => boolean,
  ): Promise<DocWriteCondition | null> | undefined {
    return captureNamespaceCondition(this.writeCheck(key, matches));
  }

  writeCheck(key: string, matches: (value: unknown) => boolean): DocWriteCheck {
    return { ns: this.name, key, matches: async (value) => matches(value) };
  }

  collectionCheck(
    matches: (values: Record<string, unknown>) => boolean,
  ): DocCollectionCheck {
    return { ns: this.name, matches: async (values) => matches(values) };
  }

  has(key: string): boolean {
    return this.ensure().has(key);
  }

  /** A snapshot of every entry. */
  all(): Record<string, T> {
    return Object.fromEntries(this.ensure());
  }

  size(): number {
    return this.ensure().size;
  }

  private stagePublication(key: string) {
    this.ensure();
    const pending = this.pendingPuts.get(key) ?? { count: 0 };
    pending.count++;
    this.pendingPuts.set(key, pending);
    return (publish?: (data: Map<string, T>) => void) => {
      // A later optimistic write owns the cache after it replaces this marker.
      if (this.pendingPuts.get(key) !== pending) return;
      if (--pending.count === 0) this.pendingPuts.delete(key);
      publish?.(this.ensure());
    };
  }

  prepareSet(key: string, value: T): NamespacePut {
    return {
      document: { ns: this.name, key, value },
      write: (reportFailure) => this.scheduleSet(key, value, reportFailure),
      stage: () => {
        const finish = this.stagePublication(key);
        return (committed) =>
          finish(committed ? (data) => data.set(key, value) : undefined);
      },
    };
  }

  prepareDelete(
    key: string,
    scope?: NamespaceDeleteScope,
  ): NamespaceChange<DocDelete> {
    return {
      document: { ns: this.name, key, delete: true },
      write: (reportFailure) => this.delete(key, scope, reportFailure),
      stage: () => {
        const finish = this.stagePublication(key);
        return (committed) =>
          finish(committed ? (data) => data.delete(key) : undefined);
      },
    };
  }

  prepareDeletePrefix(
    prefix: string,
    scope: NamespaceDeleteScope,
  ): NamespaceChange<DocDelete> {
    return {
      document: { ns: this.name, key: prefix, delete: true, prefix: true },
      write: (reportFailure) => this.deletePrefix(prefix, scope, reportFailure),
      stage: () => {
        const entries = this.keysWithPrefix(prefix).map((key) => ({
          key,
          finish: this.stagePublication(key),
        }));
        return (committed) => {
          for (const { key, finish } of entries)
            finish(committed ? (data) => data.delete(key) : undefined);
        };
      },
    };
  }

  /** Merge with the latest persisted document and publish the saved value. */
  async update(
    key: string,
    transform: (value: T | undefined) => T | undefined,
  ): Promise<void> {
    await this.merge(key, transform);
  }

  /** Return the merged value. A null result means the merge was not committed. */
  async merge(
    key: string,
    transform: (value: T | undefined) => T | undefined,
    options: NamespaceMergeOptions = {},
  ): Promise<{ value: T | undefined } | null> {
    const { onFailure } = options;
    try {
      return await this.mergeQueued(key, transform, options);
    } catch (error) {
      if (!onFailure) throw error;
      onFailure(error);
      return null;
    }
  }

  private async mergeQueued(
    key: string,
    transform: (value: T | undefined) => T | undefined,
    { condition, collection, onFailure }: NamespaceMergeOptions,
  ): Promise<{ value: T | undefined } | null> {
    const update = store.update?.bind(store);
    const finish = this.stagePublication(key);
    return enqueue(
      `${storageLogKey(this.name, key)} update`,
      async () => {
        let saved: DocUpdateResult | null = null;
        try {
          const apply = async (current: unknown) =>
            transform((current ?? undefined) as T | undefined);
          if (
            !condition &&
            collection &&
            !(await collection.matches(await store.list(collection.ns)))
          )
            return null;
          if (condition)
            saved = await condition.update(this.name, key, apply, collection);
          else if (update)
            saved = { value: await update(this.name, key, apply) };
          else {
            const current = await store.get(this.name, key);
            const next = await apply(current);
            if (next !== undefined) await store.put(this.name, key, next);
            saved = { value: next === undefined ? current : next };
          }
          return (
            saved && { value: (saved.value ?? undefined) as T | undefined }
          );
        } finally {
          const committed = saved;
          finish(
            committed
              ? (data) => {
                  if (committed.value === null) data.delete(key);
                  else data.set(key, committed.value as T);
                }
              : undefined,
          );
        }
      },
      !onFailure,
    );
  }

  set(key: string, value: T): Promise<void> {
    return this.scheduleSet(key, value);
  }

  private scheduleSet(
    key: string,
    value: T,
    reportFailure?: boolean,
  ): Promise<void> {
    this.ensure().set(key, value);
    this.pendingPuts.delete(key);
    return enqueue(
      `${storageLogKey(this.name, key)} put`,
      () => store.put(this.name, key, value),
      reportFailure,
    );
  }

  /** Sets many keys with one store write (see `DocStore.putMany`). */
  setMany(entries: [string, T][]): Promise<void> {
    if (entries.length === 0) return Promise.resolve();
    const data = this.ensure();
    for (const [key, value] of entries) {
      data.set(key, value);
      this.pendingPuts.delete(key);
    }
    return enqueue(`${this.name} put ${entries.length}`, () =>
      store.putMany(this.name, entries),
    );
  }

  delete(
    key: string,
    scope: NamespaceDeleteScope = 'hydrated',
    reportFailure?: boolean,
  ): Promise<void> {
    const pending = this.pendingPuts.delete(key);
    if (!this.ensure().delete(key) && !pending && scope === 'hydrated')
      return Promise.resolve();
    return enqueue(
      `${storageLogKey(this.name, key)} delete`,
      () => store.delete(this.name, key),
      reportFailure,
    );
  }

  /** Remove an account partition, including entries absent from a Worker snapshot. */
  async deletePrefix(
    prefix: string,
    scope: NamespaceDeleteScope,
    reportFailure?: boolean,
  ): Promise<void> {
    const data = this.ensure();
    const matches = this.keysWithPrefix(prefix);
    const deletePrefix =
      scope === 'durable' ? store.deletePrefix?.bind(store) : undefined;
    if (!deletePrefix) {
      await Promise.all(
        matches.map((key) => this.delete(key, 'hydrated', reportFailure)),
      );
      return;
    }
    for (const key of matches) {
      this.pendingPuts.delete(key);
      data.delete(key);
    }
    await enqueue(
      `${this.name} delete by prefix`,
      () => deletePrefix(this.name, prefix),
      reportFailure,
    );
  }

  private keysWithPrefix(prefix: string): string[] {
    if (!prefix) throw new Error('A document key prefix must be nonempty.');
    const keys = new Set([...this.ensure().keys(), ...this.pendingPuts.keys()]);
    return [...keys].filter((key) => key.startsWith(prefix));
  }

  async take(key: string): Promise<T | undefined> {
    let value: unknown = null;
    await enqueue(`${storageLogKey(this.name, key)} take`, async () => {
      value = await store.take(this.name, key);
      this.ensure().delete(key);
    });
    return value === null ? undefined : (value as T);
  }

  clear(): Promise<void> {
    this.pendingPuts.clear();
    this.ensure().clear();
    return enqueue(`${this.name} clear`, () => store.clear(this.name));
  }
}

/** Loads every namespace any service has declared. Hosts call this once
 *  after `configureStore`, before handling requests. Safe to call again. */
export async function hydrateStores(only?: ReadonlySet<string>): Promise<void> {
  if (only) {
    // Public OAuth/discovery requests need no registrar or portfolio data.
    for (const ns of registry) {
      if (only.has(ns.name)) await ns.load();
      else ns.reset();
    }
    return;
  }
  if (store.loadAll) {
    // One round trip for everything (the web host does this per request).
    const all = await store.loadAll();
    sanitizeBundleDiagnostics(all);
    for (const ns of registry) ns.replace(all[ns.name] ?? {});
    return;
  }
  await Promise.all([...registry].map((ns) => ns.load()));
}

// ── whole-store export / import (backup, migration, secret rotation) ────────

/** Empties every namespace flagged `cache` ("Clear cache"), or only those
 *  `which` picks by name. */
export function clearCacheNamespaces(
  which: (name: string) => boolean = () => true,
): void {
  for (const ns of registry)
    if (ns.options.cache && which(ns.name)) void ns.clear();
}

/** Every registered namespace's entries, except those flagged `local`.
 *  Reads memory, so the store must be hydrated. */
export function exportNamespaces(): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const ns of registry) {
    if (ns.options.local || !ns.loaded) continue;
    out[ns.name] = ns.all() as Record<string, unknown>;
  }
  return out;
}

/**
 * Replaces the store with `data` wholesale — memory first, then a clear plus
 * one batched put through the write queue. A namespace this build doesn't
 * know is skipped (so a bundle from a newer DomBot can't leave stray docs).
 * A registered namespace missing from the bundle is *emptied*, not kept:
 * "import" means the store becomes what the file says, so a crafted file
 * can't swap in its own settings or pairings while leaving the existing
 * credentials in place. Only namespaces flagged `local` survive untouched.
 */
export function importNamespaces(
  data: Record<string, Record<string, unknown>>,
): {
  namespaces: number;
  entries: number;
} {
  let namespaces = 0;
  let entries = 0;
  for (const ns of registry) {
    if (ns.options.local) continue;
    const incoming = data[ns.name];
    if (!incoming) {
      if (ns.loaded && ns.size() > 0) void ns.clear();
      continue;
    }
    ns.replace(incoming);
    namespaces++;
    const items = Object.entries(incoming);
    entries += items.length;
    enqueue(`${ns.name} import`, async () => {
      await store.clear(ns.name);
      await store.putMany(ns.name, items);
    });
  }
  return { namespaces, entries };
}
