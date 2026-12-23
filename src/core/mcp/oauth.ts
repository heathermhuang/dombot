import { sha256Hex, timingSafeEqualStrings } from '../../shared/sha256';
import {
  hasCurrentConsent,
  mcpGrantLifetimeSeconds,
  MCP_CONSENT_VERSION,
} from '../../shared/mcp-tool-scopes';
import { encodeHex } from '../../shared/hex';
import { verifyPkce } from '../../shared/pkce';
import { MCP_NAMESPACE } from '../storage/names';
import {
  isMcpTokenExpired,
  mcpTokenExpiry,
  mcpTokenKey,
  mcpGenerationPrefix,
  MCP_TOKEN_PREFIX,
  effectiveMcpExpiry,
  type StoredToken,
} from './storage-contract';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { OAuthClientInformationFull } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { McpClient, McpPendingApproval } from '../../shared/ipc';
import { broadcastApprovalsChanged } from '../events';
import { Namespace } from '../storage/namespace';

// A minimal, single-user OAuth 2.1 authorization server for the MCP endpoint,
// host-neutral: every piece of state lives in the `mcp` namespace of the
// DocStore, so the desktop (a JSON file) and the web host (D1, where the
// authorize request, the in-app approval, and the token exchange may each land
// on a different isolate) run the same code. Clients self-register (dynamic
// registration); the human approves each new connection in the DomBot UI; the
// issued access token survives restarts until expiry or revocation.
//
// Access tokens are stored by SHA-256 hash: the store never holds a usable
// bearer token, only enough to recognize one. WebCrypto only — no node:crypto —
// so this runs unchanged in a Worker.

const CODE_TTL_MS = 5 * 60 * 1000;
const PENDING_TTL_MS = 10 * 60 * 1000;
/** A registered client that never finished pairing is forgotten after this. */
const UNPAIRED_CLIENT_TTL_MS = 60 * 60 * 1000;
/** Cap on unpaired registrations kept at once (a public endpoint can be spammed). */
const MAX_UNPAIRED_CLIENTS = 50;
/** Cap on approvals waiting at once; /authorize is public too. A client gets
 *  one — its newest request replaces the older — and past the cap the oldest
 *  request is dropped, so an attacker can't crowd out or bury the real one. */
const MAX_PENDING_APPROVALS = 10;
/** What the authorize step needs to remember until the token exchange. */
export interface AuthorizationParams {
  state?: string;
  scopes: string[];
  redirectUri: string;
  redirectDefaulted?: boolean;
  codeChallenge: string;
  resource?: string;
}

// Schema 5 treats a missing client_secret as public and only accepts
// exact string equality otherwise. Keep a non-string verifier here so an
// older process fails closed during rollback. Never expose it to the client.
interface StoredClient extends Omit<
  OAuthClientInformationFull,
  'client_secret'
> {
  registeredAt: number;
  client_secret?: { sha256: string };
}

function clientMetadata(client: StoredClient): OAuthClientInformationFull {
  const { client_secret, registeredAt, ...info } = client;
  void client_secret;
  void registeredAt;
  return info;
}

interface StoredAuthCode {
  consentVersion?: number;
  resource?: string;
  clientId: string;
  codeChallenge: string;
  redirectUri: string;
  redirectDefaulted?: boolean;
  scopes: string[];
  expiresAt: number;
}

export interface PendingApproval {
  consentVersion?: number;
  id: string;
  clientId: string;
  clientName: string;
  displayCode: string;
  params: AuthorizationParams;
  status: 'pending' | 'approved' | 'denied';
  redirect?: string;
  createdAt: number;
}

type Record_ = StoredClient | StoredAuthCode | StoredToken | PendingApproval;

const store = new Namespace<Record_>(MCP_NAMESPACE);

const CLIENT = 'client:';
// Set and reset only inside the Worker's serialized request lock. The
// desktop and self-hosted servers retain the unprefixed storage contract.
let prefix = '';
export function configureMcpGeneration(generation?: number) {
  prefix = mcpGenerationPrefix(generation);
}
const codeKey = () => prefix + 'code:';
const pendingKey = () => prefix + 'pending:';
const tokenKey = () => prefix + MCP_TOKEN_PREFIX;

function entries<T extends Record_>(prefix: string): [string, T][] {
  return Object.entries(store.all())
    .filter(([k]) => k.startsWith(prefix))
    .map(([k, v]) => [k.slice(prefix.length), v as T]);
}

// ── crypto helpers (WebCrypto) ───────────────────────────────────────────────

