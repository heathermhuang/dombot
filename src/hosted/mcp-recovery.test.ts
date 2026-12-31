import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync, readdirSync } from 'node:fs';
import { Passkeys } from './passkeys';
import { Accounts } from './accounts';
import { opaqueToken, passwordHash, tokenHash } from './crypto';
import gateway from './gateway';
import { verifyGatewayRequest } from '../shared/gateway-proof';
const delegatedScopes: string[][] = [];

const origin = 'https://domains.domains';
const password = 'controlled-original-password';
const nextPassword = 'controlled-recovered-password';
const ids = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
];
const verifier = 'controlled-pkce-verifier-'.repeat(3);
let mf: Miniflare, db: D1Database, env: HostedEnv;
let accounts: Accounts;
let sessions: string[];
let clientId: string;

beforeAll(async () => {
  const NativeRequest = globalThis.Request;
  vi.stubGlobal(
    'Request',
    class extends NativeRequest {
      constructor(
        input: ConstructorParameters<typeof NativeRequest>[0],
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
      d1Databases: { DB: 'mcp-recovery-control' },
    }),
  );
  db = (await mf.getD1Database('DB')) as unknown as D1Database;
  for (const file of [
    '0001_control.sql',
    '0002_password_recovery.sql',
    '0005_passwordless_passkeys.sql',
    '0010_shared_mcp.sql',
    '0050_mcp_refresh_tokens.sql',
    '0011_passkey_names.sql',
    '0021_shared_mcp_permissions.sql',
    '0043_mcp_consent.sql',
    '0044_mcp_generation.sql',
    '0045_mcp_sync.sql',
    '0047_mcp_capacity.sql',
  ])
    await db.exec(
      readFileSync('hosted/migrations/' + file, 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
});
afterAll(async () => {
  await mf?.dispose();
  vi.unstubAllGlobals();
});
beforeEach(async () => {
  await db.exec(
    'DELETE FROM mcp_grants; DELETE FROM mcp_authorizations; DELETE FROM mcp_clients; DELETE FROM password_resets; DELETE FROM sessions; DELETE FROM users; DELETE FROM workspaces; DELETE FROM rate_limits;',
  );
  // The tenant fixture handles settings and successful delegated reads only.
  // OAuth, browser sessions, recovery and all SQL run through real handlers/D1.
  const tenant = {
    async fetch(input: RequestInfo | URL) {
      const request = input as Request;
      const admission = await verifyGatewayRequest(
        'controlled-gateway-key-'.repeat(3),
        ids[0],
        request,
      );
      if (admission?.mcp) delegatedScopes.push(admission.mcp.scopes);
      return Response.json(
        {
          result:
            new URL(request.url).pathname === '/api/getSettings'
              ? { mcpEnabled: true }
              : { tools: [] },
        },
        {
          headers: {
            'X-DomBot-Mcp-Generation': String(admission?.mcpGeneration),
          },
        },
      );
    },
  } as Fetcher;
  env = {
    CONTROL_DB: db,
    SHARED_MCP_MANAGEMENT_ENABLED: 'true',
    MCP_POLICIES: JSON.stringify({
      [ids[0]]: {
        allowedTools: ['folder_create', 'folder_list', 'portfolio_query'],
      },
    }),
    AUTH_PEPPER: 'controlled-mcp-recovery-pepper-'.repeat(3),
    GATEWAY_KEYS: JSON.stringify(
      Object.fromEntries(
        ids.map((id) => [id, 'controlled-gateway-key-'.repeat(3)]),
      ),
    ),
    WORKSPACES: JSON.stringify(
      ids.map((id, i) => ({
        id,
        label: 'Recovery test ' + i,
        binding: 'WORKSPACE_' + i,
      })),
    ),
    CANONICAL_ORIGIN: origin,
    WORKSPACE_0: tenant,
    WORKSPACE_1: tenant,
  } as HostedEnv;
  delegatedScopes.length = 0;
  accounts = new Accounts(db, env.AUTH_PEPPER);
  sessions = [];
  const encoded = await passwordHash(password, env.AUTH_PEPPER);
  for (let i = 0; i < ids.length; i++) {
    await db.batch([
      db
        .prepare('INSERT INTO workspaces(id,label) VALUES(?,?)')
        .bind(ids[i], 'Recovery test ' + i),
      db
        .prepare(
          'INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,?,?)',
        )
        .bind(
          'owner-' + i,
          `owner-${i}@example.test`,
          ids[i],
          encoded,
          Date.now(),
        ),
    ]);
    sessions.push(
      (await accounts.newSession({
        id: 'owner-' + i,
        email: `owner-${i}@example.test`,
        workspace_id: ids[i],
        label: 'Recovery test',
        credentialHash: encoded,
      }))!,
    );
  }
  const registered = await post('/register', {
    client_name: 'Controlled recovery assistant',
    redirect_uris: ['http://127.0.0.1:4567/callback'],
    token_endpoint_auth_method: 'none',
  });
  expect(registered.status).toBe(201);
  clientId = ((await registered.json()) as { client_id: string }).client_id;
});

function post(path: string, body: unknown, session?: string, database = db) {
  return gateway.fetch(
    new Request(origin + path, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(session ? { Cookie: '__Host-dd_session=' + session } : {}),
      },
      body: JSON.stringify(body),
    }),
    { ...env, CONTROL_DB: database },
  );
}
async function beginConsent(
  permissions?: string,
  session?: string,
  source?: string,
) {
  const challenge = Buffer.from(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  ).toString('base64url');
  const response = await gateway.fetch(
    new Request(
      origin +
        '/authorize?' +
        new URLSearchParams({
          client_id: clientId,
          redirect_uri: 'http://127.0.0.1:4567/callback',
          response_type: 'code',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          resource: origin + '/mcp',
          ...(permissions ? { scope: permissions } : {}),
        }),
      {
        headers: {
          ...(session ? { Cookie: '__Host-dd_session=' + session } : {}),
          ...(source ? { 'cf-connecting-ip': source } : {}),
        },
      },
    ),
    env,
  );
  return response;
}
async function consent(i = 0, permissions?: string, refreshes = false) {
  const response = await beginConsent(permissions);
  expect(response.status).toBe(303);
  const page = await gateway.fetch(
    new Request(origin + response.headers.get('location'), {
      headers: { Cookie: '__Host-dd_session=' + sessions[i] },
    }),
    env,
  );
  expect(page.status).toBe(200);
  const html = await page.text();
  if (refreshes)
    expect(html).toContain('renew its read-only access automatically');
  if (permissions?.includes('portfolio:sync'))
    expect(html).toContain('contact your connected providers');
  if (permissions?.includes('domains:write'))
    expect(html).toContain('granting management access');
  return {
    id: html.match(/name="id" value="([a-f0-9]+)"/)![1],
    csrf: html.match(/name="csrf" value="([a-f0-9]+)"/)![1],
    decision: 'approve',
  };
}
async function authorize(i = 0, refreshes = false) {
  const form = await consent(i, undefined, refreshes);
  const approved = await post('/oauth/consent', form, sessions[i]);
  expect(approved.status).toBe(303);
  return new URL(approved.headers.get('location')!).searchParams.get('code')!;
}
function exchange(code: string, database = db) {
  return post(
    '/token',
    {
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      code_verifier: verifier,
      redirect_uri: 'http://127.0.0.1:4567/callback',
      resource: origin + '/mcp',
    },
    undefined,
    database,
  );
}
async function grant(i = 0) {
  const response = await exchange(await authorize(i));
  expect(response.status).toBe(200);
  return ((await response.json()) as { access_token: string }).access_token;
}
function mcpAdmission(token: string) {
  return gateway.fetch(
    new Request(origin + '/mcp', {
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/json, text/event-stream',
      },
    }),
    env,
  );
}
async function connectRefreshableClient() {
  const registration = await post('/register', {
    client_name: 'Read-only refresh assistant',
    redirect_uris: ['http://127.0.0.1:4567/callback'],
    grant_types: ['authorization_code', 'refresh_token'],
  });
  expect(registration.status).toBe(201);
  clientId = ((await registration.json()) as { client_id: string }).client_id;
  const response = await exchange(await authorize(0, true));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  const tokens = (await response.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    scope: string;
  };
  expect(tokens).toMatchObject({ expires_in: 3600, scope: 'portfolio:read' });
  expect(tokens.refresh_token).toMatch(/^[a-f0-9]{64}$/);
  return tokens;
}

