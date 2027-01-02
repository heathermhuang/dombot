import { generateKeyPair, exportPKCS8 } from 'jose';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { importDomains, planImport } from '../core/services/domain-import';
import {
  CONNECTION_RESULT_HEADER,
  CONNECTION_RESULT_CONTRACT,
} from '../shared/connection-contract';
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
import { Hono } from 'hono';
import { buildAuthConfig, type AuthConfig } from '../worker/auth';
import { createSalesRoutes } from '../worker/sales-routes';
import { SalesStore } from '../worker/sales-store';
import type { RegistrationLookup } from '../shared/ipc';
import type { SalesListing } from '../shared/sales-api';
import { SalesInquiryStore } from '../worker/sales-inquiry-store';
import { recordVerifiedRecipient } from './verified-recipient';
import { projectHoldings } from './mobile-portfolio';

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

const managedName = 'managed.net';
const managedRows = ['primary', 'secondary'].map((accountId) => ({
  accountId,
  registrar: accountId === 'primary' ? 'porkbun' : 'dynadot',
  domainName: managedName,
  source: 'registrar',
  expirationDate: date,
  autoRenew: false,
  nameservers: ['ns1.fixture.net'],
}));
let portfolioRead: ((path: string) => Promise<void>) | undefined;
let managementFixture = false;
let registration = true;
let registrationRead:
  | ((maxQueries: number) => Promise<Record<string, RegistrationLookup>>)
  | undefined;
