import type { RegistrarCredentials } from '@aoxborrow/registrar-client';
import { CREDENTIALS_NAMESPACE } from '../storage/names';
import {
  commitNamespacePuts,
  Namespace,
  supportsNamespaceBatches,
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

/** Credentials the user has saved for a registrar (empty object if none). */
export function getStoredCredentials(name: string): RegistrarCredentials {
  return store.get(name) ?? {};
}

/** Fence publications made using the currently hydrated connection. */
export function captureRegistrarCredentialCondition(id: string) {
  const expected = JSON.stringify(store.get(id));
  return store.captureWriteCondition(
    id,
    (value) => value != null && JSON.stringify(value) === expected,
  );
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
  const clean = normalizedCredentials(credentials);
  if (!clean) return false;
  const id = account.document.key;
  await saveInOrder(id, () =>
    commitNamespacePuts([store.prepareSet(id, clean), account]),
  );
  return true;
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
  const next = normalizedCredentials(creds);
  return saveInOrder(name, async () => {
    const previous = store.get(name);
    try {
      if (next) await store.set(name, next);
      else await store.delete(name, deleteScope);
    } catch (err) {
      // A failed encrypted write must not leave unsaved credentials usable in
      // memory. Do not undo a newer concurrent save or another account's edit.
      if (store.get(name) === next) {
        const all = store.all();
        if (previous) all[name] = previous;
        else delete all[name];
        store.replace(all);
      }
      throw err;
    }
  });
}