function refresh(
  refreshToken: string,
  parameters: Record<string, string> = {},
) {
  return post('/token', {
    grant_type: 'refresh_token',
    client_id: clientId,
    refresh_token: refreshToken,
    ...parameters,
  });
}

it('refreshes a read-only connection after access expiry and rejects token reuse', async () => {
  const original = await connectRefreshableClient();
  expect((await mcpAdmission(original.access_token)).status).toBe(200);
  expect((await mcpAdmission(original.refresh_token)).status).toBe(401);
  expect(
    (await refresh(original.refresh_token, { scope: 'portfolio:sync' })).status,
  ).toBe(400);
  expect(
    (await refresh(original.refresh_token, { resource: origin })).status,
  ).toBe(400);

  const other = await post('/register', {
    client_name: 'Other assistant',
    redirect_uris: ['http://127.0.0.1:4567/callback'],
    grant_types: ['authorization_code', 'refresh_token'],
  });
  const otherId = ((await other.json()) as { client_id: string }).client_id;
  expect(
    (await refresh(original.refresh_token, { client_id: otherId })).status,
  ).toBe(400);

  await db.prepare('UPDATE mcp_grants SET expires_at=1').run();
  expect((await mcpAdmission(original.access_token)).status).toBe(401);
  await post('/register', {
    client_name: 'Trigger expiry cleanup',
    redirect_uris: ['http://127.0.0.1:4567/callback'],
  });

  const response = await refresh(original.refresh_token, {
    resource: origin + '/mcp',
  });
  expect(response.status).toBe(200);
  const renewed = (await response.json()) as typeof original;
  expect(renewed.scope).toBe('portfolio:read');
  expect(renewed.refresh_token).not.toBe(original.refresh_token);
  expect((await mcpAdmission(renewed.access_token)).status).toBe(200);
  expect(delegatedScopes.at(-1)).toEqual(['portfolio:read']);
  expect((await refresh(original.refresh_token)).status).toBe(400);
  expect((await mcpAdmission(renewed.access_token)).status).toBe(401);
  expect((await refresh(renewed.refresh_token)).status).toBe(400);
});

