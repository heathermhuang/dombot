import { decodeBase64, encodeBase64 } from '../../shared/base64.mjs';
import { sha256Hex } from '../../shared/sha256';
import { storageLogKey } from './names';
import type {
  DocCollectionCheck,
  DocPut,
  DocStore,
  DocUpdate,
  DocWriteCheck,
} from './doc-store';

// Encryption-at-rest decorator for a DocStore. Values in the chosen namespaces
// are sealed before they reach the inner store and opened on the way back, so
// whoever can read the underlying files or table sees only ciphertext. The
// cipher is pluggable: Electron plugs in OS-backed `safeStorage`; the web host
// plugs in AES-256-GCM under a key derived from its root secret.
//
// Envelope: `{ __sealed: 1, alg, ct }` — a plain JSON object the inner store
// treats like any other value. Reads pass unsealed values through untouched, so
// a namespace can be switched to encryption without a rewrite (and a legacy
// plaintext value still loads).
//
// An envelope that can't be opened — a locked or missing keyring, a corrupt
// value — is skipped with a warning rather than thrown: `get` returns null and
// `list` omits it. A single bad credential must not keep the app from starting
// (the pre-DocStore loader behaved the same way, starting with empty
// credentials); the inner value is left untouched so it can be read again once
// the keyring is available, or overwritten when the user re-saves.

export interface Cipher {
  /** Short identifier stored in the envelope, e.g. "aes-gcm" or "safeStorage". */
  readonly alg: string;
  /** Seals a UTF-8 string to an opaque base64 string. */
  seal(plaintext: string): Promise<string>;
  /** Reverses `seal`. */
  open(sealed: string): Promise<string>;
}

interface Envelope {
  __sealed: 1;
  alg: string;
  ct: string;
}

function isEnvelope(v: unknown): v is Envelope {
  return (
    typeof v === 'object' &&
    v !== null &&
    (v as Envelope).__sealed === 1 &&
    typeof (v as Envelope).ct === 'string'
  );
}

export class EncryptedDocStore implements DocStore {
  /**
   * @param namespaces Which namespaces to seal. Omit to seal every namespace.
   */
  constructor(
    private readonly inner: DocStore,
    private readonly cipher: Cipher,
    private readonly namespaces?: ReadonlySet<string>,
    private readonly fingerprintLegacy?: (identity: string) => Promise<string>,
    private readonly requireEnvelope?: ReadonlySet<string>,
  ) {
    // Advertise loadAll only when the inner store can do it.
    if (inner.loadAll) this.loadAll = () => this.loadAllImpl();
    this.deletePrefix = inner.deletePrefix?.bind(inner);
    const putBatch = inner.putBatch?.bind(inner);
    if (putBatch)
      this.putBatch = async (puts) => putBatch(await this.sealPuts(puts));
    const capture = inner.captureWriteCondition?.bind(inner);
    if (capture)
      this.captureWriteCondition = async (checks) => {
        const sealed = new Set<DocWriteCheck>();
        const condition = await capture(this.openChecks(checks, sealed));
        return (
          condition && {
            isCurrent: (projected, guard) =>
              condition.isCurrent(
                projected && this.openChecks(projected),
                guard,
              ),
            fingerprint: async (ns, key) => {
              const check = checks.find(
                (candidate) => candidate.ns === ns && candidate.key === key,
              );
              if (!check) return null;
              if (sealed.has(check)) return condition.fingerprint(ns, key);
              if (!this.fingerprintLegacy) return null;
              const version = await condition.fingerprint(ns, key);
              return version
                ? this.fingerprintLegacy(JSON.stringify([ns, key, version]))
                : null;
            },
            commit: async (changes, collection, projected) =>
              condition.commit(
                await Promise.all(
                  changes.map((change) =>
                    'delete' in change ? change : this.sealPut(change),
                  ),
                ),
                collection &&
                  ('ns' in collection
                    ? this.openCollection(collection)
                    : collection.map((check) => this.openCollection(check))),
                projected && this.openChecks(projected),
              ),
            update: async (ns, key, transform, collection, projected) => {
              const saved = await condition.update(
                ns,
                key,
                this.sealedUpdate(ns, key, transform),
                collection && this.openCollection(collection),
                projected && this.openChecks(projected),
              );
              return (
                saved && {
                  value: (await this.open(ns, key, saved.value)) ?? null,
                }
              );
            },
          }
        );
      };
    const update = inner.update?.bind(inner);
    if (update)
      this.update = async (ns, key, transform) => {
        const saved = await update(
          ns,
          key,
          this.sealedUpdate(ns, key, transform),
        );
        return (await this.open(ns, key, saved)) ?? null;
      };
  }

  update?: (
    ns: string,
    key: string,
    transform: DocUpdate,
  ) => Promise<unknown | null>;
  putBatch?: (puts: readonly DocPut[]) => Promise<void>;
  loadAll?: () => Promise<Record<string, Record<string, unknown>>>;
  captureWriteCondition?: DocStore['captureWriteCondition'];
  deletePrefix?: DocStore['deletePrefix'];

  private sealPuts(puts: readonly DocPut[]): Promise<DocPut[]> {
    return Promise.all(puts.map((put) => this.sealPut(put)));
  }

  private async sealPut({ ns, key, value }: DocPut): Promise<DocPut> {
    return { ns, key, value: this.sealed(ns) ? await this.seal(value) : value };
  }

