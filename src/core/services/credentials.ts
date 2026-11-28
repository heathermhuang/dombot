import type { RegistrarCredentials } from '@aoxborrow/registrar-client';
import { CREDENTIALS_NAMESPACE } from '../storage/names';
import {
  commitNamespacePuts,
  captureNamespaceCondition,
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

/** Fence publications made using the currently hydrated connection. */
export function captureRegistrarCredentialCondition(id: string) {
  return captureNamespaceCondition(registrarConnectionWriteCheck(id));
}

/** Keep the hydrated credentials tied to the checked storage row. */
export async function captureRegistrarConnection(id: string) {
  const credentials = store.get(id);
  const check = registrarConnectionWriteCheck(id);
  const pending = captureNamespaceCondition(check);
  const condition = pending && (await pending);
  const localCurrent = () => store.get(id) === credentials;
  if (condition === null || !localCurrent()) return null;
  return {
    condition,
    isCurrent: async () =>
      (!condition || (await condition.isCurrent())) && localCurrent(),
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

/** Capture the credential version authorized when the registrar job is queued. */
export async function getRegistrarConnectionVersion(
  id: string,
): Promise<string> {
  const snapshot = await captureRegistrarConnection(id);
  const version = await snapshot?.version();
  if (!version || !(await snapshot?.isCurrent()))
    throw new Error(
      'Could not verify the registrar connection. Check or re-save its credentials before queuing this job.',
    );
  return version;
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
): Promise<boolean> {
  if (!supportsNamespaceBatches()) return false;
  return withRegistrarCredentialChange(
    account.document.key,
    credentials,
    async (change) => {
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