it('honors revocation, account disablement, and refresh inactivity expiry', async () => {
  const original = await connectRefreshableClient();
  await db
    .prepare('UPDATE workspaces SET enabled=0 WHERE id=?')
    .bind(ids[0])
    .run();
  expect((await refresh(original.refresh_token)).status).toBe(400);
  await db
    .prepare('UPDATE workspaces SET enabled=1 WHERE id=?')
    .bind(ids[0])
    .run();
  expect(
    (
      await post('/revoke', {
        client_id: clientId,
        token: original.refresh_token,
      })
    ).status,
  ).toBe(200);
  expect((await mcpAdmission(original.access_token)).status).toBe(401);
  expect((await refresh(original.refresh_token)).status).toBe(400);

  const another = await connectRefreshableClient();
  await db.prepare('UPDATE mcp_refresh_tokens SET expires_at=1').run();
  expect((await refresh(another.refresh_token)).status).toBe(400);
});

it('consumes a refresh token atomically across racing requests', async () => {
  const original = await connectRefreshableClient();
  const responses = await Promise.all([
    refresh(original.refresh_token),
    refresh(original.refresh_token),
  ]);
  expect(responses.map((response) => response.status).sort()).toEqual([
    200, 400,
  ]);
  const winner = (await responses
    .find((response) => response.ok)!
    .json()) as typeof original;
  expect((await mcpAdmission(winner.access_token)).status).toBe(401);
  expect((await refresh(winner.refresh_token)).status).toBe(400);
});