let details = { autoRenew: false, nameservers: ['ns1.fixture.net'] };
let writes = 0;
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
      d1Databases: { DB: 'mobile-test', INBOX: 'mobile-test-inbox' },
    }),
  );
  db = (await mf.getD1Database('DB')) as unknown as D1Database;
  for (const file of [
    '0001_control',
    '0003_lifecycle',
    '0005_passwordless_passkeys',
    '0010_shared_mcp',
    '0021_shared_mcp_permissions',
    '0006_sales_delivery',
    '0023_production_import_qa',
    '0042_portfolio_activity',
    '0043_mcp_consent',
    '0044_mcp_generation',
    '0045_mcp_sync',
    '0047_mcp_capacity',
    '0049_mobile',
    '0050_mcp_refresh_tokens',
    '0051_mobile_inbox',
    '0052_mobile_setup',
    '0053_mobile_management',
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
  let syncedAccount = '';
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
      await portfolioRead?.(path);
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
      if (
        path === '/api/previewDomainImport' ||
        path === '/api/importDomains'
      ) {
        const { args } = await request.json<{
          args: Parameters<typeof importDomains>;
        }>();
        return Response.json({
          result:
            path === '/api/importDomains'
              ? importDomains(...args)
              : planImport(args[0]),
        });
      }
      if (path === '/api/connectRegistrarAccount') {
        const { args } = await request.json<{ args: unknown[] }>();
        if (
          request.headers.get(CONNECTION_RESULT_HEADER) !==
            CONNECTION_RESULT_CONTRACT ||
          args[0] !== 'dynadot' ||
          args[2] !== 'Test account'
        )
          return new Response(null, { status: 400 });
        return Response.json({
          result: ['fixture-ok', 'fixture-sync-error'].includes(
            Reflect.get(args[1] as object, 'apiKey'),
          )
            ? {
                success: true,
                account: {
                  id:
                    Reflect.get(args[1] as object, 'apiKey') === 'fixture-ok'
                      ? 'new-account'
                      : 'failed-sync',
                  registrar: 'dynadot',
                  private: 'must not return',
                },
              }
            : {
                success: false,
                message: 'unsafe provider response',
                status:
                  Reflect.get(args[1] as object, 'apiKey') ===
                  'fixture-forbidden'
                    ? 403
                    : 401,
              },
        });
      }
      if (path === '/api/syncRegistrar' && !managementFixture) {
        const { args } = await request.json<{ args: [string, string] }>();
        expect(args[0]).toBe('dynadot');
        if (args[1] === 'failed-sync')
          return new Response(null, { status: 503 });
        expect(args[1]).toBe('new-account');
        syncedAccount = args[1];
        return Response.json({ result: { private: 'must not return' } });
      }
      if (
        path === '/api/getRegistrarMetadata' &&
        syncedAccount &&
        !managementFixture
      )
        return Response.json({
          result: [
            {
              name: 'dynadot',
              accountId: syncedAccount,
              enabled: true,
              sync: { lastSyncedAt: now, lastError: null, domainCount: 12 },
            },
          ],
        });
      if (path === '/sales/listings')
        return Response.json({ items: [], cursor: null });
      if (path === '/api/lookupRegistrations') {
        if (registrationRead) {
          const { args } = await request.json<{
            args: [string[], { maxQueries: number }];
          }>();
          return Response.json({
            result: await registrationRead(args[1].maxQueries),
          });
        }
        return Response.json({
          result: managementFixture
            ? {
                [name]: {
                  registered: registration,
                  checkedAt: new Date().toISOString(),
                },
              }
            : {},
        });
      }
      if (managementFixture && path === '/api/getRegistrarMetadata')
        return Response.json({
          result: managedRows.map((row) => ({
            name: row.registrar,
            accountId: row.accountId,
            enabled: true,
            configured: true,
            displayName: 'Dynadot',
            features: ['setAutoRenew', 'setNameservers'],
            sync: { lastSyncedAt: now, lastError: null },
          })),
        });
      if (managementFixture && path === '/api/readRegistrarSettings') {
        const { args } = await request.json<{
          args: [{ accountId: string }];
        }>();
        return Response.json({
          result:
            args[0].accountId === 'secondary' ? details : { autoRenew: true },
        });
      }
      if (managementFixture && path === '/api/applyDomainOp') {
        const { args } = await request.json<{
          args: [{ accountId: string }, { enabled: boolean }];
        }>();
        expect(args[0]).toMatchObject({
          accountId: 'secondary',
          domainName: managedName,
          registrar: 'dynadot',
        });
        writes++;
        expect(args[1].enabled).toBe(true);
        return Response.json({ result: { status: 'unknown' } });
      }
      // The existing fixture emulates the previous tenant engine.
      if (path === '/api/mobile-portfolio')
        return Response.json({ error: 'Unknown method' }, { status: 404 });
      if (path === '/api/getImportedDomains')
        return Response.json({ result: getImportedDomains() });
      if (path === '/api/hydrateFromCache')
        return Response.json({
          result: {
            portfolio: managementFixture
              ? {
                  domains: managedRows,
                  errors: [],
                }
              : null,
            pricing: {},
            detail: {},
          },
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
function post(
  path: string,
  body: unknown,
  token?: string,
  ctx?: ExecutionContext,
) {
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
    ctx,
  );
}
it('limits Ask filters to supported cached reads and uses whole calendar dates', () => {
  expect(queryArgs({ days: 7 }, new Date('2026-12-26T20:00Z'))).toMatchObject({
    expiresAfter: '2026-12-26',
    expiresBefore: '2027-01-03',
  });
  expect(() => queryArgs({ tool: 'renew' })).toThrow();
});
it('opens the portfolio while registry refresh is pending and uses the new evidence on the next read', async () => {
  const consent = await gateway.fetch(
    new Request(base + '/authorize', {
      method: 'POST',
      headers: { Origin: origin, Cookie: '__Host-dd_session=' + session },
      body: new URLSearchParams({ user: owner, state, challenge }),
    }),
    env,
  );
  const code = new URL(consent.headers.get('location')!).searchParams.get(
    'code',
  );
  const { token } = await (
    await post('/exchange', { code, verifier })
  ).json<{ token: string }>();

  const background: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (task: Promise<unknown>) => background.push(task),
    passThroughOnException() {},
  } as ExecutionContext;
  let finishRegistry!: () => void;
  const registry = new Promise<void>((resolve) => {
    finishRegistry = resolve;
  });
  let cached: Record<string, RegistrationLookup> = {};
  const calls: number[] = [];
  registrationRead = async (maxQueries) => {
    calls.push(maxQueries);
    if (maxQueries > 0) {
      await registry;
      cached = {
        [name]: {
          registered: false,
          checkedAt: new Date().toISOString(),
          registrar: null,
          created: null,
          expires: null,
        } as RegistrationLookup,
      };
    }
    return cached;
  };
  const portfolio = () =>
    post('/request', { action: 'portfolio', zone: 'UTC' }, token, ctx);
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const first = portfolio();
  try {
    const response = await Promise.race([
      first,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error('Portfolio still waiting for the registry')),
          2200,
        );
      }),
    ]);
    expect(await response.json()).toMatchObject({
      rows: [{ name, registered: null }],
      reminders: [item],
    });
    expect(background).toHaveLength(2); // refresh and activity
    await vi.waitFor(() => expect(calls).toEqual([0, 8]));

    finishRegistry();
    await Promise.all(background);
    expect(await (await portfolio()).json()).toMatchObject({
      rows: [],
      archive: [{ name, registered: false }],
      reminders: [],
    });
    expect(background).toHaveLength(3); // only the second activity write
    expect(calls.filter((n) => n > 0)).toEqual([8]);
    await Promise.all(background);
    expect(
      await db
        .prepare(
          "select sum(hits) n from portfolio_activity where action='open' and user_id=?",
        )
        .bind(owner)
        .first('n'),
    ).toBe(2);
  } finally {
    clearTimeout(timeout);
    finishRegistry();
    await Promise.allSettled([first, ...background]);
    registrationRead = undefined;
    await post('/request', { action: 'logout' }, token);
  }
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
  expect(consent.status).toBe(303);
  expect(consent.headers.get('content-security-policy')).toContain(
    "form-action 'self' domains.domains.mobile:",
  );
  const callback = new URL(consent.headers.get('location')!);
  expect(callback.href.split('?')[0]).toBe('domains.domains.mobile://complete');
  expect(callback.searchParams.get('state')).toBe(state);
  const code = callback.searchParams.get('code');
  expect(code).toMatch(/^[a-f0-9]{64}$/);
  const response = await post('/exchange', { code, verifier });
  expect(response.status).toBe(200);
  const { token } = (await response.json()) as { token: string };
  expect((await post('/exchange', { code, verifier })).status).toBe(401);
  // Hold the first tenant read until the other independent reads have started.
  const paths = new Set<string>();
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  portfolioRead = async (path) => {
    paths.add(path);
    if (
      [
        '/api/mobile-portfolio',
        '/notifications/decisions',
        '/sales/inbox',
      ].every((p) => paths.has(p))
    )
      release();
    await ready;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const view = await Promise.race([
    post('/request', { action: 'portfolio', zone: 'UTC' }, token),
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(Error('Independent portfolio reads were serialized')),
        2000,
      );
    }),
  ]).finally(() => {
    clearTimeout(timer);
    portfolioRead = undefined;
    release();
  });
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
  const chat = async (question: string, options: unknown = {}) =>
    post('/request', { ...ask, question, chat: options }, token);
  const first = (await (await chat(ask.question)).json()) as {
    criteria: unknown;
  };
  expect(first).toMatchObject({ criteria: { days: 30 }, total: 1 });
  const follow = await chat('Only those with auto-renew off?', {
    previous: first.criteria,
  });
  expect(await follow.json()).toMatchObject({
    criteria: { days: 30, autoRenew: false },
    total: 1,
  });
  expect(
    await (await chat('And only .com?', { previous: first.criteria })).json(),
  ).toMatchObject({ total: 0 });
  expect(
    await (
      await chat(ask.question, { previous: first.criteria, offset: 1 })
    ).json(),
  ).toMatchObject({ total: 1, rows: [] });
  expect(
    (await chat('Next', { previous: { tool: 'renew' }, offset: 1 })).ok,
  ).toBe(false);
  const run = vi
    .fn()
    .mockResolvedValueOnce({ response: '{"days":30,"tld":"net"}' })
    .mockResolvedValueOnce({ response: { tld: 'net', sort: 'domainName' } })
    .mockResolvedValueOnce({
      choices: [{ message: { content: '{"tld":"net"}' } }],
    })
    .mockResolvedValueOnce({ response: { tool: 'change_dns' } })
    .mockResolvedValueOnce({ response: '{"tool":"change_dns"}' });
  const modelEnv = {
    ...env,
    MOBILE_ASK_AI: 'true',
    SALES_COPY_AI: { run },
  } as unknown as HostedEnv;
  const question = 'Of those, which end in dot net?';
  const freeForm = () =>
    gateway.fetch(
      new Request(base + '/request', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...ask,
          question,
          chat: { previous: first.criteria },
        }),
      }),
      modelEnv,
    );
  expect(await (await freeForm()).json()).toMatchObject({
    criteria: { days: 30, tld: 'net' },
    total: 1,
  });
  const payload = run.mock.calls[0][1].messages;
  expect(JSON.parse(payload[1].content)).toEqual({
    previous: { days: 30 },
    question,
  });
  for (const value of [name, grant, token, session])
    expect(JSON.stringify(payload)).not.toContain(value);
  expect(await (await freeForm()).json()).toMatchObject({
    criteria: { tld: 'net', sort: 'domainName' },
    total: 1,
  });
  expect(await (await freeForm()).json()).toMatchObject({
    criteria: { tld: 'net' },
    total: 1,
  });
  expect((await freeForm()).status).toBe(422);
  expect((await freeForm()).status).toBe(422);
  const setup = origin + '/account/setup/registrar';
  expect(
    (await gateway.fetch(new Request(setup), env)).headers.get('location'),
  ).toContain('next=%2Faccount%2Fsetup%2Fregistrar');
  expect(
    (
      await gateway.fetch(
        new Request(setup, {
          headers: { Cookie: '__Host-dd_session=' + session },
        }),
        env,
      )
    ).headers.get('location'),
  ).toBe('/w/' + id + '/?setup=registrar#/settings?tab=registrars');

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
  const nativeToken = 'apns:' + 'a1'.repeat(32);
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  const registration = { ...prefs, token: nativeToken };
  expect((await post('/request', registration, token)).status).toBe(503);
  const previousSender = env.MOBILE_EXPO_ACCESS_TOKEN;
  env.MOBILE_EXPO_ACCESS_TOKEN = undefined;
  env.MOBILE_APNS = JSON.stringify({
    keyId: 'TEST000002',
    teamId: 'KAN26DP8R6',
    privateKey: await exportPKCS8(privateKey),
  });
  try {
    expect((await post('/request', { action: 'testPush' }, token)).status).toBe(
      409,
    );
    expect((await post('/request', registration, token)).status).toBe(200);
    expect(
      (
        await post(
          '/request',
          { action: 'testPush', token: nativeToken },
          token,
        )
      ).status,
    ).toBe(400);
    const direct = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', direct);
    const info = await (
      await post('/request', { action: 'portfolio', zone: 'UTC' }, token)
    ).json();
    expect(info).toMatchObject({
      pushEnrolled: true,
      pushPlatforms: { ios: true, android: false },
    });
    expect(JSON.stringify(info)).not.toContain(nativeToken);
    expect(
      await (await post('/request', { action: 'testPush' }, token)).json(),
    ).toEqual({ accepted: true });
    expect(direct).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(direct.mock.calls)).not.toContain(name);
    await db.prepare('DELETE FROM mobile_deliveries').run();
    await db.prepare('UPDATE mobile_devices SET next_check=0').run();
    await drainMobilePush(env);
    expect(
      await db
        .prepare(
          "SELECT count(*) n FROM mobile_deliveries WHERE state='accepted' AND ticket IS NULL",
        )
        .first('n'),
    ).toBeGreaterThan(0);
    direct.mockResolvedValueOnce(new Response(null, { status: 410 }));
    expect((await post('/request', { action: 'testPush' }, token)).status).toBe(
      409,
    );
    expect(
      await db
        .prepare(
          'SELECT count(*) n FROM mobile_devices WHERE push_token IS NOT NULL',
        )
        .first('n'),
    ).toBe(0);
  } finally {
    delete env.MOBILE_APNS;
    env.MOBILE_EXPO_ACCESS_TOKEN = previousSender;
  }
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

