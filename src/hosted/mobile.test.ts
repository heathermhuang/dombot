import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { MemoryDocStore } from '../core/storage/doc-store';
import { configureStore, hydrateStores } from '../core/storage/namespace';
import { updateSettings } from '../core/services/settings';
import {
  addImportedDomains,
  getImportedDomains,
} from '../core/services/imported-domains';
import { DomainEventSource } from '../shared/domain-events';
import { createMcpRoutes } from '../core/mcp/routes';
import {
  verifyGatewayRequest,
  delegatedMcpAuth,
} from '../shared/gateway-proof';
import { tokenHash, opaqueToken } from './crypto';
import { Accounts } from './accounts';
import { drainMobilePush, wakeMobileBuyers } from './mobile-push';
import { queryArgs } from './mobile-ask';
import gateway from './gateway';

const origin = 'https://domains.domains',
  base = origin + '/mobile/v1';
const id = crypto.randomUUID(),
  owner = crypto.randomUUID(),
  secret = 'controlled-gateway-key-'.repeat(3);
const name = 'fixture.net',
  verifier = opaqueToken(),
  state = opaqueToken();
const challenge = createHash('sha256').update(verifier).digest('base64url');
const client = crypto.randomUUID(),
  grant = opaqueToken();
let env: HostedEnv, mf: Miniflare, db: D1Database, session: string;
const calls: string[] = [];
const lead = crypto.randomUUID();
let leadTime = 0;
const now = Date.now(),
  date = new Date(now + 3 * 86400000).toISOString().slice(0, 10);
