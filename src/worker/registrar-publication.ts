import {
  CREDENTIALS_NAMESPACE,
  REGISTRAR_ACCOUNTS_NAMESPACE,
} from '../core/storage/names';
import { flushWrites, hydrateStores } from '../core/storage/namespace';
import {
  DocumentCollectionChanged,
  type D1DocStore,
} from './storage/d1-doc-store';

const registrarNamespaces = [
  REGISTRAR_ACCOUNTS_NAMESPACE,
  CREDENTIALS_NAMESPACE,
];

export async function publishSelfHostedRegistrar<T>(
  raw: D1DocStore,
  publish: () => Promise<T>,
): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await raw.withCollectionSnapshot(registrarNamespaces, async () => {
        await hydrateStores();
        return publish();
      });
    } catch (error) {
      if (!(error instanceof DocumentCollectionChanged)) throw error;
      // Drain this attempt's recorded write failure before refreshing the accounts.
      await flushWrites().catch((failure: unknown) => {
        if (!(failure instanceof DocumentCollectionChanged)) throw failure;
      });
    }
  }
  throw new Error('Registrar accounts changed during connection. Try again.');
}