async function recoveryCode() {
  const code = opaqueToken();
  await db
    .prepare(
      "INSERT INTO password_resets(token_hash,user_id,expires_at,operator_case) VALUES(?,'owner-0',?,'controlled-recovery')",
    )
    .bind(await tokenHash(code), Date.now() + 900_000)
    .run();
  return code;
}
// Hold a real transaction immediately before submission; never split its SQL.
function pausedBatch() {
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const database = new Proxy(db, {
    get(target, key) {
      if (key === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          entered();
          await gate;
          return target.batch(statements);
        };
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { database, started, release };
}

describe('password recovery revokes shared SaaS MCP authority atomically', () => {
  it('revokes issued grants, pending codes and consent while preserving another account', async () => {
    const token = await grant();
    const other = await grant(1);
    const code = await authorize();
    const otherCode = await authorize(1);
    const pending = await consent();
    expect((await mcpAdmission(token)).status).toBe(200);
    const recovery = await recoveryCode();
    const result = await gateway.fetch(
      new Request(origin + '/recover', {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          code: recovery,
          password: nextPassword,
          confirm: nextPassword,
        }),
      }),
      env,
    );
    expect(result.status).toBe(200);
    expect(await accounts.session(sessions[0])).toBeNull();
    expect((await mcpAdmission(token)).status).toBe(401);
    expect((await exchange(code)).status).toBe(400);
    expect(
      await db
        .prepare("SELECT id FROM mcp_authorizations WHERE user_id='owner-0'")
        .first(),
    ).toBeNull();
    expect((await post('/oauth/consent', pending, sessions[0])).status).toBe(
      401,
    );
    expect((await mcpAdmission(other)).status).toBe(200);
    expect((await exchange(otherCode)).status).toBe(200);
    expect(await accounts.session(sessions[1])).not.toBeNull();
    const revoked = await db
      .prepare('SELECT revoked_at FROM mcp_grants WHERE token_hash=?')
      .bind(await tokenHash(token))
      .first<{ revoked_at: number }>();
    expect(revoked!.revoked_at).toBeGreaterThan(0);
    expect(await generation()).toBe(2);
  });

  it('rejects an exchange validated before recovery but committed afterward', async () => {
    const code = await authorize();
    const recovery = await recoveryCode();
    const paused = pausedBatch();
    const response = exchange(code, paused.database);
    await paused.started;
    try {
      expect(await accounts.recoverPassword(recovery, nextPassword)).toBe(true);
    } finally {
      paused.release();
    }
    const result = await response;
    expect(result.status).toBe(400);
    expect(await result.json()).toMatchObject({ error: 'invalid_grant' });
    expect(
      await db
        .prepare(
          "SELECT id FROM mcp_grants WHERE user_id='owner-0' AND revoked_at IS NULL",
        )
        .first(),
    ).toBeNull();
  });

  it('revokes a grant minted while recovery waits to commit', async () => {
    const code = await authorize();
    const recovery = await recoveryCode();
    const paused = pausedBatch();
    const recovering = new Accounts(
      paused.database,
      env.AUTH_PEPPER,
    ).recoverPassword(recovery, nextPassword);
    await paused.started;
    let token!: string;
    try {
      const result = await exchange(code);
      expect(result.status).toBe(200);
      token = ((await result.json()) as { access_token: string }).access_token;
      expect((await mcpAdmission(token)).status).toBe(200);
    } finally {
      paused.release();
    }
    expect(await recovering).toBe(true);
    expect((await mcpAdmission(token)).status).toBe(401);
  });

  it.each(['invalid', 'expired', 'disabled'] as const)(
    'does not revoke authority for an %s recovery',
    async (kind) => {
      const token = await grant();
      const code = await authorize();
      const recovery = await recoveryCode();
      if (kind === 'expired')
        await db.prepare('UPDATE password_resets SET expires_at=1').run();
      if (kind === 'disabled')
        await db
          .prepare('UPDATE workspaces SET enabled=0 WHERE id=?')
          .bind(ids[0])
          .run();
      expect(
        await accounts.recoverPassword(
          kind === 'invalid' ? 'f'.repeat(64) : recovery,
          nextPassword,
        ),
      ).toBe(false);
      if (kind === 'disabled')
        await db
          .prepare('UPDATE workspaces SET enabled=1 WHERE id=?')
          .bind(ids[0])
          .run();
      expect((await mcpAdmission(token)).status).toBe(200);
      expect((await exchange(code)).status).toBe(200);
      expect(await accounts.session(sessions[0])).not.toBeNull();
    },
  );

  it('does not let replayed recovery revoke a newly authorized connection', async () => {
    const recovery = await recoveryCode();
    expect(await accounts.recoverPassword(recovery, nextPassword)).toBe(true);
    const user = (await accounts.login('owner-0@example.test', nextPassword))!;
    sessions[0] = (await accounts.newSession(user))!;
    const token = await grant();
    const code = await authorize();
    expect(
      await accounts.recoverPassword(recovery, 'unwanted-replayed-password'),
    ).toBe(false);
    expect((await mcpAdmission(token)).status).toBe(200);
    expect((await exchange(code)).status).toBe(200);
  });

  it('does not let an in-flight losing recovery revoke new authority', async () => {
    const recovery = await recoveryCode();
    const paused = pausedBatch();
    const losing = new Accounts(
      paused.database,
      env.AUTH_PEPPER,
    ).recoverPassword(recovery, 'losing-concurrent-password');
    await paused.started;
    let token!: string, code!: string;
    try {
      expect(await accounts.recoverPassword(recovery, nextPassword)).toBe(true);
      sessions[0] = (await accounts.newSession(
        (await accounts.login('owner-0@example.test', nextPassword))!,
      ))!;
      token = await grant();
      code = await authorize();
    } finally {
      paused.release();
    }
    expect(await losing).toBe(false);
    expect((await mcpAdmission(token)).status).toBe(200);
    expect((await exchange(code)).status).toBe(200);
  });

  it('rolls back password, proof consumption and revocation on a transaction failure', async () => {
    const token = await grant();
    const code = await authorize();
    const recovery = await recoveryCode();
    const failing = new Proxy(db, {
      get(target, key) {
        if (key === 'batch')
          return (statements: D1PreparedStatement[]) =>
            target.batch([
              ...statements,
              target
                .prepare('INSERT INTO workspaces(id,label) VALUES(?,?)')
                .bind(ids[0], 'Duplicate must fail'),
            ]);
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    await expect(
      new Accounts(failing, env.AUTH_PEPPER).recoverPassword(
        recovery,
        nextPassword,
      ),
    ).rejects.toThrow();
    expect(
      await accounts.login('owner-0@example.test', password),
    ).not.toBeNull();
    expect(await accounts.session(sessions[0])).not.toBeNull();
    expect((await mcpAdmission(token)).status).toBe(200);
    expect((await exchange(code)).status).toBe(200);
    expect(await accounts.recoverPassword(recovery, nextPassword)).toBe(true);
    expect((await mcpAdmission(token)).status).toBe(401);
  });

  it('revokes shared and local MCP authority on ordinary password change', async () => {
    const token = await grant();
    const code = await authorize();
    const user = (await accounts.session(sessions[0]))!;
    expect(await accounts.changePassword(user, password, nextPassword)).toBe(
      true,
    );
    expect(await accounts.session(sessions[0])).toBeNull();
    expect((await mcpAdmission(token)).status).toBe(401);
    expect((await exchange(code)).status).toBe(400);
    expect(await generation()).toBe(2);
    expect(await generation(1)).toBe(1);
  });

  it('preserves pairings on ordinary logout but disconnects all agents on logout everywhere', async () => {
    const token = await grant();
    const code = await authorize();
    const loggedIn = (await accounts.login('owner-0@example.test', password))!;
    const second = (await accounts.newSession(loggedIn))!;
    await accounts.logout(sessions[0]);
    expect((await mcpAdmission(token)).status).toBe(200);
    expect(await accounts.session(second)).not.toBeNull();
    await accounts.logoutAll(loggedIn);
    expect(await accounts.session(second)).toBeNull();
    expect((await mcpAdmission(token)).status).toBe(401);
    expect((await exchange(code)).status).toBe(400);
    expect(await generation()).toBe(2);
  });

  it('only a successful passkey removal disconnects agents, keeping the current browser', async () => {
    const token = await grant();
    const code = await authorize();
    const keys = new Passkeys(env);
    await db.exec(
      "INSERT INTO passkeys(id,user_id,public_key,counter,transports,created_at,revision) VALUES('key','owner-0','test',0,'[]',1,'1'); UPDATE sessions SET auth_method='passkey' WHERE user_id='owner-0'",
    );
    const user = (await accounts.session(sessions[0]))!;
    expect(await keys.remove(user, 'missing', sessions[0])).toBe(false);
    expect((await mcpAdmission(token)).status).toBe(200);
    expect(await keys.remove(user, 'key', sessions[0])).toBe(true);
    expect(await accounts.session(sessions[0])).not.toBeNull();
    expect((await mcpAdmission(token)).status).toBe(401);
    expect((await exchange(code)).status).toBe(400);
    expect(await generation()).toBe(2);
  });
});

it('retires local and shared grants before forwarding a credential replacement and requires new consent', async () => {
  const token = await grant();
  const code = await authorize();
  const other = await grant(1);
  const endpoint = '/w/' + ids[0] + '/api/saveRegistrarCredentials';
  expect((await post(endpoint, { args: [] }, sessions[1])).status).toBe(403);
  expect((await mcpAdmission(token)).status).toBe(200);
  let during = 0;
  const tenant = env.WORKSPACE_0 as Fetcher;
  const service = vi.spyOn(tenant, 'fetch').mockImplementationOnce(async () => {
    during = (await generation()) ?? 0;
    return Response.json(
      { result: null },
      { headers: { 'X-DomBot-Mcp-Generation': String(during) } },
    );
  });
  const response = await post(endpoint, { args: ['gandi', {}] }, sessions[0]);
  service.mockRestore();
  expect(response.status).toBe(200);
  expect(during).toBe(2);
  expect(await generation()).toBe(3);
  expect((await mcpAdmission(token)).status).toBe(401);
  expect((await exchange(code)).status).toBe(400);
  expect((await mcpAdmission(other)).status).toBe(200);
  expect((await mcpAdmission(await grant())).status).toBe(200);
});

it('keeps MCP unavailable after an ambiguous credential write until another replacement is acknowledged', async () => {
  const token = await grant();
  const endpoint = '/w/' + ids[0] + '/api/saveRegistrarCredentials';
  const tenant = env.WORKSPACE_0 as Fetcher;
  const service = vi
    .spyOn(tenant, 'fetch')
    .mockRejectedValueOnce(new Error('synthetic transport failure'));
  expect(
    (await post(endpoint, { args: [] }, sessions[0])).status,
  ).toBeGreaterThanOrEqual(500);
  service.mockRestore();
  expect((await mcpAdmission(token)).status).toBe(401);
  expect((await post('/w/' + ids[0] + '/register', {})).status).toBe(403);
  expect((await post(endpoint, { args: [] }, sessions[0])).status).toBe(200);
  expect((await post('/w/' + ids[0] + '/register', {})).status).toBe(200);
  expect((await mcpAdmission(token)).status).toBe(401);
});

async function generation(i = 0) {
  return db
    .prepare('SELECT mcp_generation FROM workspaces WHERE id=?')
    .bind(ids[i])
    .first<number>('mcp_generation');
}

it('persists explicit management consent and never upgrades a read-only grant from request parameters', async () => {
  const ro = await grant(0);
  expect((await mcpAdmission(ro)).status).toBe(200);
  expect(delegatedScopes.at(-1)).toEqual(['portfolio:read']);
  const form = await consent(0, 'domains:write portfolio:read');
  const approved = await post('/oauth/consent', form, sessions[0]);
  expect(approved.status).toBe(303);
  const code = new URL(approved.headers.get('location')!).searchParams.get(
    'code',
  )!;
  const response = await exchange(code);
  expect(response.status).toBe(200);
  const rw = (await response.json()) as { scope: string; access_token: string };
  expect(rw.scope).toBe('portfolio:read domains:write');
  expect((await mcpAdmission(rw.access_token)).status).toBe(200);
  expect(delegatedScopes.at(-1)).toEqual(['portfolio:read', 'domains:write']);
  const forged = await gateway.fetch(
    new Request(origin + '/mcp?scope=domains:write', {
      headers: {
        Authorization: 'Bearer ' + ro,
        Accept: 'application/json, text/event-stream',
      },
    }),
    env,
  );
  expect(forged.status).toBe(200);
  expect(delegatedScopes.at(-1)).toEqual(['portfolio:read']);
  const stored = await db
    .prepare('SELECT scope FROM mcp_grants ORDER BY created_at')
    .all<{ scope: string }>();
  expect(stored.results.map((r) => r.scope)).toContain('portfolio:read');
  expect(stored.results.map((r) => r.scope)).toContain(
    'portfolio:read domains:write',
  );
});

it('keeps existing read grants usable while the management rollout gate is off', async () => {
  const read = await grant(0);
  env.SHARED_MCP_MANAGEMENT_ENABLED = 'false';
  const discovery = await gateway.fetch(
    new Request(origin + '/.well-known/oauth-authorization-server'),
    env,
  );
  expect(
    ((await discovery.json()) as { scopes_supported: string[] })
      .scopes_supported,
  ).toEqual(['portfolio:read']);
  expect((await mcpAdmission(read)).status).toBe(200);
  const challenge = Buffer.from(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
  ).toString('base64url');
  const request = new Request(
    origin +
      '/authorize?' +
      new URLSearchParams({
        client_id: clientId,
        redirect_uri: 'http://127.0.0.1:4567/callback',
        response_type: 'code',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        resource: origin + '/mcp',
        scope: 'portfolio:read domains:write',
      }),
  );
  expect((await gateway.fetch(request, env)).status).toBe(400);
});

it('never grants ongoing paid authority', async () => {
  const response = await beginConsent(
    'portfolio:read domains:write domains:spend',
  );
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: 'invalid_scope' });
});

it('refuses elevated consent without explicit workspace policy', async () => {
  delete env.MCP_POLICIES;
  const response = await beginConsent('domains:write');
  const page = await gateway.fetch(
    new Request(origin + response.headers.get('location'), {
      headers: { Cookie: '__Host-dd_session=' + sessions[0] },
    }),
    env,
  );
  expect(page.status).toBe(403);
});

it('supports upstream bulk-sized RPC bodies while keeping OAuth registration bounded', async () => {
  const token = await grant(0);
  const rpc = await gateway.fetch(
    new Request(origin + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: { _meta: { note: 'x'.repeat(20000) } },
      }),
    }),
    env,
  );
  expect(rpc.status).toBe(200);
  const oversized = await gateway.fetch(
    new Request(origin + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: 'x'.repeat(8 * 1024 * 1024 + 1),
    }),
    env,
  );
  expect(oversized.status).toBe(413);
  const registration = await post('/register', {
    client_name: 'Bounded test',
    redirect_uris: ['http://127.0.0.1:4567/callback'],
    extra: 'x'.repeat(20000),
  });
  expect(registration.status).toBe(413);
});

