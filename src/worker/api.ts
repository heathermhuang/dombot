import { getStore } from '../core/storage/namespace';
import type { DomainOpResult } from '../shared/ipc';
import { PRODUCT_NAME } from '../shared/product-brand';
import { z } from 'zod';
import {
  coreMethods,
  method,
  type ApiTable,
  type CoreMethodName,
} from '../core/api';
import { getSettings } from '../core/services/settings';

// The web host's half of the API table (the desktop's is src/electron/api.ts).
// Methods that are host-specific get web answers; the ones the browser does
// natively (`openExternal`, `saveTextFile`) are handled client-side in
// src/renderer/api/http.ts and never reach here, but the table must still be
// complete so `ApiTable` type-checks.
//
// The MCP endpoint is mounted on this same origin (src/core/mcp/routes.ts);
// `url` is relative because a handler doesn't know the public origin — the
// renderer resolves it against its own.

const none = z.tuple([]);

const SELF_UPDATE = {
  supported: false,
  unsupportedReason: 'Self-hosted instances update from their repository.',
  status: 'idle' as const,
  error: null,
};

import pkg from '../../package.json';

export const APP_VERSION: string = pkg.version;

const webMethods: Omit<ApiTable, CoreMethodName> = {
  ping: method(none, async () => 'pong'),

  // Self-hosted instances update from their repository, not in place.
  getUpdaterState: method(none, async () => SELF_UPDATE),
  downloadUpdate: method(none, async () => SELF_UPDATE),
  installUpdate: method(none, async () => {
    throw new Error('Self-hosted instances update from their repository.');
  }),
  // No log file: the Worker's console goes to `wrangler tail`.
  showLogFile: method(none, async () => {}),

  getAppInfo: method(none, async () => ({
    name: PRODUCT_NAME,
    version: APP_VERSION,
    electron: '',
    chrome: '',
    node: '',
    platform: 'web' as const,
  })),

  openExternal: method(z.tuple([z.string()]), async () => {
    // Handled in the browser (window.open); nothing to do server-side.
  }),
  saveTextFile: method(z.tuple([z.string(), z.string()]), async () => ({
    saved: false,
  })),

  getMcpInfo: method(none, async () => ({
    running: getSettings().mcpEnabled,
    url: '/mcp',
    stdioCommand: '',
    stdioArgs: [],
  })),
};

/** The complete table the web host serves. */
export const webApi: ApiTable = {
  ...coreMethods,
  ...webMethods,
  applyDomainOp: {
    ...coreMethods.applyDomainOp,
    handler: async (target, op) => {
      if (op.kind !== 'renew')
        return coreMethods.applyDomainOp.handler(target, op);
      const id = op.operationId;
      if (!id)
        return {
          target,
          status: 'failed',
          message: 'Reload the app before confirming this renewal.',
        };
      const store = getStore();
      if (!store.update) throw new Error('Renewal storage unavailable');
      const ns = 'single-renewals';
      const intent = JSON.stringify([
        target.registrar,
        target.accountId ?? null,
        target.domainName,
        op.years,
        ...(op.maxPriceMinor === undefined
          ? []
          : [op.currency, op.maxPriceMinor]),
      ]);
      const owner = crypto.randomUUID();
      // D1 conditionally inserts an encrypted receipt. A competing isolate may
      // win after the read, so only the committed owner may dispatch. Never
      // expire a pending receipt: the provider may already have accepted it.
      const saved = (await store.update(ns, id, (current) =>
        Promise.resolve(current === null ? { intent, owner } : undefined),
      )) as { intent: string; owner: string; result?: DomainOpResult } | null;
      if (!saved)
        return {
          target,
          status: 'unknown',
          message:
            'Cannot verify the renewal receipt. Check the registrar before trying again.',
        };
      if (saved.intent !== intent)
        return {
          target,
          status: 'failed',
          message: 'Renewal details changed. Reopen the confirmation.',
        };
      if (saved.owner !== owner)
        return (
          saved.result ?? {
            target,
            status: 'unknown',
            message:
              'This renewal was already submitted. Check the registrar before trying again.',
          }
        );
      const result = await coreMethods.applyDomainOp.handler(target, op);
      // The first durable claim still prevents replay if completion cannot
      // be saved. Do not turn a confirmed charge into an apparent failure.
      try {
        await store.put(ns, id, { intent, owner, result });
      } catch {
        console.warn('[worker] renewal receipt completion unavailable');
      }
      return result;
    },
  },
};
