import { verifyPkce } from '../../shared/pkce';
import { legacyTokenEntry, mcpTokenKey } from './storage-contract';
import { MCP_NAMESPACE } from '../storage/names';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryDocStore } from '../storage/doc-store';
import {
  configureStore,
  flushWrites,
  hydrateStores,
} from '../storage/namespace';
import { onCoreEvent } from '../events';
import {
  authenticateClient,
  createPendingApproval,
  exchangeAuthorizationCode,
  getApprovalStatus,
  getClient,
  hasPairedClients,
  listMcpClients,
  listPendingApprovals,
  pruneStale,
  registerClient,
  resolvePending,
  revokeMcpClient,
  revokeToken,
  verifyAccessToken,
} from './oauth';

let store: MemoryDocStore;
beforeEach(async () => {
  store = new MemoryDocStore();
  configureStore(store);
  await hydrateStores();
});

/** base64url(sha256(verifier)) — what a client sends as code_challenge. */
async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier),
  );
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

const REDIRECT = 'http://localhost:9999/callback';

function publicClient(name = 'Test Client') {
  return registerClient({
    client_name: name,
    redirect_uris: [REDIRECT],
    token_endpoint_auth_method: 'none',
  });
}

describe('registration', () => {
  it('redeems one code only once when requests race during PKCE verification', async () => {
    const client = await publicClient();
    const verifier = 'concurrent-pkce-verifier-with-more-than-43-characters';
    const pending = createPendingApproval(client, {
      redirectUri: REDIRECT,
      scopes: ['portfolio'],
      codeChallenge: await challengeFor(verifier),
    });
    const code = new URL(resolvePending(pending.id, true)!).searchParams.get(
      'code',
    )!;
    const results = await Promise.allSettled([
      exchangeAuthorizationCode(client, code, verifier, REDIRECT),
      exchangeAuthorizationCode(client, code, verifier, REDIRECT),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });
  it('issues an id (and no secret) to a public client', async () => {
    const c = await publicClient();
    expect(c.client_id).toMatch(/[0-9a-f-]{36}/);
    expect(c.client_secret).toBeUndefined();
    expect(getClient(c.client_id)?.client_name).toBe('Test Client');
    expect((await authenticateClient(c.client_id, undefined))?.client_id).toBe(
      c.client_id,
    );
  });

  it('issues a secret to a confidential client and demands it back', async () => {
    const c = await registerClient({ redirect_uris: [REDIRECT] });
    expect(c.client_secret).toMatch(/^[0-9a-f]{64}$/);
    expect(await authenticateClient(c.client_id, undefined)).toBeNull();
    expect(await authenticateClient(c.client_id, 'nope')).toBeNull();
    expect(
      await authenticateClient(c.client_id, c.client_secret),
    ).not.toBeNull();
    expect(await authenticateClient('missing', undefined)).toBeNull();
  });

  it('forgets registrations that never paired, keeps paired ones', async () => {
    const stale = await publicClient('stale');
    const kept = await publicClient('kept');
    // Pair `kept` so it survives.
    const p = createPendingApproval(kept, {
      scopes: [],
      redirectUri: REDIRECT,
      codeChallenge: await challengeFor('v'),
    });
    const code = new URL(resolvePending(p.id, true)!).searchParams.get('code')!;
    await exchangeAuthorizationCode(kept, code, 'v', REDIRECT);
    pruneStale(Date.now() + 2 * 60 * 60 * 1000);
    expect(getClient(stale.client_id)).toBeUndefined();
    expect(getClient(kept.client_id)).toBeDefined();
  });
});

describe('approval → code → token', () => {
  it('walks the whole flow and persists the pairing by token hash', async () => {
    const changed = vi.fn();
    onCoreEvent('approvalsChanged', changed);
    const client = await publicClient();
    const verifier = 'a-long-enough-verifier-string-for-pkce';
    const p = createPendingApproval(client, {
      state: 'xyz',
      scopes: ['portfolio'],
      redirectUri: REDIRECT,
      codeChallenge: await challengeFor(verifier),
    });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(p.displayCode).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(listPendingApprovals()).toEqual([
      expect.objectContaining({
        id: p.id,
        clientName: 'Test Client',
        redirectUri: REDIRECT,
      }),
    ]);
    expect(getApprovalStatus(p.id)).toEqual({
      status: 'pending',
      redirect: undefined,
    });

    const redirect = resolvePending(p.id, true)!;
    const url = new URL(redirect);
    expect(url.origin + url.pathname).toBe(REDIRECT);
    expect(url.searchParams.get('state')).toBe('xyz');
    const code = url.searchParams.get('code')!;
    expect(code).toMatch(/^[0-9a-f]{48}$/);
    expect(getApprovalStatus(p.id)).toEqual({ status: 'approved', redirect });
    expect(listPendingApprovals()).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(2);
    // Deciding twice is idempotent.
    expect(resolvePending(p.id, false)).toBe(redirect);

    // Wrong verifier / wrong client / reuse all fail.
    await expect(
      exchangeAuthorizationCode(client, code, 'wrong', REDIRECT),
    ).rejects.toThrow(/code_verifier/);
    const other = await publicClient('other');
    await expect(
      exchangeAuthorizationCode(other, code, verifier, REDIRECT),
    ).rejects.toThrow(/Invalid or expired/);
    await expect(
      exchangeAuthorizationCode(client, code, verifier, 'http://x/'),
    ).rejects.toThrow(/redirect_uri/);

    const tokens = await exchangeAuthorizationCode(
      client,
      code,
      verifier,
      REDIRECT,
    );
    expect(tokens.token_type).toBe('bearer');
    expect(tokens.scope).toBe('portfolio');
    await expect(
      exchangeAuthorizationCode(client, code, verifier, REDIRECT),
    ).rejects.toThrow(/Invalid or expired/);

    const info = await verifyAccessToken(tokens.access_token);
    expect(info?.clientId).toBe(client.client_id);
    expect(info?.extra?.clientName).toBe('Test Client');
    expect(await verifyAccessToken('nope')).toBeNull();

    // The store holds the hash, never the token.
    await flushWrites();
    const raw = await store.list(MCP_NAMESPACE);
    expect(Object.keys(raw)).toContain(await mcpTokenKey(tokens.access_token));
    expect(JSON.stringify(raw)).not.toContain(tokens.access_token);

    expect(hasPairedClients()).toBe(true);
    expect(listMcpClients()).toEqual([
      expect.objectContaining({
        clientId: client.client_id,
        clientName: 'Test Client',
      }),
    ]);

    // Revoke by client un-pairs; verify fails after.
    await revokeMcpClient(client.client_id);
    expect(await verifyAccessToken(tokens.access_token)).toBeNull();
    expect(listMcpClients()).toEqual([]);
    expect(hasPairedClients()).toBe(false);
  });

  it('denial redirects with access_denied and mints no code', async () => {
    const client = await publicClient();
    const p = createPendingApproval(client, {
      scopes: [],
      redirectUri: REDIRECT,
      codeChallenge: 'c',
    });
    const url = new URL(resolvePending(p.id, false)!);
    expect(url.searchParams.get('error')).toBe('access_denied');
    expect(url.searchParams.get('code')).toBeNull();
    expect(getApprovalStatus(p.id).status).toBe('denied');
  });

  it('expires codes and pending approvals', async () => {
    const client = await publicClient();
    const p = createPendingApproval(client, {
      scopes: [],
      redirectUri: REDIRECT,
      codeChallenge: await challengeFor('v'),
    });
    const code = new URL(resolvePending(p.id, true)!).searchParams.get('code')!;
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.now() + 6 * 60 * 1000);
      await expect(
        exchangeAuthorizationCode(client, code, 'v', REDIRECT),
      ).rejects.toThrow(/expired/);
      vi.setSystemTime(Date.now() + 5 * 60 * 1000);
      expect(getApprovalStatus(p.id).status).toBe('unknown');
    } finally {
      vi.useRealTimers();
    }
    expect(getApprovalStatus('nope').status).toBe('unknown');
  });

  it('revokeToken only honors the issuing client', async () => {
    const client = await publicClient();
    const p = createPendingApproval(client, {
      scopes: [],
      redirectUri: REDIRECT,
      codeChallenge: await challengeFor('v'),
    });
    const code = new URL(resolvePending(p.id, true)!).searchParams.get('code')!;
    const { access_token } = await exchangeAuthorizationCode(
      client,
      code,
      'v',
      REDIRECT,
    );
    await revokeToken(await publicClient('other'), access_token);
    expect(await verifyAccessToken(access_token)).not.toBeNull();
    await revokeToken(client, access_token);
    expect(await verifyAccessToken(access_token)).toBeNull();
  });
});