it.each([
  'domains:write',
  'domains:spend',
  'portfolio:read domains:write',
  'portfolio:read domains:spend',
  'domains:write domains:spend',
  'portfolio:read domains:write domains:spend',
  'portfolio:sync',
])(
  'rejects a legacy elevated %s token even after management is explicitly enabled',
  async (legacyScope) => {
    const read = await grant(0);
    const token = opaqueToken();
    await db
      .prepare(
        "INSERT INTO mcp_grants(id,token_hash,client_id,user_id,workspace_id,resource,created_at,expires_at,scope) VALUES('legacy',?,?,'owner-0',?,?,?,?,?)",
      )
      .bind(
        await tokenHash(token),
        clientId,
        ids[0],
        origin + '/mcp',
        Date.now(),
        Date.now() + 3600000,
        legacyScope,
      )
      .run();
    expect((await mcpAdmission(read)).status).toBe(200);
    expect((await mcpAdmission(token)).status).toBe(401);
  },
);

it.each([
  ['portfolio:read', 30],
  ['domains:write', 7],
] as const)('limits shared %s grants to %i days', async (permission, days) => {
  const form = await consent(0, permission);
  const approved = await post('/oauth/consent', form, sessions[0]);
  const code = new URL(approved.headers.get('location')!).searchParams.get(
    'code',
  )!;
  const result = await exchange(code);
  expect(await result.json()).toMatchObject({ expires_in: days * 86400 });
  expect(
    (
      await db
        .prepare('SELECT expires_at-created_at AS ttl FROM mcp_grants')
        .first()
    )?.ttl,
  ).toBe(days * 86400000);
});

