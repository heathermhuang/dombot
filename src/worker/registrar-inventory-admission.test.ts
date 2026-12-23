import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMcpRoutes } from '../core/mcp/routes';
import { MemoryDocStore } from '../core/storage/doc-store';
import {
  configureStore,
  flushWrites,
  hydrateStores,
} from '../core/storage/namespace';
import {
  resetRegistrarClients,
  saveRegistrarCredentials,
} from '../core/services/registrars';
import { updateSettings } from '../core/services/settings';

const origin = 'https://control-admission.example';
const domain = 'fixture.example';
let store: MemoryDocStore;
let app: ReturnType<typeof createMcpRoutes>;

beforeEach(async () => {
  store = new MemoryDocStore();
  configureStore(store);
  await hydrateStores();
  resetRegistrarClients();
  updateSettings({ mcpEnabled: true });
  await saveRegistrarCredentials('gandi', { apiKey: 'synthetic-key' });
  app = createMcpRoutes({
    version: 'controlled',
    enforceScopes: true,
    verifyStaticToken: (token) => ({
      token,
      clientId: 'controlled',
      scopes: ['portfolio:read', 'portfolio:sync'],
      resource: new URL(origin + '/mcp'),
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    }),
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  resetRegistrarClients();
  await flushWrites();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const response = await app.request(origin + '/mcp', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer controlled',
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: { registrar: 'gandi', domain, ...args } },
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json<{
    result: { isError?: boolean; content: { text: string }[] };
  }>();
  return {
    error: body.result.isError === true,
    text: body.result.content[0].text,
  };
}

const providerDomain = {
  fqdn: domain,
  dates: {
    created_at: '2024-01-01T00:00:00Z',
    registry_ends_at: '2030-01-01T00:00:00Z',
  },
};

it.each(['before dispatch', 'between pages'] as const)(
  'rejects live inventory when the selected account is disabled %s',
  async (stage) => {
    const fetch = vi.fn(async (input: string | URL) => {
      const url = new URL(input);
      expect(url.pathname).toBe('/v5/domain/domains');
      expect(url.searchParams.get('page')).toBe('1');
      await store.put('registrars', 'disabled', ['gandi']);
      // Gandi's one-thousand-record page forces an attempted second page.
      return Response.json(Array.from({ length: 1000 }, () => providerDomain));
    });
    vi.stubGlobal('fetch', fetch);
    if (stage === 'before dispatch')
      await store.put('registrars', 'disabled', ['gandi']);
    const result = await call('registrar_domains', { accountId: 'gandi' });
    expect(result).toMatchObject({
      error: true,
      text: expect.stringMatching(
        stage === 'before dispatch'
          ? /disabled.*No operation was sent/
          : /connection changed while reading/,
      ),
    });
    expect(fetch).toHaveBeenCalledTimes(stage === 'before dispatch' ? 0 : 1);
    expect(await store.list('registrar-domains')).toEqual({});
  },
);

it('returns the selected account and qualified provider inventory without publishing a portfolio', async () => {
  vi.stubGlobal('fetch', async (input: string | URL) => {
    const url = new URL(input);
    if (url.hostname === 'api.gandi.net') {
      expect(url.pathname).toBe('/v5/domain/domains');
      return Response.json([
        {
          ...providerDomain,
          dates: {
            ...providerDomain.dates,
            created_at: '2099-01-01T00:00:00Z',
          },
        },
      ]);
    }
    // This fixture never publishes exact registry evidence for the name.
    return Response.json({ services: [] });
  });
  const result = await call('registrar_domains', { accountId: 'gandi' });
  expect(result.error).toBe(false);
  expect(JSON.parse(result.text)).toMatchObject([
    {
      domainName: domain,
      registrar: 'gandi',
      accountId: 'gandi',
      accountLabel: 'Default',
      createdDate: null,
      createdDateIssue: 'future',
      expirationDate: '2030-01-01T00:00:00.000Z',
    },
  ]);
  expect(await store.list('registrar-domains')).toEqual({});
});

it.each([
  ['domain_get', 'domain', 'ns1.hidden.fixture.example'],
  ['domain_nameservers_get', 'nameservers', 'ns1.hidden.fixture.example'],
] as const)(
  'rejects a revoked raw fallback in %s',
  async (tool, fallbackKind, hidden) => {
    const calls = { domain: 0, nameservers: 0 };
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = new URL(input);
      if (url.hostname !== 'api.gandi.net') return Response.json({ Status: 3 });
      const kind = url.pathname.endsWith('/nameservers')
        ? 'nameservers'
        : 'domain';
      calls[kind]++;
      if (calls[kind] === 1) {
        return kind === 'nameservers'
          ? Response.json([])
          : new Response(null, { status: 404 });
      }
      expect(kind).toBe(fallbackKind);
      await store.put('registrars', 'disabled', ['gandi']);
      return kind === 'nameservers'
        ? Response.json([hidden])
        : Response.json({ ...providerDomain, nameservers: [hidden] });
    });
    const result = await call(tool, { accountId: 'gandi', refresh: true });
    expect(result).toMatchObject({
      error: true,
      text: expect.stringMatching(/connection changed while reading/),
    });
    expect(result.text).not.toContain(hidden);
    expect(calls[fallbackKind]).toBe(2);
    expect(await store.list('registrar-details')).toEqual({});
  },
);

it.each(['before dispatch', 'during reply'] as const)(
  'rejects the MCP registrar diagnostic when disabled %s',
  async (stage) => {
    const fetch = vi.fn(async () => {
      await store.put('registrars', 'disabled', ['gandi']);
      return Response.json([]);
    });
    vi.stubGlobal('fetch', fetch);
    if (stage === 'before dispatch')
      await store.put('registrars', 'disabled', ['gandi']);
    const result = await call('registrar_test', { accountId: 'gandi' });
    expect(result).toMatchObject({
      error: true,
      text: expect.stringMatching(
        stage === 'before dispatch'
          ? /disabled.*No operation was sent/
          : /connection changed while reading/i,
      ),
    });
    expect(fetch).toHaveBeenCalledTimes(stage === 'before dispatch' ? 0 : 1);
  },
);