const item = {
  key: name + '|' + date + '|soon',
  cycle: name + '|' + date,
  domain: name,
  date,
  stage: 'soon',
  autoRenew: false,
  stale: false,
  decision: null,
};
beforeAll(async () => {
  const Original = globalThis.Request;
  vi.stubGlobal(
    'Request',
    class extends Original {
      constructor(
        input: ConstructorParameters<typeof Original>[0],
        init?: RequestInit,
      ) {
        super(input, { ...init, duplex: 'half' } as RequestInit);
      }
    },
  );
  mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      script: 'export default {fetch(){return new Response("ok")}}',
      d1Databases: { DB: 'mobile-test' },
    }),
  );
  db = (await mf.getD1Database('DB')) as unknown as D1Database;
  for (const file of [
    '0001_control',
    '0003_lifecycle',
    '0005_passwordless_passkeys',
    '0010_shared_mcp',
    '0021_shared_mcp_permissions',
    '0043_mcp_consent',
    '0044_mcp_generation',
    '0045_mcp_sync',
    '0047_mcp_capacity',
    '0049_mobile',
    '0050_mcp_refresh_tokens',
  ]) {
    await db.exec(
      readFileSync('hosted/migrations/' + file + '.sql', 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
  }
  await db
    .prepare('INSERT INTO workspaces(id,label) VALUES(?,?)')
    .bind(id, 'Beta')
    .run();
  await db
    .prepare(
      'INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,?,?)',
    )
    .bind(owner, 'beta@example.test', id, 'fixture', now)
    .run();
  await db
    .prepare('INSERT INTO mcp_clients(id,metadata,created_at) VALUES(?,?,?)')
    .bind(client, '{}', now)
    .run();
  await db
    .prepare(
      'INSERT INTO mcp_grants(id,token_hash,client_id,user_id,workspace_id,resource,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)',
    )
    .bind(
      crypto.randomUUID(),
      await tokenHash(grant),
      client,
      owner,
      id,
      origin + '/mcp',
      now,
      now + 600000,
    )
    .run();
  configureStore(new MemoryDocStore());
  await hydrateStores();
  updateSettings({ mcpEnabled: true });
  addImportedDomains(
    [{ domainName: name, fields: { expirationDate: date, autoRenew: false } }],
    { source: DomainEventSource.User },
  );
  const tenant = {
    async fetch(request: Request) {
      const proof = await verifyGatewayRequest(secret, id, request);
      if (!proof) return new Response('Denied', { status: 403 });
      const path = new URL(request.url).pathname;
      if (path === '/mcp' && proof.mcp) {
        const rpc = (await request.clone().json()) as {
          method: string;
          params?: { name?: string };
        };
        calls.push(rpc.params?.name ?? rpc.method);

        return createMcpRoutes({
          version: '1.0',
          enforceScopes: true,
          managedTools: proof.mcpTools,
          verifyStaticToken: (_, req) =>
            delegatedMcpAuth(req, {
              DOMBOT_AUTH: 'gateway',
              DOMBOT_WORKSPACE_ID: id,
              DOMBOT_GATEWAY_SECRET: secret,
            }),
        }).fetch(request);
      }
      if (proof.owner !== owner) return new Response('Denied', { status: 403 });
      if (path === '/notifications/decisions')
        return Response.json({ items: [item], count: 1 });
      if (path === '/sales/inbox')
        return Response.json({
          items: leadTime
            ? [
                {
                  id: lead,
                  domain: name,
                  status: 'new',
                  updatedAt: leadTime,
                  verification: 'verified',
                  email: 'private@example.test',
                },
              ]
            : [],
          cursor: null,
        });
      if (path === '/sales/inbox/' + lead)
        return Response.json({
          verification: 'verified',
          status: 'new',
          messages: [],
          receivedAt: leadTime,
        });
      if (path === '/api/getImportedDomains')
        return Response.json({ result: getImportedDomains() });
      if (path === '/api/hydrateFromCache')
        return Response.json({
          result: { portfolio: null, pricing: {}, detail: {} },
        });
      return Response.json({ result: [] });
    },
  };
  env = {
    CANONICAL_ORIGIN: origin,
    CONTROL_DB: db,
    MOBILE_ENABLED: 'true',
    MOBILE_EXPO_ACCESS_TOKEN: 'fixture',
    AUTH_PEPPER: secret,
    WORKSPACES: JSON.stringify([{ id, label: 'Beta', binding: 'WORKSPACE_0' }]),
    GATEWAY_KEYS: JSON.stringify({ [id]: secret }),
    WORKSPACE_0: tenant,
  } as unknown as HostedEnv;
  session = (await new Accounts(db, secret).newSession({
    id: owner,
    email: 'beta@example.test',
    workspace_id: id,
    label: 'Beta',
    credentialHash: 'fixture',
  }))!;
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await mf?.dispose();
});
function post(path: string, body: unknown, token?: string) {
  return gateway.fetch(
    new Request(base + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
    }),
    env,
  );
}
it('limits Ask filters to supported cached reads and uses whole calendar dates', () => {
  expect(queryArgs({ days: 7 }, new Date('2026-12-26T20:00Z'))).toMatchObject({
    expiresAfter: '2026-12-26',
    expiresBefore: '2027-01-03',
  });
  expect(() => queryArgs({ tool: 'renew' })).toThrow();
});
it('connects the phone, reads inventory and invokes the actual scoped MCP tool, sends one opt-in push with mail off, then signs out', async () => {
  const consent = await gateway.fetch(
    new Request(base + '/authorize', {
      method: 'POST',
      headers: { Origin: origin, Cookie: '__Host-dd_session=' + session },
      body: new URLSearchParams({ user: owner, state, challenge }),
    }),
    env,
  );
  expect(consent.status).toBe(200);
  const code = (await consent.text()).match(
    /complete\?code=([a-f0-9]{64})/,
  )![1];
  const response = await post('/exchange', { code, verifier });
  expect(response.status).toBe(200);
  const { token } = (await response.json()) as { token: string };
  expect((await post('/exchange', { code, verifier })).status).toBe(401);
  const view = await post(
    '/request',
    { action: 'portfolio', zone: 'UTC' },
    token,
  );
  expect(await view.json()).toMatchObject({
    workspace: id,
    rows: [{ name, auto: false }],
    reminders: [item],
  });
  const ask = {
    action: 'ask',
    question: 'What expires in the next 30 days?',
    grant,
  };
  const answer = await post('/request', ask, token);
  expect(await answer.json()).toMatchObject({
    tool: 'portfolio_query',
    total: 1,
    rows: [{ domainName: name }],
  });
  expect(calls).toEqual([
    'initialize',
    'notifications/initialized',
    'portfolio_query',
  ]);
  await db.prepare('UPDATE mcp_grants SET revoked_at=?').bind(Date.now()).run();
  expect((await post('/request', ask, token)).status).toBe(403);
  const prefs = {
    action: 'push',
    preferences: { renewals: true, buyers: false, quiet: false, zone: 'UTC' },
    token: 'ExpoPushToken[abcdefghijklmnop]',
  };
  expect((await post('/request', prefs, token)).status).toBe(200);
  const send = vi.fn(async () =>
    Response.json({ data: { status: 'ok', id: 'ticket' } }),
  );
  vi.stubGlobal('fetch', send);
  await drainMobilePush(env);
  await db.prepare('UPDATE mobile_devices SET next_check=0').run();
  await drainMobilePush(env);
  expect(send).toHaveBeenCalledTimes(1);
  leadTime = Date.now();
  await wakeMobileBuyers(env, id);
  expect(send).toHaveBeenCalledTimes(1);
  prefs.preferences.buyers = true;
  expect((await post('/request', prefs, token)).status).toBe(200);
  await Promise.all([wakeMobileBuyers(env, id), wakeMobileBuyers(env, id)]);
  expect(send).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(send.mock.calls)).not.toContain(name);
  const refreshed = await post(
    '/request',
    { action: 'portfolio', zone: 'UTC' },
    token,
  );
  expect(await refreshed.text()).not.toContain('private@example.test');
  await db
    .prepare("UPDATE mobile_deliveries SET updated=0 WHERE state='ticket'")
    .run();
  await drainMobilePush(env);
  expect(
    await db
      .prepare("SELECT count(*) n FROM mobile_deliveries WHERE state='unknown'")
      .first('n'),
  ).toBe(2);
  expect((await post('/request', { action: 'logout' }, token)).status).toBe(
    200,
  );
  expect(
    (await post('/request', { action: 'portfolio', zone: 'UTC' }, token))
      .status,
  ).toBe(401);
  expect(
    await db.prepare('SELECT 1 FROM mobile_deliveries').first(),
  ).toBeNull();
}, 20000);
