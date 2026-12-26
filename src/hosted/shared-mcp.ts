import { askConsent, askDisabled, mobileAskState } from './mobile-ask-views';
import { verifyPkce } from '../shared/pkce';
import { readSessionCookie } from './account-session';
import { PRODUCT_NAME } from '../shared/product-brand';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Accounts, type SessionUser } from './accounts';
import { opaqueToken, tokenHash } from './crypto';
import { Passkeys } from './passkeys';
import { escapeHtml as e } from '../shared/html-escape';
import { page, workspacePage } from './views';
import { workspaceFor, workspaceKey, workspaceService } from './workspaces';
import {
  hasCurrentConsent,
  MCP_CONSENT_VERSION,
  mcpGrantLifetimeSeconds,
  MANAGED_SCOPES as supportedScopes,
  toolScope,
} from '../shared/mcp-tool-scopes';
import { mcpPolicyDenial, workspaceMcpTools } from './mcp-policy';
import {
  MCP_DELEGATION_TOKEN,
  PROOF_HEADER,
  signGatewayRequest,
} from '../shared/gateway-proof';

import {
  agentAuthInstructions,
  agentAuthMetadata,
  authMdPath,
  claimGrant,
  identityClaimPath,
  identityPath,
  portfolioReadScope as scope,
} from './agent-auth-discovery';

const claimRedirect = 'urn:domains-domains:agent-claim';
const claimLifetime = 600_000;
const claimTokenLifetime = 3600_000;
const refreshAccessLifetime = 3600_000;
const refreshIdleLifetime = 30 * 86400_000;
const claimInterval = 5;
const loginHint = z.string().trim().email().max(254);
const hintHash = (env: HostedEnv, email: string) =>
  createHmac('sha256', env.AUTH_PEPPER)
    .update('agent-claim-email:' + email.toLowerCase())
    .digest('hex');
const claimCode = (env: HostedEnv, id: string) =>
  String(
    createHmac('sha256', env.AUTH_PEPPER)
      .update('agent-claim-code:' + id)
      .digest()
      .readUInt32BE() % 1_000_000,
  ).padStart(6, '0');
const claimTokenPattern = /^clm_([a-f0-9]{64})\.([a-f0-9]{64})$/;

function permitsSharedScopes(env: HostedEnv, workspace: string, raw: string) {
  const tools = workspaceMcpTools(workspace, env.MCP_POLICIES);
  return (
    requestedScopes(raw)?.every(
      (permission) =>
        permission === scope ||
        (env.SHARED_MCP_MANAGEMENT_ENABLED === 'true' &&
          tools.some((name) => toolScope(name) === permission)),
    ) ?? false
  );
}
function requestedScopes(value?: string): string[] | null {
  const requested = (value ?? scope).trim().split(/\s+/);
  if (
    !requested.length ||
    requested.some(
      (s) => !supportedScopes.includes(s as (typeof supportedScopes)[number]),
    ) ||
    new Set(requested).size !== requested.length
  )
    return null;
  return supportedScopes.filter((s) => requested.includes(s));
}

