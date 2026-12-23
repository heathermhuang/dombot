import { app, safeStorage } from 'electron';
import {
  CREDENTIALS_NAMESPACE,
  MARKET_CREDENTIALS_NAMESPACE,
} from '../../core/storage/names';
import { EncryptedDocStore } from '../../core/storage/encrypted';
import {
  configureStore,
  flushWrites,
  hydrateStores,
} from '../../core/storage/namespace';
import type { DocStore } from '../../core/storage/doc-store';
import { runMigrations } from '../../core/storage/migrations';
import { sanitizeStoredDiagnostics } from '../../core/storage/sanitize-diagnostics';
import { migrateLegacyProxies } from '../../core/services/proxies';
import { PROXIES_NAMESPACE } from '../../shared/proxy';
import { FsDocStore } from './fs-doc-store';
import {
  expireLegacyRecovery,
  migrateLegacyCredentials,
  migrateLegacyMcpTokens,
} from './migrate';
import {
  plaintextCredentialsAllowed,
  secureStorageAvailable,
  safeStorageCipher,
} from './safe-storage-cipher';

// Wires the desktop host's storage: JSON files under userData, with the
// credentials namespace sealed by OS safeStorage — unless the user has opted
// into plaintext for a keyring-less machine, in which case the files are
// written as-is (loudly). Call once after app 'ready', before anything reads a
// store; it also runs the legacy-credentials migration and hydrates every
// namespace into memory.

function buildStore(files: FsDocStore): DocStore {
  if (!secureStorageAvailable() && plaintextCredentialsAllowed()) {
    console.warn(
      '[storage] safeStorage unavailable and DOMBOT_ALLOW_PLAINTEXT_CREDENTIALS=1 ' +
        `— registrar credentials will be written UNENCRYPTED under ${files.fileFor(CREDENTIALS_NAMESPACE)}`,
    );
    return files;
  }
  return new EncryptedDocStore(
    files,
    safeStorageCipher,
    // The proxy URL carries a password, so it is sealed like credentials.
    new Set([
      CREDENTIALS_NAMESPACE,
      PROXIES_NAMESPACE,
      MARKET_CREDENTIALS_NAMESPACE,
    ]),
  );
}

export async function initStorage(): Promise<void> {
  const files = new FsDocStore(app.getPath('userData'));
  const store = buildStore(files);
  configureStore(store);
  // Finish namespace renames before verifying a legacy blob. Otherwise a
  // credentials.json entry could replace a just-verified credential.
  await runMigrations(files, store);
  await migrateLegacyCredentials(
    app.getPath('userData'),
    store,
    {
      decrypt: (blob) => {
        if (!secureStorageAvailable()) return null;
        try {
          return safeStorage.decryptString(blob);
        } catch {
          return null;
        }
      },
    },
    safeStorageCipher,
    files,
  );
  await migrateLegacyMcpTokens(
    app.getPath('userData'),
    store,
    safeStorageCipher,
  );
  await expireLegacyRecovery(app.getPath('userData'), safeStorageCipher);
  await sanitizeStoredDiagnostics(store);
  await hydrateStores();
  if (await migrateLegacyProxies()) await flushWrites();
}