describe('pending approvals are bounded', () => {
  const params = (n: number) => ({
    scopes: [],
    redirectUri: REDIRECT,
    codeChallenge: `c${n}`,
  });

  it('keeps one per client — the newest', async () => {
    const client = await publicClient();
    const first = createPendingApproval(client, params(1));
    const second = createPendingApproval(client, params(2));
    expect(listPendingApprovals().map((p) => p.id)).toEqual([second.id]);
    expect(getApprovalStatus(first.id)).toEqual({ status: 'unknown' });
  });

  it('drops the oldest past the cap', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      ids.push(
        createPendingApproval(await publicClient(`c${i}`), params(i)).id,
      );
    }
    const open = listPendingApprovals().map((p) => p.id);
    expect(open).toHaveLength(10);
    expect(open).toEqual(ids.slice(2));
  });
});

describe('helpers', () => {
  it('verifies PKCE S256', async () => {
    expect(await verifyPkce('abc', await challengeFor('abc'))).toBe(true);
    expect(await verifyPkce('abd', await challengeFor('abc'))).toBe(false);
  });

  it('rejects legacy desktop pairings even after a backup import', async () => {
    const { key, value } = await legacyTokenEntry({
      token: 'legacy-token',
      clientId: 'c1',
      scopes: ['portfolio'],
      expiresAt: 4_000_000_000,
      extra: { clientName: 'Old Client', pairedAt: 123 },
    });
    expect(key).toBe(
      'token:8b7d507cddc8d8950f283613360e85abbfcc4d245494ee90b1e6d1585bd2f37b',
    );
    expect(value).toEqual({
      clientId: 'c1',
      clientName: 'Old Client',
      scopes: ['portfolio'],
      pairedAt: 123,
      expiresAt: 4_000_000_000,
    });
    await store.put(MCP_NAMESPACE, key, value);
    await hydrateStores();
    expect(await verifyAccessToken('legacy-token')).toBeNull();
    expect(listMcpClients()).toEqual([]);
  });
});

