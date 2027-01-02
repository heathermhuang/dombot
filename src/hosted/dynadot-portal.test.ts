import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { build } from 'esbuild';
import { sha256Hex } from '../shared/sha256';
import { signGatewayRequest, PROOF_HEADER } from '../shared/gateway-proof';
import { parseRootSecret, tenantDataCipher } from '../worker/keys';
import { portalBatch, portalPath } from '../shared/dynadot-portal';
import { refreshPortalQuotes } from '../worker/dynadot-portal';
const account = crypto.randomUUID(),
  workspace = crypto.randomUUID(),
  fingerprint = 'a'.repeat(64);
const root = btoa('r'.repeat(32)),
  key = 'test-key'.repeat(7);
const names = Array.from(
  { length: 7 },
  (_, i) => 'fixture' + i + (i < 5 ? '.app' : '.page'),
);
const make = () => ({
  account,
  observedAt: Date.now() - 2000,
  currency: 'USD ($)' as const,
  term: 'Cost for 1-year renewal (2 years for .ai)' as const,
  rows: names.map((domain) => ({
    domain,
    expires: '2099/03/02',
    cost: '$1,001.20 - Renew',
  })),
});
let mf: Miniflare,
  db: D1Database,
  env: Env,
  cipher: Awaited<ReturnType<typeof tenantDataCipher>>;
