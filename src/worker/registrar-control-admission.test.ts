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
const dns = [{ type: 'A', name: '@', value: '203.0.113.7' }];
const contact = {
  firstName: 'Test',
  lastName: 'Fixture',
  email: 'contact@fixture.example',
  phone: '+1.5551234567',
  address1: 'Test',
  city: 'Test',
  postalCode: '12345',
  country: 'US',
};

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
      scopes: ['portfolio:read', 'portfolio:sync', 'domains:write'],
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

it.each([
  ['domain_dns_set', { records: dns }],
  ['domain_contacts_set', { contacts: { registrant: contact } }],
] as const)(
  'prevents %s from sending for a durably disabled account',
  async (tool, args) => {
    const fetch = vi.fn(() => {
      throw Error('Unexpected vendor request');
    });
    vi.stubGlobal('fetch', fetch);
    // Change the durable state without replacing this request's hydrated view.
    await store.put('registrars', 'disabled', ['gandi']);
    const result = await call(tool, args);
    expect(result).toMatchObject({
      error: true,
      text: expect.stringMatching(/disabled.*No operation was sent/),
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(await store.list('domain-events')).toEqual({});
  },
);

it.each([
  [
    'domain_dns_get',
    [{ rrset_type: 'A', rrset_name: '@', rrset_values: [dns[0].value] }],
    dns[0].value,
  ],
  [
    'domain_contacts_get',
    {
      owner: {
        given: contact.firstName,
        family: contact.lastName,
        email: contact.email,
      },
    },
    contact.email,
  ],
] as const)(
  'withholds %s when the connection is disabled during the provider read',
  async (tool, body, value) => {
    vi.stubGlobal('fetch', async () => {
      await store.put('registrars', 'disabled', ['gandi']);
      return Response.json(body);
    });
    const result = await call(tool);
    expect(result).toMatchObject({
      error: true,
      text: expect.stringMatching(/connection changed while reading/),
    });
    expect(result.text).not.toContain(value);
  },
);

it('returns the confirmed contacts receipt and records only the submitted roles after disablement', async () => {
  const fetch = vi.fn(async () => {
    await store.put('registrars', 'disabled', ['gandi']);
    return Response.json({});
  });
  vi.stubGlobal('fetch', fetch);
  const result = await call('domain_contacts_set', {
    contacts: { registrant: contact, billing: contact },
  });
  expect(result.error).toBe(false);
  expect(JSON.parse(result.text)).toMatchObject({ success: true });
  expect(fetch).toHaveBeenCalledOnce();
  await flushWrites();
  const events = Object.values(await store.list('domain-events'));
  expect(events).toEqual([
    expect.objectContaining({
      source: 'agent',
      domain,
      setting: 'contacts',
      after: ['registrant', 'billing'],
    }),
  ]);
  expect(JSON.stringify(events)).not.toContain(contact.email);
});

it('records the full DNS replacement only after the provider confirms it', async () => {
  const request = vi.fn(async (...[, init]: Parameters<typeof fetch>) => {
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(String(init?.body))).toMatchObject({
      items: [
        { rrset_name: '@', rrset_type: 'A', rrset_values: [dns[0].value] },
      ],
    });
    return Response.json({});
  });
  vi.stubGlobal('fetch', request);
  const result = await call('domain_dns_set', { records: dns });
  expect(result.error).toBe(false);
  expect(JSON.parse(result.text)).toMatchObject({ success: true });
  expect(request).toHaveBeenCalledOnce();
  await flushWrites();
  expect(Object.values(await store.list('domain-events'))).toEqual([
    expect.objectContaining({
      source: 'agent',
      domain,
      setting: 'dns',
      after: ['A @ 203.0.113.7'],
    }),
  ]);
});

it('preserves one ambiguous DNS reply without recording a completed replacement', async () => {
  const fetch = vi.fn(async () => new Response('Unavailable', { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  const result = await call('domain_dns_set', { records: dns });
  expect(result.error).toBe(false);
  expect(JSON.parse(result.text)).toMatchObject({
    success: false,
    outcome: 'unknown',
  });
  expect(fetch).toHaveBeenCalledOnce();
  expect(await store.list('domain-events')).toEqual({});
});

it.each(['preflight', 'first delete'] as const)(
  'stops a multi-request DNS replacement when disabled during %s',
  async (phase) => {
    await saveRegistrarCredentials('cloudflare', {
      apiToken: 'synthetic-token',
      accountId: '12345678901234567890123456789012',
    });
    const mutations: string[] = [];
    vi.stubGlobal('fetch', async (input: URL | string, init?: RequestInit) => {
      const url = new URL(input);
      expect(url.hostname).toBe('api.cloudflare.com');
      if (url.pathname.endsWith('/zones')) {
        return Response.json({
          success: true,
          result: [{ id: 'zone', name: domain }],
        });
      }
      if (init?.method === 'GET') {
        if (phase === 'preflight')
          await store.put('registrars', 'disabled', ['cloudflare']);
        return Response.json({ success: true, result: [{ id: 'record' }] });
      }
      mutations.push(init?.method ?? '?');
      if (phase === 'first delete')
        await store.put('registrars', 'disabled', ['cloudflare']);
      return Response.json({ success: true });
    });
    const result = await call('domain_dns_set', {
      registrar: 'cloudflare',
      records: dns,
    });
    expect(result).toMatchObject({
      error: true,
      text: expect.stringMatching(/No further registrar request was sent/),
    });
    expect(mutations).toEqual(phase === 'preflight' ? [] : ['DELETE']);
    expect(await store.list('domain-events')).toEqual({});
  },
);