  async readCheckedFingerprint({
    ns,
    key,
    matches,
  }: DocWriteCheck): Promise<string | null> {
    const raw = await this.inner.get(ns, key);
    if (!isEnvelope(raw) || !(await matches(await this.open(ns, key, raw))))
      return null;
    return sha256Hex(JSON.stringify(raw));
  }

  private openChecks(
    checks: readonly DocWriteCheck[],
    sealed?: Set<DocWriteCheck>,
  ): DocWriteCheck[] {
    return checks.map((check) => ({
      ns: check.ns,
      key: check.key,
      matches: async (raw) => {
        if (isEnvelope(raw)) sealed?.add(check);
        return check.matches(await this.open(check.ns, check.key, raw));
      },
    }));
  }

  private openCollection(collection: DocCollectionCheck): DocCollectionCheck {
    const { ns } = collection;
    return {
      ns,
      matches: async (raw) =>
        collection.matches(
          Object.fromEntries(
            await Promise.all(
              Object.entries(raw).map(
                async ([key, value]) =>
                  [key, await this.open(ns, key, value)] as const,
              ),
            ),
          ),
        ),
    };
  }

  private sealedUpdate(
    ns: string,
    key: string,
    transform: DocUpdate,
  ): DocUpdate {
    return async (raw) => {
      const current = await this.open(ns, key, raw);
      if (current === undefined) return undefined;
      const next = await transform(current);
      return next === undefined || !this.sealed(ns) ? next : this.seal(next);
    };
  }

  private readonly quarantined = new Set<string>();

  private sealed(ns: string): boolean {
    return this.namespaces ? this.namespaces.has(ns) : true;
  }

  /** Opens an envelope; `undefined` when it can't be opened right now. */
  private async open(
    ns: string,
    key: string,
    value: unknown,
  ): Promise<unknown> {
    if (!isEnvelope(value)) {
      if (value !== null && this.requireEnvelope?.has(ns)) {
        if (!this.quarantined.has(ns)) {
          console.warn('[storage] unsealed credentials quarantined', ns);
          this.quarantined.add(ns);
        }
        return undefined;
      }
      return value;
    }
    try {
      return JSON.parse(await this.cipher.open(value.ct)) as unknown;
    } catch {
      console.warn(
        `[storage] can't open sealed value ${storageLogKey(ns, key)}; skipping it`,
      );
      return undefined;
    }
  }

  async get(ns: string, key: string): Promise<unknown | null> {
    const raw = await this.inner.get(ns, key);
    if (raw === null) return null;
    return (await this.open(ns, key, raw)) ?? null;
  }

  async put(ns: string, key: string, value: unknown): Promise<void> {
    if (!this.sealed(ns)) return this.inner.put(ns, key, value);
    return this.inner.put(ns, key, await this.seal(value));
  }

  private async seal(value: unknown): Promise<Envelope> {
    return {
      __sealed: 1,
      alg: this.cipher.alg,
      ct: await this.cipher.seal(JSON.stringify(value)),
    };
  }

  async putMany(ns: string, entries: [string, unknown][]): Promise<void> {
    if (!this.sealed(ns)) return this.inner.putMany(ns, entries);
    const sealed: [string, unknown][] = [];
    for (const [key, value] of entries) {
      sealed.push([key, await this.seal(value)]);
    }
    return this.inner.putMany(ns, sealed);
  }

  delete(ns: string, key: string): Promise<void> {
    return this.inner.delete(ns, key);
  }

  async take(ns: string, key: string): Promise<unknown | null> {
    const raw = await this.inner.take(ns, key);
    return raw === null ? null : ((await this.open(ns, key, raw)) ?? null);
  }

  async list(ns: string): Promise<Record<string, unknown>> {
    const raw = await this.inner.list(ns);
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw)) {
      const opened = await this.open(ns, key, value);
      if (opened !== undefined) out[key] = opened;
    }
    return out;
  }

  clear(ns: string): Promise<void> {
    return this.inner.clear(ns);
  }

  private async loadAllImpl(): Promise<
    Record<string, Record<string, unknown>>
  > {
    const raw = await this.inner.loadAll!();
    const out: Record<string, Record<string, unknown>> = {};
    for (const [ns, entries] of Object.entries(raw)) {
      out[ns] = {};
      for (const [key, value] of Object.entries(entries)) {
        const opened = await this.open(ns, key, value);
        if (opened !== undefined) out[ns][key] = opened;
      }
    }
    return out;
  }
}

// ── AES-256-GCM via WebCrypto ────────────────────────────────────────────────
// Runs identically on Node, Electron, and Workers. Sealed form is
// base64(iv ‖ ciphertext‖tag), a fresh 96-bit IV per seal.

const IV_BYTES = 12;

/** An AES-256-GCM cipher over a raw 32-byte key. */
export async function aesGcmCipher(rawKey: Uint8Array): Promise<Cipher> {
  if (rawKey.byteLength !== 32) {
    throw new Error('aesGcmCipher: key must be 32 bytes');
  }
  const key = await crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  );
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  return {
    alg: 'aes-gcm',
    async seal(plaintext) {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const ct = new Uint8Array(
        await crypto.subtle.encrypt(
          { name: 'AES-GCM', iv },
          key,
          enc.encode(plaintext),
        ),
      );
      const out = new Uint8Array(iv.length + ct.length);
      out.set(iv);
      out.set(ct, iv.length);
      return encodeBase64(out);
    },
    async open(sealed) {
      const bytes = decodeBase64(sealed);
      const iv = bytes.subarray(0, IV_BYTES);
      const ct = bytes.subarray(IV_BYTES);
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      return dec.decode(pt);
    },
  };
}