const registration = z.object({
  client_name: z.string().trim().min(1).max(160).default('MCP client'),
  redirect_uris: z
    .array(
      z
        .string()
        .url()
        .max(2048)
        .refine((value) => {
          const url = new URL(value);
          return (
            !url.hash &&
            !url.username &&
            !url.password &&
            (url.protocol === 'https:' ||
              (url.protocol === 'http:' &&
                ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
          );
        }),
    )
    .min(1)
    .max(10),
  token_endpoint_auth_method: z
    .enum(['none', 'client_secret_post'])
    .default('none'),
  grant_types: z
    .array(z.enum(['authorization_code', 'refresh_token']))
    .default(['authorization_code'])
    .refine((types) => types.includes('authorization_code'))
    .transform((types) => [...new Set(types)]),
  response_types: z.array(z.literal('code')).default(['code']),
});
type Metadata = z.infer<typeof registration>;
type Client = { id: string; metadata: string; secret_hash: string | null };
type Authorization = {
  consent_version: number;
  scope: string;
  id: string;
  client_id: string;
  redirect_uri: string;
  resource: string;
  state: string | null;
  challenge: string;
  expires_at: number;
  user_id: string | null;
  session_hash: string | null;
  csrf_hash: string | null;
  code_hash: string | null;
  code_expires_at: number | null;
  consumed_at: number | null;
  consumption_id: string | null;
};
type Grant = {
  mcp_generation: number;
  consent_version: number;
  scope: string;
  id: string;
  client_id: string;
  workspace_id: string;
  expires_at: number;
};
export const sharedMcpNext = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^\/oauth\/consent\?id=[a-f0-9]{64}$/.test(value);
const origin = (c: Context) => new URL(c.req.url).origin;
const resource = (c: Context) => origin(c) + '/mcp';
const rootResourceEnabled = (c: Context) =>
  origin(c) === c.env.CANONICAL_ORIGIN;
const supportsResource = (c: Context, value: string) =>
  value === resource(c) || (rootResourceEnabled(c) && value === origin(c));
const rootMcpRequest = (c: Context) => c.req.path === '/';
const fail = (
  c: Context,
  error: string,
  description: string,
  status: 400 | 401 | 403 | 404 | 429 = 400,
) => c.json({ error, error_description: description }, status);
function consentError(
  c: Context,
  error: string,
  message: string,
  status: 400 | 401 | 403 = 400,
) {
  if (!c.req.header('Accept')?.includes('text/html'))
    return fail(c, error, message, status);
  return c.html(
    page(
      'Assistant connection',
      `<section class="account"><h1>Review your assistant connection.</h1><p role="alert">${e(message)}</p><p>Return to your assistant to start a new connection request.</p><p><a href="/account/mcp">Open private AI settings</a></p></section>`,
      undefined,
      { href: '/account', label: 'Account security' },
    ),
    status,
  );
}
const csrfOrigin = (c: Context) => c.req.header('origin') === origin(c);
async function form(c: Context): Promise<Record<string, string>> {
  const input: unknown = (c.req.header('content-type') ?? '').includes(
    'application/json',
  )
    ? await c.req.json().catch(() => null)
    : await c.req.parseBody().catch(() => null);
  const parsed = z.record(z.string(), z.string().max(4096)).safeParse(input);
  return parsed.success ? parsed.data : {};
}
function redirectMatches(requested: string, registered: string) {
  if (requested === registered) return true;
  const req = new URL(requested),
    reg = new URL(registered);
  return (
    req.protocol === 'http:' &&
    reg.protocol === 'http:' &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(req.hostname) &&
    req.hostname === reg.hostname &&
    req.pathname === reg.pathname &&
    req.search === reg.search &&
    !req.hash &&
    !req.username &&
    !req.password
  );
}
async function pkce(verifier: string, challenge: string) {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  return verifyPkce(verifier, challenge);
}
async function clientFor(env: HostedEnv, id: string) {
  return env.CONTROL_DB.prepare(
    'SELECT id,metadata,secret_hash FROM mcp_clients WHERE id=?',
  )
    .bind(id)
    .first<Client>();
}
async function authenticate(env: HostedEnv, body: Record<string, string>) {
  const client = await clientFor(env, body.client_id ?? '');
  if (
    !client ||
    (client.secret_hash &&
      (!body.client_secret ||
        !timingSafeEqual(
          Buffer.from(await tokenHash(body.client_secret)),
          Buffer.from(client.secret_hash),
        )))
  )
    return null;
  return client;
}
// These predicates run in the INSERT, so sources racing for the final slot
// share a single budget. Agent claims also allocate a client and a pending row.
const clientCapacity = `(SELECT count(*) FROM mcp_clients)<10000
  AND (SELECT count(*) FROM mcp_clients WHERE created_at>?)<1000`;
const anonymousCapacity = `(SELECT count(*) FROM mcp_authorizations WHERE expires_at>?)<4000`;
const activeRefresh = `EXISTS(
  SELECT 1 FROM mcp_refresh_tokens r
  WHERE r.grant_id=g.id AND r.consumed_by IS NULL AND r.expires_at>?
)`;

function pruneMcpRows(db: D1Database, now: number) {
  return [
    db.prepare('DELETE FROM mcp_authorizations WHERE expires_at<?').bind(now),
    db.prepare('DELETE FROM mcp_refresh_tokens WHERE expires_at<=?').bind(now),
    db
      .prepare(
        `DELETE FROM mcp_grants AS g WHERE expires_at<? AND
        (revoked_at IS NOT NULL OR NOT ${activeRefresh})`,
      )
      .bind(now, now),
    db
      .prepare(
        'DELETE FROM mcp_clients WHERE created_at<? AND NOT EXISTS(SELECT 1 FROM mcp_grants WHERE client_id=mcp_clients.id) AND NOT EXISTS(SELECT 1 FROM mcp_authorizations WHERE client_id=mcp_clients.id)',
      )
      .bind(now - 3600_000),
  ];
}
async function claimFor(env: HostedEnv, token: string, audience: string) {
  const match = claimTokenPattern.exec(token);
  if (!match) return null;
  const [, id, secret] = match;
  return env.CONTROL_DB.prepare(
    'SELECT * FROM mcp_authorizations WHERE id=? AND challenge=? AND redirect_uri=? AND resource=?',
  )
    .bind(id, await tokenHash(secret), claimRedirect, audience)
    .first<Authorization>();
}
function claimDetails(c: Context, id: string, expiresAt: number) {
  return {
    verification_uri: origin(c) + '/oauth/consent?id=' + id,
    expires_in: Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)),
    interval: claimInterval,
  };
}
function canRefresh(c: Context, row: Authorization, metadata: Metadata) {
  return (
    rootResourceEnabled(c) &&
    row.resource === resource(c) &&
    row.scope === scope &&
    row.consent_version === MCP_CONSENT_VERSION &&
    row.redirect_uri !== claimRedirect &&
    metadata.grant_types?.includes('refresh_token') === true
  );
}

function sharedTokenResponse(
  c: Context,
  accessToken: string,
  lifetime: number,
  permissions: string,
  refreshToken?: string,
) {
  return c.json({
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: lifetime / 1000,
    scope: permissions,
    ...(refreshToken ? { refresh_token: refreshToken } : {}),
  });
}

async function issueSharedToken(
  c: Context,
  row: Authorization,
  lifetime: number,
  refreshable = false,
) {
  const permissions = requestedScopes(row.scope);
  if (!permissions || !hasCurrentConsent(permissions, row.consent_version))
    return fail(c, 'invalid_grant', 'Reconnect to review your permissions.');
  const now = Date.now();
  const token = opaqueToken(),
    id = crypto.randomUUID(),
    claim = crypto.randomUUID();
  const db = c.env.CONTROL_DB;
  const refreshToken = refreshable ? opaqueToken() : undefined;
  const statements = [
    db
      .prepare(
        'UPDATE mcp_authorizations SET consumed_at=?,consumption_id=? WHERE id=? AND code_hash=? AND consumed_at IS NULL AND code_expires_at>? AND expires_at>? AND EXISTS(SELECT 1 FROM users u JOIN workspaces w ON w.id=u.workspace_id WHERE u.id=mcp_authorizations.user_id AND w.enabled=1) RETURNING id',
      )
      .bind(now, claim, row.id, row.code_hash, now, now),
    db
      .prepare(
        'INSERT INTO mcp_grants(id,token_hash,client_id,user_id,workspace_id,resource,created_at,expires_at,scope,consent_version) SELECT ?,?,a.client_id,u.id,u.workspace_id,a.resource,?,?,a.scope,a.consent_version FROM mcp_authorizations a JOIN users u ON u.id=a.user_id JOIN workspaces w ON w.id=u.workspace_id WHERE a.id=? AND a.consumption_id=? AND w.enabled=1 RETURNING id',
      )
      .bind(id, await tokenHash(token), now, now + lifetime, row.id, claim),
  ];
  if (refreshToken) {
    statements.push(
      db
        .prepare(
          `INSERT INTO mcp_refresh_tokens(token_hash,grant_id,expires_at)
        SELECT ?,id,? FROM mcp_grants WHERE id=?`,
        )
        .bind(await tokenHash(refreshToken), now + refreshIdleLifetime, id),
    );
  }
  const results = await db.batch(statements);
  if (results[0].results.length !== 1 || results[1].results.length !== 1)
    return fail(
      c,
      'invalid_grant',
      'Code already used or account unavailable.',
    );
  return sharedTokenResponse(c, token, lifetime, row.scope, refreshToken);
}