it('requires separate consent for provider refresh and delegates only granted scopes', async () => {
  env.MCP_POLICIES = JSON.stringify({
    [ids[0]]: {
      allowedTools: ['portfolio_query', 'portfolio_sync', 'folder_create'],
    },
  });
  const read = await grant();
  const call = (token: string) =>
    gateway.fetch(
      new Request(origin + '/mcp', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'portfolio_sync', arguments: {} },
        }),
      }),
      env,
    );
  expect((await call(read)).status).toBe(403);
  const form = await consent(0, 'portfolio:sync portfolio:read');
  const approved = await post('/oauth/consent', form, sessions[0]);
  const code = new URL(approved.headers.get('location')!).searchParams.get(
    'code',
  )!;
  const response = await exchange(code);
  const result = (await response.json()) as {
    scope: string;
    access_token: string;
  };
  expect(result.scope).toBe('portfolio:read portfolio:sync');
  expect((await call(result.access_token)).status).toBe(200);
  expect(delegatedScopes.at(-1)).toEqual(['portfolio:read', 'portfolio:sync']);
  expect((await call(read)).status).toBe(403);
});

describe('shared OAuth capacity across sources', () => {
  async function registration(path: string, source: string) {
    return gateway.fetch(
      new Request(origin + path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': source,
        },
        body: JSON.stringify(
          path === '/register'
            ? { redirect_uris: ['https://fixture.example/callback'] }
            : {
                type: 'service_auth',
                login_hint: 'controlled-user@example.test',
              },
        ),
      }),
      env,
    );
  }
  async function seedClients(count: number, age = 0) {
    await db
      .prepare(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<?) INSERT INTO mcp_clients(id,metadata,created_at) SELECT 'client-'||i,'{}',? FROM n",
      )
      .bind(count, Date.now() - age)
      .run();
  }
  it('atomically shares the last registration slot across agent and ordinary clients', async () => {
    await seedClients(998);
    const replies = await Promise.all([
      registration('/agent/identity', '192.0.2.1'),
      registration('/register', '192.0.2.2'),
    ]);
    expect(replies.filter((r) => r.ok)).toHaveLength(1);
    expect(replies.filter((r) => r.status === 429)).toHaveLength(1);
    expect((await registration('/agent/identity', '192.0.2.3')).status).toBe(
      429,
    );
    expect(
      (await db.prepare('SELECT count(*) AS n FROM mcp_clients').first())?.n,
    ).toBe(1000);
  });
  it('does not let an agent exceed total client capacity or leak an orphan', async () => {
    await seedClients(9999, 1200000);
    expect((await registration('/agent/identity', '192.0.2.4')).status).toBe(
      429,
    );
    expect(
      (await db.prepare('SELECT count(*) AS n FROM mcp_authorizations').first())
        ?.n,
    ).toBe(0);
  });
  it('reserves authorization capacity for the returning owner even when public IDs are known', async () => {
    const token = await grant();
    await db
      .prepare(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<3999) INSERT INTO mcp_authorizations(id,client_id,redirect_uri,resource,challenge,expires_at) SELECT 'a-'||i,?,'https://test.example','https://test.example/mcp','test',? FROM n",
      )
      .bind(clientId, Date.now() + 120000)
      .run();
    expect((await beginConsent(undefined, undefined, '192.0.2.5')).status).toBe(
      429,
    );
    expect(
      (await beginConsent(undefined, sessions[1], '192.0.2.6')).status,
    ).toBe(429);
    expect((await registration('/agent/identity', '192.0.2.7')).status).toBe(
      429,
    );
    expect(
      (await beginConsent(undefined, sessions[0], '192.0.2.8')).status,
    ).toBe(303);
    expect((await mcpAdmission(token)).status).toBe(200);
  });
  it('caps outstanding anonymous requests for one client independent of IP', async () => {
    for (let i = 1; i <= 20; i++)
      expect(
        (await beginConsent(undefined, undefined, '192.0.2.' + i)).status,
      ).toBe(303);
    expect(
      (await beginConsent(undefined, undefined, '192.0.2.21')).status,
    ).toBe(429);
  });
});