it('returns a confidential secret once, persists only a verifier and enforces expiry', async () => {
  const issued = await registerClient({ redirect_uris: [REDIRECT] });
  await flushWrites();
  const raw = await store.get(MCP_NAMESPACE, 'client:' + issued.client_id);
  expect(JSON.stringify(raw).includes(issued.client_secret!)).toBe(false);
  expect(issued.client_secret_expires_at! > Date.now() / 1000).toBe(true);
  await hydrateStores();
  expect(
    Boolean(await authenticateClient(issued.client_id, issued.client_secret)),
  ).toBe(true);
  vi.useFakeTimers();
  try {
    vi.setSystemTime(issued.client_secret_expires_at! * 1000);
    expect(
      Boolean(await authenticateClient(issued.client_id, issued.client_secret)),
    ).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
it('upgrades existing confidential records without invalidating the client', async () => {
  const { runMigrations } = await import('../storage/migrations');
  const client_id = crypto.randomUUID(),
    client_secret = crypto.randomUUID();
  await store.put('meta', 'schemaVersion', 5);
  await store.put(MCP_NAMESPACE, 'client:' + client_id, {
    client_id,
    client_secret,
    client_secret_expires_at: 0,
    redirect_uris: [REDIRECT],
    registeredAt: Date.now(),
  });
  await runMigrations(store, store);
  await hydrateStores();
  expect(
    JSON.stringify(await store.list(MCP_NAMESPACE)).includes(client_secret),
  ).toBe(false);
  expect(Boolean(await authenticateClient(client_id, client_secret))).toBe(
    true,
  );
  expect(Boolean(await authenticateClient(client_id, undefined))).toBe(false);
});

it('fails closed for a legacy client reader and keeps verifiers out of protocol metadata', async () => {
  const issued = await registerClient({ redirect_uris: [REDIRECT] });
  const raw = (await store.get(
    MCP_NAMESPACE,
    'client:' + issued.client_id,
  )) as Record<string, unknown>;
  // Schema 5 only checks authentication when the field is truthy and
  // compares it directly with a submitted string. A verifier must not match.
  expect(
    Boolean(raw.client_secret) && typeof raw.client_secret !== 'string',
  ).toBe(true);
  expect(getClient(issued.client_id)).not.toHaveProperty('client_secret');
  expect(getClient(issued.client_id)).not.toHaveProperty('secretHash');
});

it('isolates managed grants and in-flight approvals by the signed generation across hydration', async () => {
  const oauth = await import('./oauth');
  const verifier = 'synthetic-code-verifier-with-more-than-43-characters';
  const params = {
    redirectUri: REDIRECT,
    scopes: ['portfolio:read'],
    codeChallenge: await challengeFor(verifier),
  };
  const client = await publicClient();
  const issue = () =>
    new URL(
      resolvePending(createPendingApproval(client, params).id, true)!,
    ).searchParams.get('code')!;
  const exchange = (code: string) =>
    exchangeAuthorizationCode(client, code, verifier, REDIRECT);
  const legacy = await exchange(issue());
  try {
    oauth.configureMcpGeneration(1);
    expect(await verifyAccessToken(legacy.access_token)).toBeNull();
    const token = await exchange(issue());
    const code = issue();
    const pending = createPendingApproval(client, params);
    await flushWrites();
    await hydrateStores();
    expect(await verifyAccessToken(token.access_token)).not.toBeNull();
    oauth.configureMcpGeneration(2);
    expect(await verifyAccessToken(token.access_token)).toBeNull();
    expect(listMcpClients()).toEqual([]);
    expect(listPendingApprovals()).toEqual([]);
    expect(resolvePending(pending.id, true)).toBeNull();
    await expect(exchange(code)).rejects.toThrow(/authorization code/i);
    expect(
      await verifyAccessToken((await exchange(issue())).access_token),
    ).not.toBeNull();
  } finally {
    oauth.configureMcpGeneration(undefined);
  }
});

describe('tenant consent policy versions', () => {
  async function makeLegacy(key: string) {
    await flushWrites();
    const original = (await store.get(MCP_NAMESPACE, key)) as Record<
      string,
      unknown
    >;
    const legacy = { ...original };
    delete legacy.consentVersion;
    await store.put(MCP_NAMESPACE, key, legacy);
    await hydrateStores();
  }
  it.each(['domains:write', 'domains:spend', 'portfolio:sync'])(
    'refuses legacy elevated %s tokens and codes',
    async (permission) => {
      const client = await publicClient();
      const params = {
        scopes: ['portfolio:read', permission],
        redirectUri: REDIRECT,
        resource: 'https://tenant.example/mcp',
        codeChallenge: await challengeFor('v'),
      };
      const pending = createPendingApproval(client, params);
      const code = new URL(resolvePending(pending.id, true)!).searchParams.get(
        'code',
      )!;
      await makeLegacy('code:' + code);
      await expect(
        exchangeAuthorizationCode(client, code, 'v', REDIRECT),
      ).rejects.toMatchObject({ code: 'invalid_grant' });
      const key = await mcpTokenKey('old');
      await store.put(MCP_NAMESPACE, key, {
        clientId: client.client_id,
        clientName: 'legacy',
        scopes: params.scopes,
        resource: params.resource,
        pairedAt: Date.now(),
        expiresAt: Math.floor(Date.now() / 1000) + 60,
      });
      await hydrateStores();
      expect(await verifyAccessToken('old')).toBeNull();
    },
  );
  it('requires a fresh authorization for old pending writes', async () => {
    const client = await publicClient();
    const pending = createPendingApproval(client, {
      scopes: ['domains:write'],
      resource: 'https://tenant.example/mcp',
      redirectUri: REDIRECT,
      codeChallenge: await challengeFor('v'),
    });
    await makeLegacy('pending:' + pending.id);
    expect(resolvePending(pending.id, true)).toBeNull();
  });
});

it.each([
  ['portfolio:read', 30],
  ['domains:write', 7],
] as const)(
  'caps %s grants and rejects them at the exact deadline',
  async (permission, days) => {
    const client = await publicClient();
    const pending = createPendingApproval(client, {
      scopes: [permission],
      redirectUri: REDIRECT,
      resource: 'https://tenant.example/mcp',
      codeChallenge: await challengeFor('v'),
    });
    const code = new URL(resolvePending(pending.id, true)!).searchParams.get(
      'code',
    )!;
    const grant = await exchangeAuthorizationCode(client, code, 'v', REDIRECT);
    expect(grant.expires_in).toBe(days * 86400);
    const auth = await verifyAccessToken(grant.access_token);
    expect(auth).not.toBeNull();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(auth!.expiresAt! * 1000);
      expect(await verifyAccessToken(grant.access_token)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  },
);

it('caps pre-policy portfolio tokens at 30 days from original pairing', async () => {
  const key = await mcpTokenKey('old-read');
  await store.put(MCP_NAMESPACE, key, {
    scopes: ['portfolio:read'],
    pairedAt: Date.now() - 31 * 86400000,
    resource: 'https://tenant.example/mcp',
    expiresAt: Math.floor(Date.now() / 1000) + 864000,
  });
  await hydrateStores();
  expect(await verifyAccessToken('old-read')).toBeNull();
});

it('refuses a recent unversioned desktop read pairing', async () => {
  await store.put(MCP_NAMESPACE, await mcpTokenKey('legacy-desktop'), {
    resource: 'http://localhost:4123/mcp',
    clientId: 'test',
    scopes: ['portfolio:read'],
    pairedAt: Date.now(),
    expiresAt: Math.floor(Date.now() / 1000) + 600,
  });
  await hydrateStores();
  expect(await verifyAccessToken('legacy-desktop')).toBeNull();
  expect(hasPairedClients()).toBe(false);
});

it('reserves workspace pairing capacity for a client with an active grant', async () => {
  const client = await publicClient('returning');
  const params = {
    redirectUri: REDIRECT,
    scopes: ['portfolio:read'],
    codeChallenge: await challengeFor('v'),
  };
  const code = new URL(
    resolvePending(createPendingApproval(client, params).id, true)!,
  ).searchParams.get('code')!;
  await exchangeAuthorizationCode(client, code, 'v', REDIRECT);
  const returning = createPendingApproval(client, params);
  for (let i = 0; i < 15; i++)
    createPendingApproval(await publicClient('new-' + i), params);
  expect(listPendingApprovals().map((p) => p.id)).toContain(returning.id);
  expect(listPendingApprovals().length).toBeLessThanOrEqual(10);
});