async function rotateSharedToken(
  c: Context,
  client: Client,
  body: Record<string, string>,
) {
  const invalid = () =>
    fail(c, 'invalid_grant', 'Reconnect to authorize portfolio access.');
  if (
    !rootResourceEnabled(c) ||
    !/^[a-f0-9]{64}$/.test(body.refresh_token ?? '') ||
    (body.resource !== undefined && body.resource !== resource(c))
  )
    return invalid();
  if (body.scope !== undefined && body.scope !== scope)
    return fail(
      c,
      'invalid_scope',
      'The connection only allows portfolio reads.',
    );

  const db = c.env.CONTROL_DB;
  const now = Date.now();
  const accessToken = opaqueToken();
  const nextRefresh = opaqueToken();
  const rotation = crypto.randomUUID();
  const [previousHash, accessHash, nextHash] = await Promise.all([
    tokenHash(body.refresh_token),
    tokenHash(accessToken),
    tokenHash(nextRefresh),
  ]);

  // D1 applies this batch atomically. A concurrent reuse of a consumed refresh
  // token revokes the shared grant, including the winner's newly issued token.
  const [, , access] = await db.batch([
    db
      .prepare(
        `UPDATE mcp_grants SET revoked_at=?
      WHERE client_id=? AND resource=? AND revoked_at IS NULL
        AND id IN (SELECT grant_id FROM mcp_refresh_tokens
          WHERE token_hash=? AND consumed_by IS NOT NULL AND expires_at>?)`,
      )
      .bind(now, client.id, resource(c), previousHash, now),
    db
      .prepare(
        `UPDATE mcp_refresh_tokens SET consumed_by=?
      WHERE token_hash=? AND consumed_by IS NULL AND expires_at>? AND EXISTS(
        SELECT 1 FROM mcp_grants g
        JOIN users u ON u.id=g.user_id AND u.workspace_id=g.workspace_id
        JOIN workspaces w ON w.id=g.workspace_id
        WHERE g.id=mcp_refresh_tokens.grant_id AND g.client_id=? AND g.resource=?
          AND g.scope=? AND g.consent_version=? AND g.revoked_at IS NULL
          AND w.enabled=1 AND w.mcp_rotating IS NULL)`,
      )
      .bind(
        rotation,
        previousHash,
        now,
        client.id,
        resource(c),
        scope,
        MCP_CONSENT_VERSION,
      ),
    db
      .prepare(
        `UPDATE mcp_grants SET token_hash=?,expires_at=?
      WHERE id=(SELECT grant_id FROM mcp_refresh_tokens WHERE token_hash=? AND consumed_by=?)
      RETURNING id`,
      )
      .bind(accessHash, now + refreshAccessLifetime, previousHash, rotation),
    db
      .prepare(
        `INSERT INTO mcp_refresh_tokens(token_hash,grant_id,expires_at)
      SELECT ?,grant_id,? FROM mcp_refresh_tokens WHERE token_hash=? AND consumed_by=?`,
      )
      .bind(nextHash, now + refreshIdleLifetime, previousHash, rotation),
  ]);
  if (access.results.length !== 1) return invalid();
  return sharedTokenResponse(
    c,
    accessToken,
    refreshAccessLifetime,
    scope,
    nextRefresh,
  );
}