it('rejects elevated consent forms and codes created before the new policy', async () => {
  const form = await consent(0, 'domains:write');
  await db
    .prepare('UPDATE mcp_authorizations SET consent_version=0 WHERE id=?')
    .bind(form.id)
    .run();
  expect((await post('/oauth/consent', form, sessions[0])).status).toBe(403);
  const current = await consent(0, 'domains:write');
  const approved = await post('/oauth/consent', current, sessions[0]);
  const code = new URL(approved.headers.get('location')!).searchParams.get(
    'code',
  )!;
  await db
    .prepare('UPDATE mcp_authorizations SET consent_version=0 WHERE id=?')
    .bind(current.id)
    .run();
  expect((await exchange(code)).status).toBe(400);
  expect(
    (await db.prepare('SELECT count(*) AS n FROM mcp_grants').first())?.n,
  ).toBe(0);
});
it('refuses to mint a write grant after the workspace policy is withdrawn', async () => {
  const current = await consent(0, 'domains:write');
  const approved = await post('/oauth/consent', current, sessions[0]);
  const code = new URL(approved.headers.get('location')!).searchParams.get(
    'code',
  )!;
  delete env.MCP_POLICIES;
  expect((await exchange(code)).status).toBe(400);
  expect(
    (await db.prepare('SELECT count(*) AS n FROM mcp_grants').first())?.n,
  ).toBe(0);
});