beforeAll(async () => {
  const scope = await sha256Hex(
    JSON.stringify([workspace, account, fingerprint, names]),
  );
  const bindings = {
    DOMBOT_AUTH: 'gateway',
    DOMBOT_WORKSPACE_ID: workspace,
    DOMBOT_GATEWAY_SECRET: key,
    DOMBOT_SECRET: root,
    DYNADOT_PORTAL_SCOPE: scope,
  };
  const script = (
    await build({
      entryPoints: ['src/hosted/provisioned-tenant.ts'],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      external: ['cloudflare:*', 'node:*'],
    })
  ).outputFiles[0].text;
  mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      script,
      compatibilityDate: '2026-10-01',
      compatibilityFlags: ['nodejs_compat'],
      d1Databases: { DB: 'quotes' },
      bindings,
      durableObjects: {
        WORKSPACE_COORDINATOR: {
          className: 'WorkspaceCoordinator',
          useSQLite: true,
        },
      },
    }),
  );
  db = (await mf.getD1Database('DB')) as unknown as D1Database;
  env = { ...bindings, DB: db } as unknown as Env;
  cipher = await tenantDataCipher(parseRootSecret(root));
  await db.exec(
    'CREATE TABLE docs(ns TEXT,key TEXT,value TEXT,updated_at INTEGER,PRIMARY KEY(ns,key))',
  );
}, 30000);
afterAll(async () => {
  await mf?.dispose();
});
async function seed(ns: string, value: unknown) {
  const sealed = JSON.stringify({
    __sealed: 1,
    alg: cipher.alg,
    ct: await cipher.seal(JSON.stringify(value)),
  });
  await db
    .prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?,?)')
    .bind(ns, account, sealed, Date.now())
    .run();
}
async function saved() {
  const { results } = await db
    .prepare(
      "SELECT key,value FROM docs WHERE ns='registrar-portal-quotes' ORDER BY key",
    )
    .all<{ key: string; value: string }>();
  return Promise.all(
    results.map(async (r) =>
      JSON.parse(await cipher.open(JSON.parse(r.value).ct)),
    ),
  );
}
const holdings = () => ({
  data: {
    lastSyncedAt: Date.now() - 3000,
    domains: names.map((domainName) => ({
      domainName,
      registrar: 'dynadot',
      expirationDate: '2099-03-01T22:00:00Z',
    })),
  },
});
beforeEach(async () => {
  await db.exec('DELETE FROM docs');
  await seed('dynadot-pricing-capabilities', { fingerprint });
  await seed('registrar-domains', holdings());
});
it('updates exact account prices, including unchanged fees, without accepting replays', async () => {
  const batch = make();
  expect(await refreshPortalQuotes(env, portalBatch.parse(batch))).toEqual({
    updated: 7,
    observedAt: batch.observedAt,
  });
  expect(await saved()).toEqual(
    names.map(() => ({
      currency: 'USD',
      renewal: 1001.2,
      observedAt: batch.observedAt,
    })),
  );
  const second = structuredClone(batch);
  second.observedAt++;
  second.rows[0].cost = '$900.09  -  Renew';
  expect((await refreshPortalQuotes(env, second))?.updated).toBe(7);
  expect(await refreshPortalQuotes(env, batch)).toBeNull();
  expect(await refreshPortalQuotes(env, second)).toBeNull();
  const actual = await saved();
  expect(actual[0].renewal).toBe(900.09);
  expect(actual.every((q) => q.observedAt === second.observedAt)).toBe(true);
});
it('rejects the wrong expiry, fingerprint, workspace, edited names and stale observations without partial writes', async () => {
  const a = make();
  for (const invalid of [
    { ...a, observedAt: Date.now() - 3601000 },
    { ...a, observedAt: Date.now() + 60000 },
    { ...a, account: crypto.randomUUID() },
  ])
    expect(await refreshPortalQuotes(env, invalid)).toBeNull();
  for (const change of [
    { expires: '2099/03/01' },
    { domain: names[0] },
    { domain: 'other.app' },
    { cost: '$0.00 - Renew' },
  ]) {
    const b = make();
    Object.assign(b.rows[6], change);
    expect(await refreshPortalQuotes(env, b)).toBeNull();
  }
  expect(
    await refreshPortalQuotes(
      { ...env, DOMBOT_WORKSPACE_ID: crypto.randomUUID() },
      a,
    ),
  ).toBeNull();
  await seed('dynadot-pricing-capabilities', { fingerprint: 'b'.repeat(64) });
  expect(await refreshPortalQuotes(env, a)).toBeNull();
  expect(await saved()).toEqual([]);
});
it('holds the entire set on a removed domain or stale inventory', async () => {
  const b = holdings();
  b.data.lastSyncedAt -= 3 * 86400000;
  await seed('registrar-domains', b);
  expect(await refreshPortalQuotes(env, make())).toBeNull();
  const c = holdings();
  c.data.domains.pop();
  await seed('registrar-domains', c);
  expect(await refreshPortalQuotes(env, make())).toBeNull();
  expect(await saved()).toEqual([]);
});
it('refuses malformed prices, missing names, other terms and non-USD fees', () => {
  const a = make();
  for (const change of [
    { currency: 'CAD ($)' },
    { term: '2 years' },
    { rows: [] },
    { rows: [...a.rows, a.rows[0]] },
  ])
    expect(portalBatch.safeParse({ ...a, ...change }).success).toBe(false);
  for (const cost of [
    '$1,10.99 - Renew',
    '€500.00 - Renew',
    '$11.30 - Buy',
    '$5 - Renew',
    '14.50',
    '-$13.40 - Renew',
  ]) {
    const b = make();
    b.rows[0].cost = cost;
    expect(portalBatch.safeParse(b).success).toBe(false);
  }
});
it('requires signed private admission and rejects unapproved traffic', async () => {
  for (const owner of ['user', null, undefined]) {
    const req = new Request('https://workspace.internal' + portalPath, {
      method: 'POST',
      body: JSON.stringify(make()),
    });
    if (owner !== undefined)
      req.headers.set(
        PROOF_HEADER,
        await signGatewayRequest(key, workspace, owner, req),
      );
    const res = await mf.dispatchFetch(req.url, {
      method: 'POST',
      body: await req.text(),
      headers: Object.fromEntries(req.headers),
    });
    expect(res.status).toBe(owner === null ? 409 : 403);
  }
  expect(await saved()).toEqual([]);
});

it('retains the source timestamp after a collector delay', async () => {
  const batch = make();
  batch.observedAt = Date.now() - 45 * 60_000;
  expect((await refreshPortalQuotes(env, batch))?.updated).toBe(7);
  expect((await saved()).every((q) => q.observedAt === batch.observedAt)).toBe(
    true,
  );
});

it('validates other annual portfolios without changing the signed enrollment', async () => {
  const b = make();
  for (const n of [1, 6, 8, 17]) {
    const rows = Array.from({ length: n }, (_, i) => ({
      ...b.rows[0],
      domain: 'new' + i + '.com',
    }));
    expect(portalBatch.safeParse({ ...b, rows }).success).toBe(true);
    expect(await refreshPortalQuotes(env, { ...b, rows })).toBeNull();
  }
});