async function tenantFetch(
  env: HostedEnv,
  user: SessionUser,
  request: Request,
) {
  const configured = await workspaceFor(env, user.workspace_id);
  if (!configured)
    return new Response('Portfolio unavailable', { status: 404 });
  request.headers.set(
    PROOF_HEADER,
    await signGatewayRequest(
      await workspaceKey(env, user.workspace_id),
      user.workspace_id,
      user.id,
      request,
    ),
  );
  return workspaceService(env, configured.binding).fetch(request);
}
async function mcpEnabled(env: HostedEnv, user: SessionUser, base: string) {
  if (
    !(await env.CONTROL_DB.prepare(
      'SELECT id FROM workspaces WHERE id=? AND enabled=1 AND mcp_rotating IS NULL',
    )
      .bind(user.workspace_id)
      .first())
  )
    return false;
  const result = await tenantFetch(
    env,
    user,
    new Request(base + '/api/getSettings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ args: [] }),
    }),
  );
  if (!result.ok) return false;
  const json = (await result.json()) as { result?: { mcpEnabled?: boolean } };
  return json.result?.mcpEnabled === true;
}
export async function sharedMcpClients(env: HostedEnv, user: SessionUser) {
  const rows = await env.CONTROL_DB.prepare(
    `SELECT g.id,g.created_at,g.scope,c.metadata FROM mcp_grants g JOIN mcp_clients c ON c.id=g.client_id
     WHERE g.user_id=? AND g.workspace_id=? AND g.revoked_at IS NULL AND (g.expires_at>? OR ${activeRefresh})
     ORDER BY g.created_at`,
  )
    .bind(user.id, user.workspace_id, Date.now(), Date.now())
    .all<{ id: string; created_at: number; metadata: string; scope: string }>();
  return rows.results.map((row) => ({
    clientId: 'shared:' + row.id,
    clientName: (JSON.parse(row.metadata) as Metadata).client_name,
    pairedAt: row.created_at,
    scopes: requestedScopes(row.scope) ?? [],
  }));
}
export async function revokeSharedMcpClient(
  env: HostedEnv,
  user: SessionUser,
  id: string,
) {
  await env.CONTROL_DB.prepare(
    'UPDATE mcp_grants SET revoked_at=? WHERE id=? AND user_id=? AND workspace_id=? AND revoked_at IS NULL',
  )
    .bind(Date.now(), id.slice(7), user.id, user.workspace_id)
    .run();
}
export function sharedMcpRoutes() {
  const app = new Hono<{ Bindings: HostedEnv }>();
  const publicPaths = [
    '/',
    '/mcp',
    '/register',
    '/token',
    '/revoke',
    identityPath,
    identityClaimPath,
    authMdPath,
    '/.well-known/oauth-authorization-server',
    '/.well-known/oauth-authorization-server/mcp',
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/mcp',
  ];
  for (const path of publicPaths)
    app.use(
      path,
      cors({
        origin: '*',
        exposeHeaders: ['WWW-Authenticate'],
        allowHeaders: ['Authorization', 'Content-Type', 'Mcp-Protocol-Version'],
        allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      }),
    );
  const oauthBodyLimit = bodyLimit({ maxSize: 16384 });
  const rpcBodyLimit = bodyLimit({ maxSize: 8 * 1024 * 1024 });
  app.use('*', (c, next) =>
    (c.req.path === '/mcp' || rootMcpRequest(c)
      ? rpcBodyLimit
      : oauthBodyLimit)(c, next),
  );
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (
      !(await new Accounts(c.env.CONTROL_DB, c.env.AUTH_PEPPER).rateLimit(
        `shared-oauth:${c.req.path}:${c.req.header('cf-connecting-ip') ?? 'local'}`,
        c.req.path === '/mcp' || rootMcpRequest(c) ? 600 : 60,
      ))
    )
      return fail(c, 'slow_down', 'Too many requests. Try again later.', 429);
    await next();
  });
  for (const path of [
    '/.well-known/oauth-authorization-server',
    '/.well-known/oauth-authorization-server/mcp',
  ])
    app.get(path, (c) =>
      c.json({
        issuer: origin(c),
        authorization_endpoint: origin(c) + '/authorize',
        token_endpoint: origin(c) + '/token',
        registration_endpoint: origin(c) + '/register',
        revocation_endpoint: origin(c) + '/revoke',
        response_types_supported: ['code'],
        grant_types_supported: rootResourceEnabled(c)
          ? ['authorization_code', 'refresh_token', claimGrant]
          : ['authorization_code'],
        ...(rootResourceEnabled(c)
          ? { agent_auth: agentAuthMetadata(origin(c)) }
          : {}),
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
        revocation_endpoint_auth_methods_supported: [
          'none',
          'client_secret_post',
        ],
        code_challenge_methods_supported: ['S256'],
        scopes_supported:
          c.env.SHARED_MCP_MANAGEMENT_ENABLED === 'true'
            ? [...supportedScopes]
            : [scope],
        authorization_response_iss_parameter_supported: true,
      }),
    );
  for (const path of [
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/mcp',
  ])
    app.get(path, (c) => {
      const root =
        path.endsWith('oauth-protected-resource') && rootResourceEnabled(c);
      return c.json({
        resource: root ? origin(c) : resource(c),
        authorization_servers: [origin(c)],
        scopes_supported:
          !root && c.env.SHARED_MCP_MANAGEMENT_ENABLED === 'true'
            ? [...supportedScopes]
            : [scope],
        resource_name: PRODUCT_NAME,
        bearer_methods_supported: ['header'],
        ...(rootResourceEnabled(c)
          ? { resource_documentation: origin(c) + authMdPath }
          : {}),
      });
    });
  app.get(authMdPath, (c) =>
    rootResourceEnabled(c)
      ? c.body(agentAuthInstructions(origin(c)), 200, {
          'Content-Type': 'text/markdown; charset=utf-8',
        })
      : c.notFound(),
  );
  app.post(identityPath, async (c) => {
    if (!rootResourceEnabled(c)) return c.notFound();
    const body = await form(c);
    const email = loginHint.safeParse(
      body.type === 'service_auth'
        ? body.login_hint
        : body.type === 'identity_assertion' &&
            body.assertion_type === 'verified_email'
          ? body.assertion
          : undefined,
    );
    if (!email.success)
      return fail(
        c,
        'invalid_login_hint',
        'Use a valid account email and service_auth.',
      );
    const id = opaqueToken(),
      secret = opaqueToken(),
      client = crypto.randomUUID();
    const now = Date.now(),
      expires = now + claimLifetime;
    const results = await c.env.CONTROL_DB.batch([
      ...pruneMcpRows(c.env.CONTROL_DB, now),
      c.env.CONTROL_DB.prepare(
        `INSERT INTO mcp_clients(id,metadata,created_at) SELECT ?,?,? WHERE ${clientCapacity} AND ${anonymousCapacity} RETURNING id`,
      ).bind(
        client,
        JSON.stringify({
          client_name: 'Auth.md assistant',
          redirect_uris: [],
          agent_claim: true,
        }),
        now,
        now - 600_000,
        now,
      ),
      c.env.CONTROL_DB.prepare(
        'INSERT INTO mcp_authorizations(id,client_id,redirect_uri,resource,state,challenge,expires_at,scope) SELECT ?,id,?,?,?,?,?,? FROM mcp_clients WHERE id=? RETURNING id',
      ).bind(
        id,
        claimRedirect,
        resource(c),
        hintHash(c.env, email.data),
        await tokenHash(secret),
        expires,
        scope,
        client,
      ),
    ]);
    if (results.at(-1)?.results.length !== 1)
      return fail(c, 'slow_down', 'Registration capacity reached.', 429);
    return c.json({
      registration_id: client,
      registration_type: 'service_auth',
      claim_url: origin(c) + identityClaimPath,
      claim_token: `clm_${id}.${secret}`,
      claim_token_expires: new Date(expires).toISOString(),
      post_claim_scopes: [scope],
      claim: claimDetails(c, id, expires),
    });
  });
  app.post(identityClaimPath, async (c) => {
    if (!rootResourceEnabled(c)) return c.notFound();
    const body = await form(c);
    const row = await claimFor(c.env, body.claim_token ?? '', resource(c));
    if (!row || row.expires_at <= Date.now())
      return c.json({ error: 'claim_expired' }, 410);
    if (row.consumed_at !== null || row.code_hash !== null)
      return c.json({ error: 'claimed_or_in_flight' }, 409);
    return c.json({
      registration_id: row.client_id,
      claim_attempt_id: row.id,
      status: 'initiated',
      expires_at: new Date(row.expires_at).toISOString(),
      claim_attempt: claimDetails(c, row.id, row.expires_at),
    });
  });
  app.post('/register', async (c) => {
    const parsed = registration.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return fail(
        c,
        'invalid_client_metadata',
        'Use HTTPS or a local HTTP callback and authorization_code with PKCE.',
      );
    const now = Date.now();
    await c.env.CONTROL_DB.batch(pruneMcpRows(c.env.CONTROL_DB, now));
    const id = crypto.randomUUID(),
      secret =
        parsed.data.token_endpoint_auth_method === 'none'
          ? null
          : opaqueToken();
    const result = await c.env.CONTROL_DB.prepare(
      `INSERT INTO mcp_clients(id,metadata,secret_hash,created_at) SELECT ?,?,?,? WHERE ${clientCapacity} RETURNING id`,
    )
      .bind(
        id,
        JSON.stringify(parsed.data),
        secret ? await tokenHash(secret) : null,
        now,
        now - 600_000,
      )
      .first();
    if (!result)
      return fail(c, 'slow_down', 'Client registration capacity reached.', 429);
    return c.json(
      {
        ...parsed.data,
        client_id: id,
        client_id_issued_at: Math.floor(now / 1000),
        ...(secret
          ? { client_secret: secret, client_secret_expires_at: 0 }
          : {}),
      },
      201,
    );
  });
  app.get('/authorize', async (c) => {
    const q = c.req.query();
    const client = await clientFor(c.env, q.client_id ?? '');
    if (!client) return fail(c, 'invalid_client', 'Unknown client.');
    const metadata = JSON.parse(client.metadata) as Metadata;
    const redirect =
      q.redirect_uri ??
      (metadata.redirect_uris.length === 1 ? metadata.redirect_uris[0] : '');
    if (
      !redirect ||
      !z.string().url().safeParse(redirect).success ||
      !metadata.redirect_uris.some((uri) => redirectMatches(redirect, uri))
    )
      return fail(c, 'invalid_request', 'Unregistered redirect URI.');
    if (
      q.response_type !== 'code' ||
      q.code_challenge_method !== 'S256' ||
      !/^[A-Za-z0-9_-]{43}$/.test(q.code_challenge ?? '') ||
      (q.state?.length ?? 0) > 2048
    )
      return fail(
        c,
        'invalid_request',
        'Use an authorization code with S256 PKCE.',
      );
    if (!q.resource || !supportsResource(c, q.resource))
      return fail(c, 'invalid_target', 'Use the shared MCP resource.');
    const permissions = requestedScopes(q.scope);
    if (
      !permissions ||
      (permissions.some((s) => s !== scope) &&
        (q.resource === origin(c) ||
          c.env.SHARED_MCP_MANAGEMENT_ENABLED !== 'true'))
    )
      return fail(
        c,
        'invalid_scope',
        'Request supported portfolio permissions. Paid operations require individual owner approval.',
      );
    const id = opaqueToken(),
      now = Date.now();
    // A client_id is public. Only a signed-in owner with an active grant
    // for that same client can draw on the final 1,000 slots.
    const accounts = new Accounts(c.env.CONTROL_DB, c.env.AUTH_PEPPER);
    const owner = await accounts.session(readSessionCookie(c.req.raw));
    if (
      owner &&
      !(await accounts.rateLimit('shared-reauthorize:' + owner.id, 20))
    )
      return fail(c, 'slow_down', 'Authorization capacity reached.', 429);
    const inserted = await c.env.CONTROL_DB.prepare(
      `INSERT INTO mcp_authorizations(id,client_id,redirect_uri,resource,state,challenge,expires_at,scope,consent_version)
       SELECT ?,?,?,?,?,?,?,?,? WHERE
       (${anonymousCapacity} AND
        (SELECT count(*) FROM mcp_authorizations WHERE client_id=? AND user_id IS NULL AND expires_at>?)<20)
       OR ((SELECT count(*) FROM mcp_authorizations WHERE expires_at>?)<5000
         AND EXISTS(SELECT 1 FROM mcp_grants WHERE client_id=? AND user_id=? AND workspace_id=?
           AND resource=? AND revoked_at IS NULL AND expires_at>?)) RETURNING id`,
    )
      .bind(
        id,
        client.id,
        redirect,
        q.resource,
        q.state ?? null,
        q.code_challenge,
        now + 600_000,
        permissions.join(' '),
        MCP_CONSENT_VERSION,
        now,
        client.id,
        now,
        now,
        client.id,
        owner?.id ?? null,
        owner?.workspace_id ?? null,
        q.resource,
        now,
      )
      .first();
    if (!inserted)
      return fail(c, 'slow_down', 'Authorization capacity reached.', 429);
    return c.redirect('/oauth/consent?id=' + id, 303);
  });
  app.get('/oauth/consent', async (c) => {
    const id = c.req.query('id') ?? '';
    if (!/^[a-f0-9]{64}$/.test(id))
      return consentError(c, 'invalid_request', 'Invalid connection request.');
    const next = '/oauth/consent?id=' + id;
    const user = await new Accounts(
      c.env.CONTROL_DB,
      c.env.AUTH_PEPPER,
    ).session(readSessionCookie(c.req.raw));
    if (!user)
      return c.redirect('/login?next=' + encodeURIComponent(next), 303);
    const row = await c.env.CONTROL_DB.prepare(
      'SELECT * FROM mcp_authorizations WHERE id=? AND expires_at>? AND code_hash IS NULL AND consumed_at IS NULL',
    )
      .bind(id, Date.now())
      .first<Authorization>();
    if (!row)
      return consentError(
        c,
        'invalid_request',
        'This connection request expired or was already used.',
      );
    if (
      !permitsSharedScopes(c.env, user.workspace_id, row.scope) ||
      !hasCurrentConsent(row.scope.split(' '), row.consent_version)
    )
      return consentError(
        c,
        'access_denied',
        'Reconnect to review your permissions.',
        403,
      );
    const agentClaim = row.redirect_uri === claimRedirect;
    if (agentClaim && row.state !== hintHash(c.env, user.email))
      return consentError(
        c,
        'access_denied',
        'Sign in as the account named by your assistant.',
        403,
      );
    if (!(await new Passkeys(c.env).fresh(user)))
      return c.redirect(
        '/account/reauth?next=' + encodeURIComponent(next),
        303,
      );
    const ask = mobileAskState(c.env, row);
    if (!(await mcpEnabled(c.env, user, origin(c)))) {
      if (ask) return c.html(askDisabled(ask, next));
      return c.html(
        page(
          'Enable MCP',
          `<section class="account"><h1>Enable AI access first.</h1><p>Open your private portfolio settings in a new tab and turn on MCP. Then return here to review this assistant’s permissions.</p><p><a class="button" href="/account/mcp" target="_blank" rel="noopener">Open MCP settings in a new tab</a></p><p><a href="${e(next)}">Review connection →</a></p></section>`,
        ),
      );
    }
    const csrf = opaqueToken();
    await c.env.CONTROL_DB.prepare(
      'UPDATE mcp_authorizations SET user_id=?,session_hash=?,csrf_hash=? WHERE id=? AND code_hash IS NULL AND consumed_at IS NULL',
    )
      .bind(
        user.id,
        await tokenHash(readSessionCookie(c.req.raw)!),
        await tokenHash(csrf),
        id,
      )
      .run();
    const client = await clientFor(c.env, row.client_id);
    if (!client)
      return consentError(c, 'invalid_client', 'Client expired. Reconnect.');
    const metadata = JSON.parse(client.metadata) as Metadata;
    c.header('Cache-Control', 'private, no-store');
    if (ask && !canRefresh(c, row, metadata))
      return c.html(askConsent(user.email, id, csrf));
    const expiryNote = canRefresh(c, row, metadata)
      ? 'This assistant can renew its read-only access automatically while active. Access expires after 30 days of inactivity.'
      : `Expires after ${agentClaim ? 'one hour' : row.scope.split(' ').includes('domains:write') ? '7 days' : '30 days'}.`;
    const confirmation = agentClaim
      ? `<p>Only approve a request you started. Keep this code private. <strong data-owner-code>${claimCode(c.env, id + ':' + csrf)}</strong></p><label>Enter the code above <input name="user_code" inputmode="numeric" pattern="[0-9]{6}" autocomplete="off"></label>`
      : '';
    return c.html(
      workspacePage(
        'Connect your AI assistant',
        `<form action="/oauth/consent" method="post"><span class="eyebrow">AI assistant access</span><h1>Connect ${e(metadata.client_name)}?</h1><p>Signed in as <strong>${e(user.email)}</strong><br>Portfolio: <strong>${e(user.label)}</strong></p><p>${row.scope.split(' ').includes('domains:write') ? 'You are granting management access to permitted portfolio tools. Sensitive changes require separate owner approval.' : row.scope.split(' ').includes('portfolio:read') ? 'Read your saved portfolio information.' : 'Request fresh provider data.'}</p>${row.scope.split(' ').includes('portfolio:sync') ? '<p>This assistant can contact your connected providers and refresh saved data. Provider limits apply.</p>' : '<p>Live provider refresh is disabled.</p>'}<p>This connection cannot authorize charges, renewals or transfers.</p>${agentClaim ? confirmation : `<p class="note">Client name supplied by the application. Access returns to <strong>${e(new URL(row.redirect_uri).origin)}</strong>.</p>`}<input type="hidden" name="id" value="${id}"><input type="hidden" name="csrf" value="${csrf}"><button name="decision" value="approve" type="submit">Allow ${row.scope.split(' ').includes('domains:write') ? 'management' : 'portfolio'} access</button> <button name="decision" value="deny" type="submit">Cancel</button><p class="note">${expiryNote} Revoke access any time in MCP settings.</p></form>`,
        user.workspace_id,
        'account',
      ),
    );
  });
  app.post('/oauth/consent', async (c) => {
    if (!csrfOrigin(c))
      return consentError(c, 'access_denied', 'Invalid origin.', 403);
    const user = await new Accounts(
      c.env.CONTROL_DB,
      c.env.AUTH_PEPPER,
    ).session(readSessionCookie(c.req.raw));
    if (!user) return consentError(c, 'access_denied', 'Sign in again.', 401);
    if (!(await new Passkeys(c.env).fresh(user)))
      return consentError(
        c,
        'access_denied',
        'Confirm your identity again.',
        403,
      );
    const body = await form(c);
    if (!['approve', 'deny'].includes(body.decision))
      return consentError(c, 'invalid_request', 'Choose allow or cancel.');
    if (!/^[a-f0-9]{64}$/.test(body.id ?? ''))
      return consentError(c, 'invalid_request', 'Invalid connection request.');
    const pending = await c.env.CONTROL_DB.prepare(
      'SELECT redirect_uri,state,scope,consent_version FROM mcp_authorizations WHERE id=? AND expires_at>? AND consumed_at IS NULL',
    )
      .bind(body.id, Date.now())
      .first<
        Pick<
          Authorization,
          'redirect_uri' | 'state' | 'scope' | 'consent_version'
        >
      >();
    if (
      !pending ||
      !permitsSharedScopes(c.env, user.workspace_id, pending.scope) ||
      !hasCurrentConsent(pending.scope.split(' '), pending.consent_version)
    )
      return consentError(
        c,
        'access_denied',
        'This connection request expired or was already used.',
        403,
      );
    const agentClaim = pending.redirect_uri === claimRedirect;
    if (
      agentClaim &&
      (pending.state !== hintHash(c.env, user.email) ||
        (body.decision === 'approve' &&
          (!/^\d{6}$/.test(body.user_code ?? '') ||
            !timingSafeEqual(
              Buffer.from(body.user_code),
              Buffer.from(claimCode(c.env, body.id + ':' + body.csrf)),
            ))))
    )
      return consentError(
        c,
        'access_denied',
        'Use the matching account and the code on the approval page.',
        403,
      );
    if (
      body.decision === 'approve' &&
      !(await mcpEnabled(c.env, user, origin(c)))
    )
      return consentError(c, 'access_denied', 'MCP is disabled.', 403);
    const code = opaqueToken(),
      now = Date.now();
    const row = await c.env.CONTROL_DB.prepare(
      'UPDATE mcp_authorizations SET code_hash=?,code_expires_at=?,csrf_hash=NULL,consumed_at=? WHERE id=? AND user_id=? AND session_hash=? AND csrf_hash=? AND expires_at>? AND code_hash IS NULL AND consumed_at IS NULL RETURNING *',
    )
      .bind(
        await tokenHash(code),
        now + 300_000,
        body.decision === 'deny' ? now : null,
        body.id ?? '',
        user.id,
        await tokenHash(readSessionCookie(c.req.raw)!),
        await tokenHash(body.csrf ?? ''),
        now,
      )
      .first<Authorization>();
    if (!row)
      return consentError(
        c,
        'access_denied',
        'This consent form expired, changed accounts, or was already used.',
        403,
      );
    if (agentClaim)
      return c.html(
        page(
          'Assistant access',
          body.decision === 'approve'
            ? '<h1>Connection approved</h1><p>Return to your assistant to continue.</p>'
            : '<h1>Connection canceled</h1><p>Return to your assistant.</p>',
        ),
      );
    const target = new URL(row.redirect_uri);
    target.searchParams.set(
      body.decision === 'approve' ? 'code' : 'error',
      body.decision === 'approve' ? code : 'access_denied',
    );
    if (row.state !== null) target.searchParams.set('state', row.state);
    target.searchParams.set('iss', origin(c));
    return c.redirect(target.href, 303);
  });
  app.post('/token', async (c) => {
    const body = await form(c);
    if (body.grant_type === claimGrant && rootResourceEnabled(c)) {
      const row = await claimFor(c.env, body.claim_token ?? '', resource(c));
      if (!row || row.expires_at <= Date.now())
        return fail(c, 'expired_token', 'Start a new registration.');
      if (
        !(await new Accounts(c.env.CONTROL_DB, c.env.AUTH_PEPPER).rateLimit(
          'agent-claim-poll:' + row.id,
          12,
        ))
      )
        return fail(c, 'slow_down', 'Wait longer before polling again.');
      if (row.consumption_id)
        return fail(c, 'invalid_grant', 'The claim was already redeemed.');
      if (row.consumed_at !== null)
        return fail(c, 'access_denied', 'The account owner canceled.');
      if (!row.code_hash)
        return fail(
          c,
          'authorization_pending',
          'The account owner has not authorized the connection.',
        );
      if (!row.code_expires_at || row.code_expires_at <= Date.now())
        return fail(c, 'expired_token', 'Start a new registration.');
      return issueSharedToken(c, row, claimTokenLifetime);
    }
    const client = await authenticate(c.env, body);
    if (!client) return fail(c, 'invalid_client', 'Invalid client.', 401);
    if (body.grant_type === 'refresh_token' && rootResourceEnabled(c))
      return rotateSharedToken(c, client, body);
    if (body.grant_type !== 'authorization_code')
      return fail(c, 'unsupported_grant_type', 'Unsupported grant type.');
    const now = Date.now(),
      hash = await tokenHash(body.code ?? '');
    const row = await c.env.CONTROL_DB.prepare(
      'SELECT a.*,u.workspace_id AS consent_workspace FROM mcp_authorizations a JOIN users u ON u.id=a.user_id WHERE a.code_hash=? AND a.client_id=? AND a.consumed_at IS NULL AND a.code_expires_at>? AND a.expires_at>?',
    )
      .bind(hash, client.id, now, now)
      .first<Authorization & { consent_workspace: string }>();
    if (
      !row ||
      row.redirect_uri === claimRedirect ||
      row.redirect_uri !== body.redirect_uri ||
      row.resource !== body.resource ||
      !supportsResource(c, row.resource) ||
      !(await pkce(body.code_verifier ?? '', row.challenge))
    )
      return fail(
        c,
        'invalid_grant',
        'Invalid or expired code, redirect, resource, or PKCE verifier.',
      );
    if (!permitsSharedScopes(c.env, row.consent_workspace, row.scope))
      return fail(
        c,
        'invalid_scope',
        'Management access is temporarily unavailable.',
      );
    const refreshable = canRefresh(
      c,
      row,
      JSON.parse(client.metadata) as Metadata,
    );
    return issueSharedToken(
      c,
      row,
      refreshable
        ? refreshAccessLifetime
        : mcpGrantLifetimeSeconds(row.scope.split(' ')) * 1000,
      refreshable,
    );
  });
  app.post('/revoke', async (c) => {
    const body = await form(c);
    if (
      rootResourceEnabled(c) &&
      !body.client_id &&
      /^[a-f0-9]{64}$/.test(body.token ?? '')
    ) {
      await c.env.CONTROL_DB.prepare(
        "UPDATE mcp_grants SET revoked_at=? WHERE token_hash=? AND resource=? AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM mcp_clients WHERE id=mcp_grants.client_id AND json_extract(metadata,'$.agent_claim')=1)",
      )
        .bind(Date.now(), await tokenHash(body.token), resource(c))
        .run();
      return c.json({});
    }
    const client = await authenticate(c.env, body);
    if (!client) return fail(c, 'invalid_client', 'Invalid client.', 401);
    if (!body.token) return fail(c, 'invalid_request', 'Token required.');
    const hash = await tokenHash(body.token);
    await c.env.CONTROL_DB.prepare(
      `UPDATE mcp_grants SET revoked_at=? WHERE client_id=? AND revoked_at IS NULL
        AND (token_hash=? OR id=(SELECT grant_id FROM mcp_refresh_tokens WHERE token_hash=?))`,
    )
      .bind(Date.now(), client.id, hash, hash)
      .run();
    return c.json({});
  });
  app.on(['GET', 'POST', 'DELETE'], ['/mcp', '/'], async (c) => {
    const root = rootMcpRequest(c);
    if (root && (!rootResourceEnabled(c) || c.req.method !== 'POST'))
      return c.notFound();
    const audience = root ? origin(c) : resource(c);
    const metadataPath =
      '/.well-known/oauth-protected-resource' + (root ? '' : '/mcp');
    const challenge = `Bearer resource_metadata="${origin(c)}${metadataPath}", scope="${scope}"`;
    const unauthorized = () => {
      c.header(
        'WWW-Authenticate',
        c.req.header('authorization')
          ? challenge + ', error="invalid_token"'
          : challenge,
      );
      return fail(
        c,
        'invalid_token',
        'Reconnect in your assistant to authorize portfolio access.',
        401,
      );
    };
    const match = /^Bearer ([a-f0-9]{64})$/i.exec(
      c.req.header('authorization') ?? '',
    );
    if (!match) return unauthorized();
    const grant = await c.env.CONTROL_DB.prepare(
      'SELECT g.id,g.client_id,g.workspace_id,g.expires_at,g.scope,g.consent_version,w.mcp_generation FROM mcp_grants g JOIN users u ON u.id=g.user_id AND u.workspace_id=g.workspace_id JOIN workspaces w ON w.id=g.workspace_id WHERE g.token_hash=? AND g.resource=? AND g.revoked_at IS NULL AND g.expires_at>? AND w.enabled=1 AND w.mcp_rotating IS NULL',
    )
      .bind(await tokenHash(match[1]), audience, Date.now())
      .first<Grant>();
    if (!grant) return unauthorized();
    const grantedScopes = requestedScopes(grant.scope);
    if (
      !grantedScopes ||
      !hasCurrentConsent(grantedScopes, grant.consent_version) ||
      !permitsSharedScopes(c.env, grant.workspace_id, grant.scope) ||
      (root && grantedScopes.some((permission) => permission !== scope))
    )
      return unauthorized();
    const configured = await workspaceFor(c.env, grant.workspace_id);
    if (!configured) return unauthorized();
    if (
      !(await new Accounts(c.env.CONTROL_DB, c.env.AUTH_PEPPER).rateLimit(
        'shared-mcp:' + grant.workspace_id,
        600,
      ))
    )
      return fail(c, 'slow_down', 'Portfolio request limit reached.', 429);
    if (c.req.method === 'POST') {
      let rpc: unknown;
      try {
        rpc = await c.req.raw.clone().json();
      } catch {
        return fail(c, 'invalid_request', 'Invalid MCP request.');
      }
      const denied = mcpPolicyDenial(
        rpc,
        grant.workspace_id,
        c.env.MCP_POLICIES,
        grantedScopes,
      );
      if (denied) return fail(c, 'access_denied', denied, 403);
    }
    const headers = new Headers(c.req.raw.headers);
    for (const key of [...headers.keys()])
      if (
        key.toLowerCase().startsWith('x-dombot-') ||
        key.toLowerCase() === 'cookie'
      )
        headers.delete(key);
    headers.set('authorization', `Bearer ${MCP_DELEGATION_TOKEN}`);
    const forwarded = new Request(root ? resource(c) : c.req.url, {
      method: c.req.method,
      headers,
      body: ['GET', 'HEAD'].includes(c.req.method) ? undefined : c.req.raw.body,
      redirect: 'manual',
    });
    forwarded.headers.set(
      PROOF_HEADER,
      await signGatewayRequest(
        await workspaceKey(c.env, grant.workspace_id),
        grant.workspace_id,
        null,
        forwarded,
        undefined,
        {
          generation: grant.mcp_generation,
          clientId: grant.client_id,
          scopes: grantedScopes as (typeof supportedScopes)[number][],
          expiresAt: Math.floor(grant.expires_at / 1000),
        },
        undefined,
        workspaceMcpTools(grant.workspace_id, c.env.MCP_POLICIES),
      ),
    );
    const response = await workspaceService(c.env, configured.binding).fetch(
      forwarded,
    );
    const output = new Headers(response.headers);
    output.delete('set-cookie');
    if (response.status === 401) output.set('WWW-Authenticate', challenge);
    return new Response(response.body, {
      status: response.status,
      headers: output,
    });
  });
  return app;
}
