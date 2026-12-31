import {
  SYNC_MONITOR_NAMESPACE,
  SYNC_DIAGNOSTICS_KEY,
} from '../core/storage/names';
import { readInventoryHealth } from './inventory-health';
import { tenantDataCipher, parseRootSecret } from './keys';
import { syncDiagnosticsSchema } from '../shared/sync-monitor';
import type { DomBotEnvironment } from './engine-contract';

export class SyncMonitorReadError extends Error {
  constructor(
    readonly stage: 'storage' | 'envelope' | 'decryption' | 'validation',
  ) {
    super('Sync diagnostics unavailable');
    this.name = 'SyncMonitorReadError';
  }
}

/** Indexed diagnostic and inventory reads without registrar calls or
 * writes. The revision and attempts are always from the same atomic value. */
export async function readSyncMonitor(
  env: DomBotEnvironment,
  revision?: string,
): Promise<unknown> {
  let stage: SyncMonitorReadError['stage'] = 'storage';
  try {
    const row = await env.DB.prepare(
      'SELECT value FROM docs WHERE ns=?1 AND key=?2',
    )
      .bind(SYNC_MONITOR_NAMESPACE, SYNC_DIAGNOSTICS_KEY)
      .first<{ value: string }>();
    const inventory = await readInventoryHealth(env);
    if (!row) return { diagnostics: null, inventory };
    stage = 'envelope';
    const envelope = JSON.parse(row.value) as {
      __sealed: number;
      alg: string;
      ct: string;
    };
    if (
      envelope.__sealed !== 1 ||
      envelope.alg !== 'aes-gcm' ||
      typeof envelope.ct !== 'string'
    )
      throw Error('Invalid sync diagnostics');
    stage = 'decryption';
    const cipher = await tenantDataCipher(parseRootSecret(env.DOMBOT_SECRET));
    // Unlike general cache loading, corrupt diagnostics must never become healthy.
    const plain = await cipher.open(envelope.ct);
    stage = 'validation';
    const diagnostics = syncDiagnosticsSchema.parse(JSON.parse(plain));
    return diagnostics.revision === revision
      ? { unchanged: true, inventory }
      : { diagnostics, inventory };
  } catch {
    throw new SyncMonitorReadError(stage);
  }
}