it('requires approval for setup, previews and applies imports, and never returns registrar credentials', async () => {
  const phone = async (setup: string) => {
    const consent = await gateway.fetch(
      new Request(base + '/authorize', {
        method: 'POST',
        headers: { Origin: origin, Cookie: '__Host-dd_session=' + session },
        body: new URLSearchParams({ user: owner, challenge, state, setup }),
      }),
      env,
    );
    const code = new URL(consent.headers.get('location')!).searchParams.get(
      'code',
    );
    const { token } = (await (
      await post('/exchange', { code, verifier })
    ).json()) as { token: string };
    return (payload: unknown) => post('/request', payload, token);
  };
  const legacy = await phone('0'),
    call = await phone('1');
  const lookup = { action: 'lookupDomain', domain: 'setup-example.net' };
  expect((await legacy(lookup)).status).toBe(403);
  expect((await call({ ...lookup, domain: 'not a name' })).status).toBe(400);
  const registry = vi.fn(async (url: string) =>
    Response.json(
      url === 'https://data.iana.org/rdap/dns.json'
        ? { services: [[['net'], ['https://rdap.registry.example/']]] }
        : {
            ldhName: lookup.domain,
            events: [
              {
                eventAction: 'registration',
                eventDate: '2022-03-14T00:00:00Z',
              },
              { eventAction: 'expiration', eventDate: '2027-12-31T00:00:00Z' },
            ],
          },
    ),
  );
  vi.stubGlobal('fetch', registry);
  const found = (await (await call(lookup)).json()) as {
    status: string;
    row: { domain: string; createdDate: string; expirationDate: string };
  };
  expect(found).toEqual({
    status: 'found',
    row: {
      domain: lookup.domain,
      createdDate: '2022-03-14',
      expirationDate: '2027-12-31',
    },
  });
  expect(getImportedDomains()[lookup.domain]).toBeUndefined();
  const activity = async (action: string) =>
    (await db
      .prepare(
        'SELECT sum(hits) n FROM portfolio_activity WHERE user_id=? AND action=?',
      )
      .bind(owner, action)
      .first<number>('n')) ?? 0;
  const opens = await activity('open');
  const domain = 'setup-example.net',
    rows = [
      {
        ...found.row,
        amount: '12.50',
        currency: 'USD',
        autoRenew: false,
      },
    ];
  const add = {
    action: 'addDomains',
    rows,
    preview: true,
    importId: crypto.randomUUID(),
  };
  expect((await legacy(add)).status).toBe(403);
  const catalog = await (await call({ action: 'setupCatalog' })).json();
  expect(catalog).toMatchObject({
    providers: expect.arrayContaining([
      expect.objectContaining({ id: '101domain', name: '101domain' }),
      expect.objectContaining({
        id: 'dynadot',
        links: expect.arrayContaining([
          expect.objectContaining({
            url: 'https://www.dynadot.com/account/domain/setting/api.html',
          }),
        ]),
        fields: expect.arrayContaining([
          expect.objectContaining({ name: 'apiKey', secret: true }),
        ]),
      }),
    ]),
  });
  for (const bad of [
    [{ domain: 'bad' }],
    [...rows, ...rows],
    [{ domain, spelling: 'invalid' }],
    [{ domain, expirationDate: '2026-02-31' }],
  ])
    expect((await call({ ...add, rows: bad, preview: false })).status).toBe(
      400,
    );
  expect(await (await call(add)).json()).toMatchObject({ counts: { new: 1 } });
  expect(getImportedDomains()[domain]).toBeUndefined();
  expect(await activity('import')).toBe(0);
  expect(await (await call({ ...add, preview: false })).json()).toMatchObject({
    counts: { new: 1 },
  });
  expect(getImportedDomains()[domain]).toMatchObject({
    createdDate: '2022-03-14',
    expirationDate: '2027-12-31',
  });
  expect(await (await call({ ...add, preview: false })).json()).toMatchObject({
    counts: { unchanged: 1 },
  });
  expect(
    (
      await call({
        ...add,
        rows: [{ domain, expirationDate: '2028-01-01' }],
        preview: false,
      })
    ).status,
  ).toBe(409);
  expect(await activity('import')).toBe(1);
  const connect = {
    action: 'connectRegistrar',
    registrar: 'dynadot',
    label: 'Test account',
    credentials: { apiKey: 'fixture-ok', apiSecret: 'fixture-secret' },
  };
  expect((await legacy(connect)).status).toBe(403);
  expect(
    (
      await call({
        ...connect,
        credentials: { ...connect.credentials, unknown: 'value' },
      })
    ).status,
  ).toBe(400);
  expect((await call({ ...connect, credentials: {} })).status).toBe(400);
  const deny = await call({
    ...connect,
    credentials: { ...connect.credentials, apiKey: 'fixture-bad' },
  });
  expect(deny.status).toBe(422);
  const denied = await deny.json();
  expect(denied).toMatchObject({ code: 'dynadot_key_rejected' });
  expect(JSON.stringify(denied)).not.toMatch(/unsafe provider|fixture-/);
  const forbidden = await call({
    ...connect,
    credentials: { ...connect.credentials, apiKey: 'fixture-forbidden' },
  });
  expect(forbidden.status).toBe(422);
  expect(await forbidden.json()).not.toHaveProperty('code');
  // Start a fresh fixture window for the two successful saves. The approval,
  // malformed-input and rejection cases above share this workspace's budget.
  const prefix = await tokenHash('mobile:connectRegistrar:' + id);
  await db
    .prepare('DELETE FROM rate_limits WHERE key = ?')
    .bind(prefix + ':' + Math.floor(Date.now() / 600_000))
    .run();
  expect(await activity('registrar')).toBe(0);
  expect(await (await call(connect)).json()).toEqual({ ok: true, synced: 12 });
  expect(await activity('registrar')).toBe(1);
  expect(
    await (
      await call({
        ...connect,
        credentials: { ...connect.credentials, apiKey: 'fixture-sync-error' },
      })
    ).json(),
  ).toEqual({ ok: true, synced: null });
  const local = {
    action: 'push',
    preferences: { renewals: true, buyers: false, quiet: true, zone: 'UTC' },
    localOnly: true,
    token: null,
  };
  expect((await call(local)).status).toBe(200);
  expect(
    await (await call({ action: 'portfolio', zone: 'UTC' })).json(),
  ).toMatchObject({
    preferences: local.preferences,
    pushEnrolled: false,
    setupAccess: true,
  });
  expect(
    (
      await call({
        ...local,
        preferences: { ...local.preferences, buyers: true },
      })
    ).status,
  ).toBe(400);
  expect(await activity('open')).toBe(opens + 1);
  await call({ action: 'logout' });
  await legacy({ action: 'logout' });
});