it('blocks legacy shared write grants and code exchange even in a rollback reader', async () => {
  const reader = await grant(0);
  for (const scope of ['domains:write', 'domains:spend']) {
    await db
      .prepare(
        "INSERT INTO mcp_grants(id,token_hash,client_id,user_id,workspace_id,resource,created_at,expires_at,scope) VALUES(?,?,?,'owner-0',?,?,?,?,?)",
      )
      .bind(
        scope,
        await tokenHash(opaqueToken()),
        clientId,
        ids[0],
        origin + '/mcp',
        Date.now(),
        Date.now() + 3600000,
        scope,
      )
      .run();
  }
  await db
    .prepare(
      "INSERT INTO mcp_authorizations(id,client_id,redirect_uri,resource,challenge,expires_at,scope) VALUES('prior',?,'https://fixture.invalid/',?,'fixture',?,'domains:write')",
    )
    .bind(clientId, origin + '/mcp', Date.now() + 3600000)
    .run();
  for (const file of readdirSync('hosted/migrations').filter((x) =>
    x.startsWith('0048_'),
  )) {
    const migration = readFileSync('hosted/migrations/' + file, 'utf8')
      .replace(/^--.*$/gm, '')
      .replace(/\n/g, ' ');
    await db.exec(migration);
    await db.exec(migration);
  }
  expect(
    await db
      .prepare(
        "SELECT count(*) n FROM mcp_grants WHERE revoked_at IS NULL AND scope <> 'portfolio:read'",
      )
      .first('n'),
  ).toBe(0);
  expect(
    await db
      .prepare("SELECT count(*) n FROM mcp_authorizations WHERE id='prior'")
      .first('n'),
  ).toBe(0);
  expect((await mcpAdmission(reader)).status).toBe(200);
});
