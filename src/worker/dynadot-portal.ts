import { z } from 'zod';
import { parseRootSecret, tenantDataCipher } from './keys';
import { sha256Hex } from '../shared/sha256';
import { registrarDetailKey } from '../core/storage/names';

import { portalBatch } from '../shared/dynadot-portal';
import type { DomBotEnvironment } from './engine-contract';
const namespace = 'registrar-portal-quotes';
const envelope = z.object({
  __sealed: z.literal(1),
  alg: z.literal('aes-gcm'),
  ct: z.string(),
});
const capabilities = z.object({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
});
const portfolio = z.object({
  data: z.object({
    lastSyncedAt: z.number(),
    lastError: z.string().nullish(),
    domains: z.array(
      z.object({
        domainName: z.string(),
        registrar: z.string().optional(),
        deleted: z.boolean().optional(),
        expirationDate: z.unknown(),
      }),
    ),
  }),
});
const priorQuote = z.object({
  observedAt: z.number().int(),
  renewal: z.number(),
  currency: z.string(),
});
const localDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Singapore',
});
const day = 86400000;
type Doc = { ns: string; key: string; value: string; updated_at: number };

/** Signed operator input, serialized by the tenant coordinator. The opt-in digest
 * binds this account, key/route fingerprint, workspace and exact domain set.
 * API quotes and owner overrides remain separate, higher-priority sources. */
export async function refreshPortalQuotes(
  env: DomBotEnvironment,
  input: unknown,
) {
  if (env.DOMBOT_AUTH !== 'gateway') return null;
  const accepted = portalBatch.safeParse(input);
  if (!accepted.success) return null;
  const batch = accepted.data;
  const scope = Reflect.get(env, 'DYNADOT_PORTAL_SCOPE');
  const now = Date.now(),
    { account, observedAt, rows } = batch;
  const names = rows.map((r) => r.domain).sort();
  if (
    !scope ||
    !env.DOMBOT_WORKSPACE_ID ||
    new Set(names).size !== names.length ||
    observedAt > now ||
    now - observedAt > 60 * 60_000
  )
    return null;
  const cipher = await tenantDataCipher(parseRootSecret(env.DOMBOT_SECRET));
  const open = async (row: Doc) =>
    JSON.parse(
      await cipher.open(envelope.parse(JSON.parse(row.value)).ct),
    ) as unknown;
  const keys = JSON.stringify(names.map((n) => registrarDetailKey(account, n)));
  const { results } = await env.DB.prepare(
    `SELECT ns,key,value,updated_at FROM docs WHERE
     (ns IN ('dynadot-pricing-capabilities','registrar-domains') AND key=?1)
     OR (ns='registrar-portal-quotes' AND key IN (SELECT value FROM json_each(?2)))`,
  )
    .bind(account, keys)
    .all<Doc>();
  const caps = results.find((r) => r.ns === 'dynadot-pricing-capabilities');
  const inventory = results.find((r) => r.ns === 'registrar-domains');
  if (!caps || !inventory) return null;
  const { fingerprint } = capabilities.parse(await open(caps));
  if (
    (await sha256Hex(
      JSON.stringify([env.DOMBOT_WORKSPACE_ID, account, fingerprint, names]),
    )) !== scope
  )
    return null;
  const { data } = portfolio.parse(await open(inventory));
  if (
    data.lastError ||
    data.lastSyncedAt > now ||
    now - data.lastSyncedAt > 2 * day
  )
    return null;
  const changes = [];
  for (const { domain, expires, cost } of rows) {
    const held = data.domains.filter(
      (d) => d.domainName === domain && !d.deleted,
    );
    if (held.length !== 1 || held[0].registrar !== 'dynadot') return null;
    const stamp = held[0].expirationDate;
    if (typeof stamp !== 'string' && typeof stamp !== 'number') return null;
    const date = new Date(stamp);
    if (
      !Number.isFinite(date.valueOf()) ||
      date.valueOf() <= now ||
      localDate.format(date) !== expires.replaceAll('/', '-')
    )
      return null;
    const renewal = Number(cost.slice(1).split('-')[0].replace(',', '').trim());
    if (!Number.isFinite(renewal) || renewal <= 0) return null;
    const key = registrarDetailKey(account, domain);
    const previous = results.find((r) => r.ns === namespace && r.key === key);
    if (previous) {
      const saved = priorQuote.parse(await open(previous));
      if (saved.observedAt >= observedAt) return null;
    }
    const value = { renewal, currency: 'USD', observedAt };
    const sealed = JSON.stringify({
      __sealed: 1,
      alg: cipher.alg,
      ct: await cipher.seal(JSON.stringify(value)),
    });
    changes.push({ key, prior: previous?.value ?? null, sealed });
  }
  // Check both enrollment and every previous encrypted value in the same statement.
  // A concurrent cache clear, reconnection or newer observation cancels the batch.
  const result = await env.DB.prepare(
    `
  WITH incoming AS MATERIALIZED (
    SELECT json_extract(value,'$.key') k,json_extract(value,'$.prior') prior,json_extract(value,'$.sealed') sealed FROM json_each(?1)
  ), allowed AS MATERIALIZED (
    SELECT 1 ok WHERE EXISTS (SELECT 1 FROM docs WHERE ns='dynadot-pricing-capabilities' AND key=?2 AND value=?3)
    AND EXISTS (SELECT 1 FROM docs WHERE ns='registrar-domains' AND key=?2 AND updated_at=?4)
    AND NOT EXISTS(SELECT 1 FROM incoming i LEFT JOIN docs d ON d.ns='registrar-portal-quotes' AND d.key=i.k WHERE d.value IS NOT i.prior)
  )
  INSERT INTO docs(ns,key,value,updated_at)
  SELECT 'registrar-portal-quotes',k,sealed,?5 FROM incoming,allowed WHERE ok=1
  ON CONFLICT(ns,key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at
 `,
  )
    .bind(
      JSON.stringify(changes),
      account,
      caps.value,
      inventory.updated_at,
      now,
    )
    .run();
  return result.meta.changes === changes.length
    ? { updated: changes.length, observedAt }
    : null;
}