it('keeps registrar identity separate from the default label and omits unconfigured slots', () => {
  const source = (name: string, configured: boolean) => ({
    accountId: name,
    name,
    accountLabel: 'Default',
    displayName: name === 'dynadot' ? 'Dynadot' : 'GoDaddy',
    configured,
    enabled: true,
    sync: { lastSyncedAt: null, lastError: null },
  });
  const result = projectHoldings(
    { portfolio: null, pricing: {}, detail: {} },
    {},
    [source('dynadot', true), source('godaddy', false)] as Parameters<
      typeof projectHoldings
    >[2],
    [],
    [],
    [],
  );
  expect(result.accounts).toMatchObject([
    { provider: 'Dynadot', label: 'Default', id: 'dynadot' },
  ]);
});

it('uses the real tenant inbox for verified conversations, retry-safe replies and blocking', async () => {
  const tenant = (await mf.getD1Database('INBOX')) as unknown as D1Database;
  for (const file of [
    '0002_publication',
    '0004_sales',
    '0009_sales_lifecycle',
    '0005_sales_inquiries',
    '0013_unlisted_domain_inquiries',
    '0018_sales_claim_attempts',
  ]) {
    await tenant.exec(
      readFileSync('migrations/' + file + '.sql', 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
  }
  const root = crypto.getRandomValues(new Uint8Array(32));
  const bindings = {
    DB: tenant,
    DOMBOT_SECRET: btoa(String.fromCharCode(...root)),
    DOMBOT_AUTH: 'gateway',
    DOMBOT_GATEWAY_SECRET: secret,
    DOMBOT_WORKSPACE_ID: id,
    DOMBOT_SALES_ORIGIN: origin,
    DOMBOT_SALES_V1: 'true',
    SALES_MAIL_ENABLED: 'true',
  } as Env;
  const sales = await SalesStore.from(bindings);
  const inbox = new SalesInquiryStore(sales, origin);
  const receipt = await inbox.intakeUnlisted({
    domain: name,
    idempotencyKey: crypto.randomUUID(),
    name: 'Sample Buyer',
    email: 'private@example.test',
    message: 'Can we discuss this domain?',
    turnstileToken: 'fixture',
    website: '',
  });
  const auth = await buildAuthConfig(bindings, root);
  const routes = new Hono<{ Bindings: Env; Variables: { auth: AuthConfig } }>();
  routes.use('*', async (c, next) => {
    c.set('auth', auth);
    await next();
  });
  routes.route(
    '/sales',
    createSalesRoutes(async (_c, next) => next()),
  );
  const previous = env;
  env = {
    ...env,
    SALES_MAIL_ENABLED: 'true',
    SALES_MAIL_DELIVERY_VERIFIED: 'true',
    SALES_EMAIL_FROM: 'sales@mail.domains.domains',
    SALES_EMAIL: { send: vi.fn() },
    SALES_MAIL_MONTHLY_LIMIT: '100',
    SALES_MAIL_DAILY_LIMIT: '20',
    WORKSPACE_0: {
      fetch: (req: Request) =>
        new URL(req.url).pathname.startsWith('/sales/')
          ? routes.fetch(req, bindings)
          : previous.WORKSPACE_0.fetch(req),
    },
  } as unknown as HostedEnv;
  try {
    const connect = async (inbox: string) => {
      const response = await gateway.fetch(
        new Request(base + '/authorize', {
          method: 'POST',
          headers: { Origin: origin, Cookie: '__Host-dd_session=' + session },
          body: new URLSearchParams({
            user: owner,
            state,
            challenge,
            inbox,
            management: '1',
          }),
        }),
        env,
      );
      expect(response.status).toBe(303);
      const callback = new URL(response.headers.get('location')!);
      expect(callback.href.split('?')[0]).toBe(
        'domains.domains.mobile://complete',
      );
      expect(callback.searchParams.get('state')).toBe(state);
      const code = callback.searchParams.get('code');
      expect(code).toMatch(/^[a-f0-9]{64}$/);
      return (
        (await (await post('/exchange', { code, verifier })).json()) as {
          token: string;
        }
      ).token;
    };
    const old = await connect('0'),
      token = await connect('1');
    const lead = receipt.id;
    const getThread = () => post('/request', { action: 'thread', lead }, token);
    expect(
      (await post('/request', { action: 'thread', lead }, old)).status,
    ).toBe(403);
    expect((await getThread()).status).toBe(404);
    const [verification] = await inbox.lease();
    await inbox.confirm(verification.mail.url.split('/').at(-1)!);
    await inbox.message(lead, {
      direction: 'private-note',
      body: 'Seller only',
      revision: (await inbox.lead(lead)).revision,
      idempotencyKey: crypto.randomUUID(),
    });
    const revision = (await inbox.lead(lead)).revision;
    const reply = {
      action: 'reply',
      lead,
      message: {
        body: 'Happy to discuss.',
        direction: 'reply',
        revision,
        idempotencyKey: crypto.randomUUID(),
      },
    };
    expect((await post('/request', reply, token)).status).toBe(403);
    await recordVerifiedRecipient(env, id, 'beta@example.test', Date.now());
    const thread = await (await getThread()).json();
    expect(thread).toMatchObject({
      domain: name,
      original: 'Can we discuss this domain?',
      messages: [],
      canReply: true,
    });
    expect(JSON.stringify(thread)).not.toContain('private@example.test');
    expect((await post('/request', reply, old)).status).toBe(403);
    expect((await post('/request', reply, token)).status).toBe(200);
    expect((await post('/request', reply, token)).status).toBe(200);
    const updated = (await (await getThread()).json()) as {
      revision: string;
      messages: unknown[];
    };
    expect(updated.messages).toMatchObject([
      { body: 'Happy to discuss.', direction: 'reply', delivery: 'queued' },
    ]);
    expect(
      (await post('/request', { action: 'block', lead, revision }, token))
        .status,
    ).toBe(409);
    expect(
      (
        await post(
          '/request',
          { action: 'block', lead, revision: updated.revision },
          token,
        )
      ).status,
    ).toBe(200);
    expect((await getThread()).status).toBe(404);
    expect(await inbox.suppressed('private@example.test')).toBe(true);
    expect(
      await (await post('/request', { action: 'inquiries' }, token)).json(),
    ).toMatchObject({ items: [] });
    const edit = (command: unknown) =>
      post(
        '/request',
        { action: 'manage', key: ':' + name, name, command },
        token,
      );
    const created = await edit({ kind: 'listingCreate' });
    expect(created.status).toBe(200);
    const privateDraft = await created.json<SalesListing>();
    expect(privateDraft.published).toBeNull();
    const webRevision = await sales.save(
      { ...privateDraft.draft, description: 'Saved separately on web' },
      privateDraft.revision,
    );
    const change = {
      kind: 'listingSave',
      id: privateDraft.draft.id,
      revision: privateDraft.revision,
      patch: {
        mode: 'inquiry',
        description: 'Saved on mobile',
        minimumOffer: null,
        destinationId: null,
        allowQuestions: true,
        includeInShop: false,
        price: { amount: '2500', currency: 'USD' },
      },
    };
    expect((await edit(change)).status).toBe(409);
    expect((await sales.get(privateDraft.draft.id)).draft.description).toBe(
      'Saved separately on web',
    );
    const saved = await edit({ ...change, revision: webRevision });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      published: null,
      draft: {
        description: 'Saved on mobile',
        priceSource: { kind: 'override', price: { amount: '2500' } },
      },
    });
  } finally {
    env = previous;
  }
}, 30000);

