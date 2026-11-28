// The one storage interface every host implements. Everything DomBot persists
// is "a namespace of JSON values keyed by string" — the portfolio cache, folder
// definitions, settings, credentials — so that's the whole contract. Electron
// backs it with one JSON file per namespace (src/electron/storage); the web
// host backs it with a single `docs` table. See docs/web-deployment.md.
//
// Services never call this directly: they go through `Namespace` (namespace.ts),
// which loads a namespace into memory once and keeps reads synchronous.

export interface DocPut {
  ns: string;
  key: string;
  value: unknown;
}

export interface DocDelete {
  ns: string;
  key: string;
  delete: true;
  prefix?: true;
}

export type DocChange = DocPut | DocDelete;

export interface DocWriteCheck {
  ns: string;
  key: string;
  /** Null denotes an absent row. Undefined can denote unreadable ciphertext. */
  matches(value: unknown): Promise<boolean>;
}

/** Recheck a namespace at publication, including its complete membership. */
export interface DocCollectionCheck {
  ns: string;
  matches(values: Record<string, unknown>): Promise<boolean>;
}

/** Return undefined to retain the latest value. Implementations may retry this function. */
export type DocUpdate = (current: unknown | null) => Promise<unknown>;

export interface DocUpdateResult {
  value: unknown | null;
}

/** Host authority that can be checked alongside a stored document version. */
export interface DocReadGuard {
  isLive(): boolean;
  isCurrent(): Promise<boolean>;
}

/** A captured document version that can admit a dependent write. */
export interface DocWriteCondition {
  isCurrent(
    checks?: readonly DocWriteCheck[],
    guard?: DocReadGuard,
  ): Promise<boolean>;
  fingerprint(ns: string, key: string): Promise<string | null>;
  commit(
    changes: readonly DocChange[],
    collection?: DocCollectionCheck | readonly DocCollectionCheck[],
    checks?: readonly DocWriteCheck[],
  ): Promise<boolean>;
  /** Merge the latest document. Null means the condition was superseded. */
  update(
    ns: string,
    key: string,
    transform: DocUpdate,
    collection?: DocCollectionCheck,
    checks?: readonly DocWriteCheck[],
  ): Promise<DocUpdateResult | null>;
}

export interface DocStore {
  /** The value stored under `ns`/`key`, or null when absent. */
  get(ns: string, key: string): Promise<unknown | null>;
  /** Stores (creates or replaces) a JSON-serializable value. */
  put(ns: string, key: string, value: unknown): Promise<void>;
  /**
   * Stores many values in one namespace in as few round trips as the store
   * allows: one file write on desktop, batched statements on D1. A CSV import
   * or a bundle restore goes through here instead of one `put` per row.
   */
  putMany(ns: string, entries: [string, unknown][]): Promise<void>;
  /** Atomically stores one logical update across namespaces, where supported. */
  putBatch?(puts: readonly DocPut[]): Promise<void>;
  /** Atomically update a current document where the adapter supports it. */
  update?(
    ns: string,
    key: string,
    transform: DocUpdate,
  ): Promise<unknown | null>;
  /** Capture a validated version for a later conditional batch. */
  captureWriteCondition?(
    checks: readonly DocWriteCheck[],
  ): Promise<DocWriteCondition | null>;
  /** Opaque identity of the checked stored version, without exposing its value. */
  readCheckedFingerprint?(check: DocWriteCheck): Promise<string | null>;
  /** Removes one key. No-op when absent. */
  delete(ns: string, key: string): Promise<void>;
  /** Remove all durable keys with this literal, nonempty prefix where supported. */
  deletePrefix?(ns: string, prefix: string): Promise<void>;
  /** Atomically remove and return an entry; one caller wins across hosts. */
  take(ns: string, key: string): Promise<unknown | null>;
  /** Every key/value in a namespace (empty object when none). */
  list(ns: string): Promise<Record<string, unknown>>;
  /** Removes every key in a namespace. */
  clear(ns: string): Promise<void>;
  /**
   * Optional: every namespace at once. A store that can do this in one round
   * trip (a SQL table) should; `hydrateStores` uses it when present.
   */
  loadAll?(): Promise<Record<string, Record<string, unknown>>>;
}

/** In-memory store: tests, and the default before a host configures one. */
export class MemoryDocStore implements DocStore {
  private readonly data = new Map<string, Map<string, unknown>>();
  private readonly versions = new WeakMap<object, string>();

  private ns(ns: string): Map<string, unknown> {
    let m = this.data.get(ns);
    if (!m) {
      m = new Map();
      this.data.set(ns, m);
    }
    return m;
  }

  async get(ns: string, key: string): Promise<unknown | null> {
    return structuredClone(this.data.get(ns)?.get(key) ?? null);
  }

  async readCheckedFingerprint({
    ns,
    key,
    matches,
  }: DocWriteCheck): Promise<string | null> {
    const current = this.ns(ns).get(key);
    if (
      !current ||
      typeof current !== 'object' ||
      !(await matches(structuredClone(current)))
    )
      return null;
    let fingerprint = this.versions.get(current);
    if (!fingerprint) {
      fingerprint = crypto.randomUUID();
      this.versions.set(current, fingerprint);
    }
    return fingerprint;
  }

  async put(ns: string, key: string, value: unknown): Promise<void> {
    this.ns(ns).set(key, structuredClone(value));
  }

  async putMany(ns: string, entries: [string, unknown][]): Promise<void> {
    const m = this.ns(ns);
    for (const [key, value] of entries) m.set(key, structuredClone(value));
  }

  async putBatch(puts: readonly DocPut[]): Promise<void> {
    // Clone every value before publishing any of them.
    const values = puts.map(({ ns, key, value }) => ({
      ns,
      key,
      value: structuredClone(value),
    }));
    for (const { ns, key, value } of values) this.ns(ns).set(key, value);
  }

  async delete(ns: string, key: string): Promise<void> {
    this.ns(ns).delete(key);
  }

  async take(ns: string, key: string): Promise<unknown | null> {
    const value = this.ns(ns).get(key);
    this.ns(ns).delete(key);
    return structuredClone(value ?? null);
  }

  async list(ns: string): Promise<Record<string, unknown>> {
    return structuredClone(Object.fromEntries(this.ns(ns)));
  }

  async clear(ns: string): Promise<void> {
    this.data.delete(ns);
  }

  async loadAll(): Promise<Record<string, Record<string, unknown>>> {
    const out: Record<string, Record<string, unknown>> = {};
    for (const [ns, m] of this.data)
      out[ns] = structuredClone(Object.fromEntries(m));
    return out;
  }
}