function randomHex(bytes: number): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return encodeHex(buf);
}

function displayCode(): string {
  const raw = randomHex(4).toUpperCase();
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

function hasLocalConsent(
  record: Pick<StoredToken, 'resource' | 'scopes'>,
  version?: number,
) {
  if (!hasCurrentConsent(record.scopes, version)) return false;
  if (version === MCP_CONSENT_VERSION) return true;
  // Only managed workspace resources can carry a pre-policy reader forward.
  return (
    version === undefined &&
    !!record.resource &&
    /^https?:\/\/[^/]+\/w\/[a-f0-9-]{36}\/mcp$/.test(record.resource) &&
    record.scopes.length === 1 &&
    record.scopes[0] === 'portfolio:read'
  );
}

function activeToken(record: StoredToken) {
  return (
    hasLocalConsent(record, record.consentVersion) &&
    !record.scopes.includes('domains:spend') &&
    !isMcpTokenExpired(effectiveMcpExpiry(record))
  );
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

// ── housekeeping ─────────────────────────────────────────────────────────────

/** Drops expired codes, stale approvals, and registrations that never paired. */
export function pruneStale(now = Date.now()): void {
  for (const [code, rec] of entries<StoredAuthCode>(codeKey())) {
    if (rec.expiresAt < now) void store.delete(codeKey() + code);
  }
  for (const [id, p] of entries<PendingApproval>(pendingKey())) {
    if (now - p.createdAt > PENDING_TTL_MS)
      void store.delete(pendingKey() + id);
  }
  const paired = new Set(
    entries<StoredToken>(tokenKey()).map(([, t]) => t.clientId),
  );
  const pendingClients = new Set(
    entries<PendingApproval>(pendingKey()).map(([, p]) => p.clientId),
  );
  const unpaired = entries<StoredClient>(CLIENT)
    .filter(([id]) => !paired.has(id) && !pendingClients.has(id))
    .sort((a, b) => a[1].registeredAt - b[1].registeredAt);
  unpaired.forEach(([id, c], i) => {
    const overCap = unpaired.length - i > MAX_UNPAIRED_CLIENTS;
    if (overCap || now - c.registeredAt > UNPAIRED_CLIENT_TTL_MS) {
      void store.delete(CLIENT + id);
    }
  });
}

// ── clients (dynamic registration) ───────────────────────────────────────────

export function getClient(id: string): OAuthClientInformationFull | undefined {
  const client = store.get(CLIENT + id) as StoredClient | undefined;
  return client && clientMetadata(client);
}

/** Registers a client (RFC 7591). Public clients get no secret. */
export async function registerClient(
  metadata: Omit<OAuthClientInformationFull, 'client_id'>,
): Promise<OAuthClientInformationFull> {
  const secret =
    metadata.token_endpoint_auth_method === 'none' ? undefined : randomHex(32);
  const secretHash = secret ? await sha256Hex(secret) : undefined;
  pruneStale();
  const info: OAuthClientInformationFull = {
    ...metadata,
    client_id: crypto.randomUUID(),
    client_id_issued_at: nowSec(),
    client_secret_expires_at: secret ? mcpTokenExpiry() : undefined,
  };
  const stored: StoredClient = {
    ...info,
    registeredAt: Date.now(),
    client_secret: secretHash ? { sha256: secretHash } : undefined,
  };
  await store.set(CLIENT + info.client_id, stored);
  return { ...info, client_secret: secret };
}

/** Only explicitly public clients may authenticate without a verifier. */
export async function authenticateClient(
  clientId: string,
  clientSecret: string | undefined,
): Promise<OAuthClientInformationFull | null> {
  const client = store.get(CLIENT + clientId) as StoredClient | undefined;
  if (!client) return null;
  if (client.token_endpoint_auth_method === 'none' && !client.client_secret)
    return clientMetadata(client);
  const hash = client.client_secret?.sha256;
  if (
    !clientSecret ||
    typeof hash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(hash) ||
    !Number.isSafeInteger(client.client_secret_expires_at) ||
    !client.client_secret_expires_at ||
    client.client_secret_expires_at <= nowSec()
  )
    return null;
  return (await timingSafeEqualStrings(hash, await sha256Hex(clientSecret)))
    ? clientMetadata(client)
    : null;
}

// ── approval flow ────────────────────────────────────────────────────────────

/** Starts an authorization: parks the request until the user decides. */
export function createPendingApproval(
  client: OAuthClientInformationFull,
  params: AuthorizationParams,
): PendingApproval {
  pruneStale();
  const open = entries<PendingApproval>(pendingKey()).sort(
    (a, b) => a[1].createdAt - b[1].createdAt,
  );
  for (const [id, existing] of open) {
    if (existing.clientId === client.client_id)
      void store.delete(pendingKey() + id);
  }
  // Protect two pending rows for clients with active grants. Priority never
  // grants consent or replaces the owner's approval.
  const trusted = new Set(
    entries<StoredToken>(tokenKey())
      .filter(([, token]) => activeToken(token))
      .map(([, token]) => token.clientId),
  );
  const remaining = open.filter(([, e]) => e.clientId !== client.client_id);
  const reserved = new Set(
    remaining
      .filter(([, e]) => trusted.has(e.clientId))
      .slice(-2)
      .map(([id]) => id),
  );
  remaining.sort(
    ([a], [b]) => Number(reserved.has(a)) - Number(reserved.has(b)),
  );
  for (const [id] of remaining.slice(
    0,
    Math.max(0, remaining.length + 1 - MAX_PENDING_APPROVALS),
  )) {
    void store.delete(pendingKey() + id);
  }
  const p: PendingApproval = {
    id: crypto.randomUUID(),
    consentVersion: MCP_CONSENT_VERSION,
    clientId: client.client_id,
    clientName: client.client_name ?? client.client_id,
    displayCode: displayCode(),
    params,
    status: 'pending',
    createdAt: Date.now(),
  };
  void store.set(pendingKey() + p.id, p);
  broadcastApprovalsChanged();
  return p;
}

/** Pending approvals awaiting a decision, for display in the app. */
export function listPendingApprovals(): McpPendingApproval[] {
  pruneStale();
  return entries<PendingApproval>(pendingKey())
    .map(([, p]) => p)
    .filter((p) => p.status === 'pending')
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((p) => ({
      id: p.id,
      clientName: p.clientName,
      redirectUri: p.params.redirectUri,
      code: p.displayCode,
      createdAt: p.createdAt,
      ...(p.params.resource
        ? { scopes: p.params.scopes, resource: p.params.resource }
        : {}),
    }));
}

/** Status of an authorization, polled by the browser waiting page. */
export function getApprovalStatus(id: string): {
  status: PendingApproval['status'] | 'unknown';
  redirect?: string;
} {
  const p = store.get(pendingKey() + id) as PendingApproval | undefined;
  if (!p || Date.now() - p.createdAt > PENDING_TTL_MS)
    return { status: 'unknown' };
  return { status: p.status, redirect: p.redirect };
}

/**
 * Records the user's decision: on approval mints a one-time auth code and
 * builds the redirect back to the client; on denial builds an error redirect.
 * The waiting page picks the redirect up via getApprovalStatus().
 */
export function resolvePending(id: string, approve: boolean): string | null {
  const p = store.get(pendingKey() + id) as PendingApproval | undefined;
  if (!p || (approve && !hasLocalConsent(p.params, p.consentVersion)))
    return null;
  if (p.status !== 'pending') return p.redirect ?? null;

  const redirect = new URL(p.params.redirectUri);
  const next: PendingApproval = { ...p };
  if (approve) {
    const code = randomHex(24);
    const rec: StoredAuthCode = {
      consentVersion: p.consentVersion,
      clientId: p.clientId,
      codeChallenge: p.params.codeChallenge,
      redirectUri: p.params.redirectUri,
      redirectDefaulted: p.params.redirectDefaulted,
      scopes: p.params.scopes,
      resource: p.params.resource,
      expiresAt: Date.now() + CODE_TTL_MS,
    };
    void store.set(codeKey() + code, rec);
    redirect.searchParams.set('code', code);
    next.status = 'approved';
  } else {
    redirect.searchParams.set('error', 'access_denied');
    next.status = 'denied';
  }
  if (p.params.state) redirect.searchParams.set('state', p.params.state);
  next.redirect = redirect.toString();
  void store.set(pendingKey() + id, next);
  broadcastApprovalsChanged();
  return next.redirect;
}

// ── token exchange ───────────────────────────────────────────────────────────

export class OAuthGrantError extends Error {
  constructor(
    readonly code: 'invalid_grant' | 'invalid_request',
    message: string,
  ) {
    super(message);
  }
}

/**
 * Redeems an authorization code (PKCE S256 verified here) for an access token.
 * Returns the token response body.
 */
export async function exchangeAuthorizationCode(
  client: OAuthClientInformationFull,
  code: string,
  codeVerifier: string,
  redirectUri?: string,
): Promise<{
  access_token: string;
  token_type: 'bearer';
  expires_in: number;
  scope?: string;
}> {
  const rec = store.get(codeKey() + code) as StoredAuthCode | undefined;
  if (
    !rec ||
    !hasLocalConsent(rec, rec.consentVersion) ||
    rec.scopes.includes('domains:spend') ||
    rec.clientId !== client.client_id ||
    rec.expiresAt < Date.now()
  ) {
    throw new OAuthGrantError(
      'invalid_grant',
      'Invalid or expired authorization code',
    );
  }
  if (
    redirectUri === undefined
      ? !rec.redirectDefaulted
      : redirectUri !== rec.redirectUri
  ) {
    throw new OAuthGrantError('invalid_grant', 'redirect_uri mismatch');
  }
  if (!(await verifyPkce(codeVerifier, rec.codeChallenge))) {
    throw new OAuthGrantError(
      'invalid_grant',
      'code_verifier does not match the challenge',
    );
  }
  // PKCE verification yields; consume in the backing store, not stale memory.
  const consumed = (await store.take(codeKey() + code)) as
    StoredAuthCode | undefined;
  if (
    !consumed ||
    consumed.clientId !== rec.clientId ||
    consumed.consentVersion !== rec.consentVersion ||
    JSON.stringify(consumed.scopes) !== JSON.stringify(rec.scopes) ||
    consumed.codeChallenge !== rec.codeChallenge ||
    consumed.expiresAt < Date.now()
  ) {
    throw new OAuthGrantError(
      'invalid_grant',
      'Invalid or expired authorization code',
    );
  }

  const accessToken = randomHex(32);
  const lifetime = mcpGrantLifetimeSeconds(rec.scopes);
  const token: StoredToken = {
    consentVersion: rec.consentVersion,
    clientId: client.client_id,
    clientName: client.client_name ?? client.client_id,
    scopes: rec.scopes,
    resource: rec.resource,
    pairedAt: Date.now(),
    expiresAt: nowSec() + lifetime,
  };
  void store.set(prefix + (await mcpTokenKey(accessToken)), token);
  // Also covers "the paired-client list changed" so an open settings page
  // refreshes without a reload.
  broadcastApprovalsChanged();

  return {
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: lifetime,
    scope: rec.scopes.join(' ') || undefined,
  };
}

/** Looks a bearer token up. Null if unknown or expired. */
export async function verifyAccessToken(
  token: string,
): Promise<AuthInfo | null> {
  const rec = store.get(prefix + (await mcpTokenKey(token))) as
    StoredToken | undefined;
  if (!rec || !activeToken(rec)) return null;
  return {
    token,
    clientId: rec.clientId,
    scopes: rec.scopes,
    expiresAt: effectiveMcpExpiry(rec),
    extra: { clientName: rec.clientName, pairedAt: rec.pairedAt },
    ...(rec.resource ? { resource: new URL(rec.resource) } : {}),
  };
}

/** Revokes one token (RFC 7009); unknown tokens are a no-op, per the RFC. */
export async function revokeToken(
  client: OAuthClientInformationFull,
  token: string,
): Promise<void> {
  const key = prefix + (await mcpTokenKey(token));
  const rec = store.get(key) as StoredToken | undefined;
  if (rec && rec.clientId === client.client_id) {
    await store.delete(key);
    broadcastApprovalsChanged();
  }
}

// ── paired clients ───────────────────────────────────────────────────────────

/** Distinct paired clients (by client id), most recent first. */
export function listMcpClients(): McpClient[] {
  const byClient = new Map<string, McpClient>();
  for (const [, t] of entries<StoredToken>(tokenKey())) {
    if (!activeToken(t)) continue;
    const existing = byClient.get(t.clientId);
    if (!existing || t.pairedAt > existing.pairedAt) {
      byClient.set(t.clientId, {
        clientId: t.clientId,
        clientName: t.clientName,
        pairedAt: t.pairedAt,
      });
    }
  }
  return [...byClient.values()].sort((a, b) => b.pairedAt - a.pairedAt);
}

/** Whether any client is paired (an upgrade hint for the MCP default). */
export function hasPairedClients(): boolean {
  return entries<StoredToken>(tokenKey()).some(([, token]) =>
    activeToken(token),
  );
}

/** Revokes every token issued to a client, un-pairing it. */
export async function revokeMcpClient(clientId: string): Promise<void> {
  for (const [hash, t] of entries<StoredToken>(tokenKey())) {
    if (t.clientId === clientId) await store.delete(tokenKey() + hash);
  }
  await store.delete(CLIENT + clientId);
  broadcastApprovalsChanged();
}