it('projects current and missing registration evidence with independent public and marketplace states', () => {
  const publicName = 'first-party.net';
  const marketplaceName = 'market.net';
  const publicId = crypto.randomUUID();
  const publicRevision = crypto.randomUUID();
  const inputs = {
    [publicName]: {
      registrar: null,
      addedAt: now,
      updatedAt: null,
      expirationDate: date,
    },
    [marketplaceName]: {
      registrar: null,
      addedAt: now,
      updatedAt: null,
      expirationDate: date,
    },
    [name]: {
      registrar: null,
      addedAt: now,
      updatedAt: null,
      expirationDate: date,
    },
  };
  const snapshot = { portfolio: null, pricing: {}, detail: {} };
  const sale = {
    draft: { id: publicId, domain: publicName },
    published: { revision: publicRevision },
    availability: 'available',
    controlExpiresAt: now + 60_000,
  } as SalesListing;
  const listings = [
    { name: marketplaceName, forSale: true, market: 'sedo' },
  ] as Parameters<typeof projectHoldings>[5];
  const pages = {
    items: [sale],
    incomplete: false,
    routes: { [publicId]: publicRevision },
  };
  const lookup = {
    checkedAt: new Date(now).toISOString(),
    registered: false,
    registrar: null,
    created: null,
    expires: null,
  } as NonNullable<Parameters<typeof projectHoldings>[6]>[string];
  const current = projectHoldings(
    snapshot,
    inputs,
    [],
    [],
    [],
    listings,
    { [name]: lookup },
    pages,
    now,
  );
  expect(current.archive).toMatchObject([
    { name, registered: false, archive: 'deleted', renewing: false },
  ]);
  expect(current.rows).toMatchObject([
    { name: publicName, publicSale: 'live', markets: [] },
    { name: marketplaceName, publicSale: 'none', markets: ['sedo'] },
  ]);
  const absent = projectHoldings(
    snapshot,
    inputs,
    [],
    [],
    [],
    listings,
    {},
    pages,
    now,
  );
  expect(absent.rows.find((row) => row.name === name)).toMatchObject({
    registered: null,
    renewing: true,
  });
  const stale = projectHoldings(
    snapshot,
    inputs,
    [],
    [],
    [],
    listings,
    {
      [name]: {
        ...lookup,
        checkedAt: new Date(now - 90_000_000).toISOString(),
      },
    },
    { ...pages, routes: {} },
    now,
  );
  expect(stale.rows.find((row) => row.name === name)).toMatchObject({
    registered: null,
    renewing: true,
  });
  expect(stale.rows.find((row) => row.name === publicName)?.publicSale).toBe(
    'needs-review',
  );
});

