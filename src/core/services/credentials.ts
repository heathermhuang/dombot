import type { RegistrarCredentials } from '@aoxborrow/registrar-client';
import { CREDENTIALS_NAMESPACE } from '../storage/names';
import type {
  DocChange,
  DocReadGuard,
  DocWriteCheck,
  DocWriteCondition,
} from '../storage/doc-store';
import {
  commitNamespaceChangesIf,
  commitNamespacePuts,
  captureNamespaceCondition,
  matchPersistedDocuments,
  readNamespaceFingerprint,
  Namespace,
  supportsNamespaceBatches,
  type NamespaceChange,
  type NamespaceDeleteScope,
  type NamespacePut,
} from '../storage/namespace';
import { serialByKey } from './serial-by-key';

// Registrar credentials entered in Settings, one entry per account. Keys
// configured once here are used by both the UI and the MCP server.
//
// Encryption at rest is the host's job, not this module's: the host wraps its
// DocStore in an `EncryptedDocStore` covering this namespace (Electron with OS
// `safeStorage`, the web host with AES-GCM under its root secret — see
// storage/encrypted.ts). A host whose cipher is unavailable makes the write
// fail, which `setStoredCredentials` surfaces to the caller so the Settings
// save shows the error instead of silently storing keys in the clear.

const store = new Namespace<RegistrarCredentials>(CREDENTIALS_NAMESPACE);
const saveInOrder = serialByKey();
const localVersions = new WeakMap<RegistrarCredentials, string>();

/** Credentials the user has saved for a registrar (empty object if none). */
export function getStoredCredentials(name: string): RegistrarCredentials {
  return store.get(name) ?? {};
}

/** Keep the hydrated credentials tied to the checked storage row. */
export async function captureRegistrarConnection(
  id: string,
  projected: readonly DocWriteCheck[] = [],
  stillSelected: () => boolean = () => true,
) {
  const credentials = store.get(id);
  const check = registrarConnectionWriteCheck(id);
  const pending = captureNamespaceCondition(check);
  const original = pending && (await pending);
  const localCurrent = () => store.get(id) === credentials;
  if (original === null || !localCurrent()) return null;
  const condition: DocWriteCondition | undefined = original && {
    isCurrent: async (checks = [], guard) =>
      stillSelected() &&
      (await original.isCurrent([...projected, ...checks], guard)) &&
      stillSelected(),
    fingerprint: (ns, key) => original.fingerprint(ns, key),
    commit: async (changes, collection, checks = []) =>
      stillSelected() &&
      original.commit(changes, collection, [...projected, ...checks]),
    update: async (ns, key, transform, collection, checks = []) =>
      stillSelected()
        ? original.update(ns, key, transform, collection, [
            ...projected,
            ...checks,
          ])
        : null,
  };
  return {
    condition,
    isCurrent: async (
      checks: readonly DocWriteCheck[] = [],
      guard?: DocReadGuard,
    ) =>
      (condition
        ? await condition.isCurrent(checks, guard)
        : stillSelected() &&
          (await matchPersistedDocuments([
            ...projected,
            ...checks,
            ...(credentials ? [check] : []),
          ])) &&
          (!guard || (await guard.isCurrent())) &&
          stillSelected()) && localCurrent(),
    async version(): Promise<string | null> {
      const version = await readNamespaceFingerprint(check, condition);
      if (version || condition || !credentials) return version ?? null;
      // A single-writer desktop with plaintext credentials can verify its
      // current session without persisting a digest of the credentials.
      if (
        !(await check.matches(await store.readPersistedKey(id))) ||
        !localCurrent()
      )
        return null;
      let local = localVersions.get(credentials);
      if (!local) {
        local = crypto.randomUUID();
        localVersions.set(credentials, local);
      }
      return local;
    },
  };
}

export function registrarConnectionWriteCheck(id: string) {
  const expected = JSON.stringify(store.get(id));
  return store.writeCheck(
    id,
    (value) => value != null && JSON.stringify(value) === expected,
  );
}

/** Read the credential snapshot used to plan an account's replacement. */
export function registrarCredentialWriteCheck(
  id: string,
  read: (credentials: RegistrarCredentials) => void,
) {
  return store.writeCheck(id, (value) => {
    if (value != null && (typeof value !== 'object' || Array.isArray(value)))
      return false;
    read((value ?? {}) as RegistrarCredentials);
    return true;
  });
}

/** Every value saved for every registrar account, for scrubbing diagnostics
 *  (see stored-secrets.ts). Empty until storage is hydrated. */
export function storedCredentialValues(): string[] {
  if (!store.loaded) return [];
  return Object.values(store.all()).flatMap((creds) =>
    Object.values(creds).filter((v): v is string => typeof v === 'string'),
  );
}

function normalizedCredentials(
  creds: RegistrarCredentials,
): RegistrarCredentials | undefined {
  const clean: RegistrarCredentials = {};
  for (const [key, value] of Object.entries(creds)) {
    if (typeof value === 'string' && value.trim()) clean[key] = value.trim();
  }
  return Object.keys(clean).length ? clean : undefined;
}

/** Try to publish a verified account with its nonempty credentials. */
export async function commitRegistrarCredentialsWithAccount(
  credentials: RegistrarCredentials,
  account: NamespacePut,
  commit?: (changes: readonly DocChange[]) => Promise<boolean>,
): Promise<boolean> {
  if (!commit && !supportsNamespaceBatches()) return false;
  return withRegistrarCredentialChange(
    account.document.key,
    credentials,
    async (change) => {
      if (commit) return commitNamespaceChangesIf([change, account], commit);
      const { document } = change;
      if ('delete' in document) return false;
      await commitNamespacePuts([{ ...change, document }, account]);
      return true;
    },
  );
}

/**
 * Saves credentials for a registrar. Empty/blank fields are dropped; saving an
 * all-empty set clears the registrar entirely. Rejects if the host can't
 * persist them (e.g. no OS encryption available).
 */
export async function setStoredCredentials(
  name: string,
  creds: RegistrarCredentials,
  deleteScope?: NamespaceDeleteScope,
): Promise<void> {
  await withRegistrarCredentialChange(
    name,
    creds,
    (change) => change.write(),
    deleteScope,
  );
}

/** Normalize and serialize credential changes, including coordinated account writes. */
export async function withRegistrarCredentialChange<Result>(
  name: string,
  creds: RegistrarCredentials,
  publish: (change: NamespaceChange) => Promise<Result>,
  deleteScope?: NamespaceDeleteScope,
): Promise<Result> {
  const next = normalizedCredentials(creds);
  return saveInOrder(name, async () => {
    const previous = store.get(name);
    const change = next
      ? store.prepareSet(name, next)
      : store.prepareDelete(name, deleteScope);
    return publish({
      ...change,
      async write() {
        try {
          await change.write();
        } catch (err) {
          // A failed local write cannot leave unsaved credentials usable.
          if (store.get(name) === next) {
            const all = store.all();
            if (previous) all[name] = previous;
            else delete all[name];
            store.replace(all);
          }
          throw err;
        }
      },
    });
  });
}
