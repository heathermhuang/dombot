import { credentialRecovery } from '../shared/credential-recovery';
import { z } from 'zod';
import { summarizeInventory } from '../shared/inventory-health';
import { tenantDataCipher, parseRootSecret } from './keys';
import type { DomBotEnvironment } from './engine-contract';

// Inspect the same encrypted inventory as the app, even when no registrar
// attempt was recorded. Credentials are checked for presence only.
export async function readInventoryHealth(env: DomBotEnvironment) {
  const { results } = await env.DB.prepare(
    `SELECT a.key,d.value,
  (SELECT value FROM docs WHERE ns='registrars' AND key='disabled') disabled,
  (SELECT value FROM docs WHERE ns='settings' AND key='autoSyncIntervalMinutes') minutes
 FROM docs a JOIN docs c ON c.ns='registrar-credentials' AND c.key=a.key
 LEFT JOIN docs d ON d.ns='registrar-domains' AND d.key=a.key
 WHERE a.ns='registrar-accounts' LIMIT 1001`,
  ).all<{
    key: string;
    value: string | null;
    disabled: string | null;
    minutes: string | null;
  }>();
  if (results.length > 1000) throw Error('Inventory account limit');
  if (!results.length) return summarizeInventory([], 0, Date.now());
  const cipher = await tenantDataCipher(parseRootSecret(env.DOMBOT_SECRET));
  async function open(raw: string): Promise<unknown> {
    const box = JSON.parse(raw);
    if (
      box.__sealed !== 1 ||
      box.alg !== 'aes-gcm' ||
      typeof box.ct !== 'string'
    )
      throw Error('Invalid inventory envelope');
    return JSON.parse(await cipher.open(box.ct));
  }
  const first = results[0];
  const disabled = new Set(
    first.disabled ? z.array(z.string()).parse(await open(first.disabled)) : [],
  );
  const interval = first.minutes
    ? z
        .number()
        .int()
        .nonnegative()
        .parse(await open(first.minutes))
    : 1440;
  const accounts = [];
  let paused = 0;
  const reconnect: string[] = [];
  if (interval)
    for (const row of results) {
      if (disabled.has(row.key)) continue;
      if (row.value === null) {
        accounts.push({ lastSyncedAt: null, expiry: null, failures: 0 });
        continue;
      }
      const { data } = schema.parse(await open(row.value));
      const auth = credentialRecovery(data);
      if (auth?.state === 'paused') {
        paused++;
        if (auth.incident) reconnect.push(auth.incident);
      }
      const external = new Set(data.externalRegistrations);
      let expiry: number | null = null;
      for (const domain of data.domains) {
        if (
          domain.deleted ||
          external.has(domain.domainName) ||
          domain.expirationDate == null
        )
          continue;
        const ms = new Date(domain.expirationDate).getTime();
        if (Number.isFinite(ms)) expiry = Math.min(expiry ?? ms, ms);
      }
      accounts.push({
        lastSyncedAt: data.lastSyncedAt,
        expiry,
        failures: Math.max(
          data.inventoryFailures ?? 0,
          data.recovery?.attempts ?? 0,
        ),
      });
    }
  const summary = summarizeInventory(accounts, interval * 60000, Date.now());
  return paused ? { ...summary, paused, reconnect: reconnect.sort() } : summary;
}

const schema = z.object({
  data: z.object({
    lastSyncedAt: z.number().int().nonnegative().nullable(),
    authentication: z
      .discriminatedUnion('state', [
        z.object({ state: z.literal('retry'), retryAt: z.number() }),
        z.object({
          state: z.literal('paused'),
          incident: z.string().uuid().optional(),
        }),
      ])
      .optional(),
    lastError: z.string().nullish(),
    inventoryRetryAt: z.number().optional(),
    inventoryFailures: z.number().int().nonnegative().optional(),
    recovery: z.object({ attempts: z.number() }).optional(),
    externalRegistrations: z.array(z.string()).optional(),
    domains: z.array(
      z.object({
        domainName: z.string(),
        deleted: z.boolean().optional(),
        expirationDate: z.union([z.string(), z.number()]).nullish(),
      }),
    ),
  }),
});