it('preserves exact web holding and task through login and rejects another workspace', async () => {
  const query = new URLSearchParams({
    workspace: id,
    domain: managedName,
    holding: 'secondary:' + managedName,
    task: 'renew',
  });
  const path = '/mobile/v1/open?' + query;
  const anon = await gateway.fetch(new Request(origin + path), env);
  expect(anon.headers.get('location')).toBe(
    '/login?next=' + encodeURIComponent(path),
  );
  const cookie = { Cookie: '__Host-dd_session=' + session };
  const open = await gateway.fetch(
    new Request(origin + path, { headers: cookie }),
    env,
  );
  expect(open.headers.get('location')).toBe(
    '/w/' + id + '/#/?q=managed.net&holding=secondary%3Amanaged.net&task=renew',
  );
  query.set('workspace', crypto.randomUUID());
  expect(
    (
      await gateway.fetch(
        new Request(base + '/open?' + query, { headers: cookie }),
        env,
      )
    ).status,
  ).toBe(403);
});

it('binds native registrar approval to the holding, consumes it once, and requires provider reconciliation', async () => {
  managementFixture = true;
  registration = false;
  const cookie = { Origin: origin, Cookie: '__Host-dd_session=' + session };
  const consent = await gateway.fetch(
    new Request(base + '/authorize', {
      method: 'POST',
      headers: cookie,
      body: new URLSearchParams({
        user: owner,
        challenge,
        state,
        management: '1',
      }),
    }),
    env,
  );
  const code = new URL(consent.headers.get('location')!).searchParams.get(
    'code',
  );
  const { token } = await (
    await post('/exchange', { code, verifier })
  ).json<{ token: string }>();
  const call = (command: unknown, key = 'secondary:' + managedName) =>
    post(
      '/request',
      { action: 'manage', name: managedName, key, command },
      token,
    );
  const portfolio = await post(
    '/request',
    { action: 'portfolio', zone: 'UTC' },
    token,
  );
  expect(await portfolio.json()).toMatchObject({
    managementAccess: true,
    reminders: [],
    rows: expect.arrayContaining([
      expect.objectContaining({ key: 'primary:' + managedName }),
      expect.objectContaining({ key: 'secondary:' + managedName }),
    ]),
    archive: expect.arrayContaining([
      expect.objectContaining({ name, registered: false, renewing: false }),
    ]),
  });
  const change = {
    kind: 'registrar',
    before: false,
    operation: { kind: 'autoRenew', enabled: true },
  };
  const unsupported = {
    kind: 'registrar',
    before: false,
    operation: { kind: 'privacy', enabled: true },
  };
  expect(
    (
      await call(
        { kind: 'prepare', change: unsupported },
        'primary:' + managedName,
      )
    ).status,
  ).toBe(403);
  expect(
    (await call({ kind: 'prepare', change }, 'missing:' + managedName)).status,
  ).toBe(404);
  const fresh = await new Accounts(db, secret).newSession({
    id: owner,
    email: 'beta@example.test',
    workspace_id: id,
    label: 'Beta',
    credentialHash: 'fixture',
  });
  const browser = { Origin: origin, Cookie: '__Host-dd_session=' + fresh };
  const prepare = async () => {
    const response = await call({ kind: 'prepare', change });
    expect(response.status).toBe(200);
    return response.json<{ id: string; path: string }>();
  };
  const stale = await prepare();
  await db
    .prepare('UPDATE mobile_change_approvals SET expires=0 WHERE id=?')
    .bind(stale.id)
    .run();
  expect(
    (await call({ kind: 'execute', change, approval: stale.id })).status,
  ).toBe(428);
  const ticket = await prepare();
  const execute = { kind: 'execute', change, approval: ticket.id };
  expect((await call(execute)).status).toBe(428);
  const confirmation = await gateway.fetch(
    new Request(origin + ticket.path, { headers: browser }),
    env,
  );
  expect(await confirmation.text()).toContain('Auto-renew · ' + managedName);
  expect(
    (
      await gateway.fetch(
        new Request(origin + ticket.path, { method: 'POST', headers: browser }),
        env,
      )
    ).status,
  ).toBe(200);
  expect((await call(execute, 'primary:' + managedName)).status).toBe(428);
  const written = await call(execute);
  expect(await written.json()).toMatchObject({ status: 'unknown' });
  expect(writes).toBe(1);
  expect((await call({ kind: 'prepare', change })).status).toBe(409);
  expect(await (await call({ kind: 'registrarRead' })).json()).toMatchObject({
    settings: expect.arrayContaining([
      expect.objectContaining({
        kind: 'autoRenew',
        value: false,
        pending: true,
      }),
    ]),
  });
  details = { ...details, autoRenew: true };
  expect(await (await call({ kind: 'registrarRead' })).json()).toMatchObject({
    settings: expect.arrayContaining([
      expect.objectContaining({
        kind: 'autoRenew',
        value: true,
        pending: false,
      }),
    ]),
  });
  expect((await call(execute)).status).toBe(428);
  expect(writes).toBe(1);
  await post('/request', { action: 'logout' }, token);
});
