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

const origin = 'https://spend-admission.example';
const domain = 'fixture.ai';
const credentials = { username: 'fixture', apiToken: 'synthetic-key' };
const registrationInput = {
  contacts: {
    registrant: {
      firstName: 'Test',
      lastName: 'Fixture',
      email: 'test@fixture.example',
      phone: '+1.5551234567',
      address1: 'Test',
      city: 'Test',
      state: 'CA',
      postalCode: '12345',
      country: 'US',
    },
  },
};
let store: MemoryDocStore;
let app: ReturnType<typeof createMcpRoutes>;

beforeEach(async () => {
  store = new MemoryDocStore();
  configureStore(store);
  await hydrateStores();
  resetRegistrarClients();
  updateSettings({ mcpEnabled: true });
  await saveRegistrarCredentials('namecom', credentials);
  app = createMcpRoutes({
    version: 'controlled',
    enforceScopes: true,
    verifyStaticToken: (token) => ({
      token,
      clientId: 'controlled',
      scopes: ['domains:spend'],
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

async function submit(operation: 'registration' | 'transfer' | 'renewal') {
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
      params: {
        name:
          operation === 'registration'
            ? 'registrar_register_domain'
            : operation === 'transfer'
              ? 'registrar_transfer_domain'
              : 'domain_renew',
        arguments: {
          registrar: 'namecom',
          accountId: 'namecom',
          domain,
          ...(operation === 'renewal'
            ? { years: 1 }
            : {
                input:
                  operation === 'registration'
                    ? registrationInput
                    : { authCode: 'synthetic-code' },
              }),
        },
      },
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json<{
    result: { isError?: boolean; content: { text: string }[] };
  }>();
  return body.result;
}

it.each([
  ['registration', 'disabled before invocation'],
  ['transfer', 'disabled before invocation'],
  ['registration', 'disabled after preflight'],
  ['transfer', 'rotated after preflight'],
  ['renewal', 'disabled after preflight'],
  ['registration', 'accepted after disable'],
  ['transfer', 'accepted after disable'],
  ['renewal', 'accepted after disable'],
  ['registration', 'unknown'],
  ['transfer', 'unknown'],
  ['registration', 'inventory write failed'],
] as const)('handles %s with %s', async (operation, scenario) => {
  const sends: string[] = [];
  const expectedWrite =
    operation === 'registration'
      ? '/core/v1/domains'
      : operation === 'transfer'
        ? '/core/v1/transfers'
        : '/core/v1/domains/fixture.ai:renew';
  let priceReads = 0;
  let inventoryReads = 0;
  const disable = () => store.put('registrars', 'disabled', ['namecom']);

  if (scenario === 'inventory write failed') {
    const put = store.put.bind(store);
    vi.spyOn(store, 'put').mockImplementation(async (ns, key, value) => {
      if (ns === 'registrar-domains')
        throw new Error('Synthetic inventory write failed');
      await put(ns, key, value);
    });
  }

  vi.stubGlobal(
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === 'string' || input instanceof URL ? input : input.url,
      );
      expect(url.hostname).toBe('api.name.com');
      if (url.pathname === '/core/v1/domains:checkAvailability') {
        return Response.json({
          results: [{ domainName: domain, purchasable: true }],
        });
      }
      if (url.pathname === '/core/v1/domains/fixture.ai:getPricing') {
        priceReads++;
        if (scenario === 'disabled after preflight') await disable();
        if (scenario === 'rotated after preflight')
          await saveRegistrarCredentials('namecom', {
            ...credentials,
            apiToken: 'replacement',
          });
        return Response.json({
          purchasePrice: 18,
          renewalPrice: 80,
          transferPrice: 21,
        });
      }
      if (init?.method === 'POST') {
        expect(url.pathname).toBe(expectedWrite);
        sends.push(url.pathname);
        if (scenario === 'accepted after disable') await disable();
        if (scenario === 'unknown')
          return new Response('Unavailable', { status: 503 });
        return Response.json({
          order: 123,
          [operation === 'transfer' ? 'transfer' : 'domain']: {
            domainName: domain,
          },
        });
      }
      expect(url.pathname).toBe('/core/v1/domains');
      inventoryReads++;
      return Response.json({
        domains: [
          {
            domainName: domain,
            createDate: '2024-01-01T00:00:00Z',
            expireDate: '2030-01-01T00:00:00Z',
          },
        ],
      });
    },
  );
  if (scenario === 'disabled before invocation') await disable();

  const result = await submit(operation);
  const body = result.content[0].text;
  if (
    scenario.endsWith('preflight') ||
    scenario === 'disabled before invocation'
  ) {
    if (operation === 'renewal')
      expect(JSON.parse(body)).toMatchObject({
        success: false,
        status: 'failed',
      });
    else expect(result.isError).toBe(true);
    expect(body).toMatch(
      scenario === 'disabled before invocation'
        ? /No operation was sent/
        : /No further registrar request was sent/,
    );
    expect(sends).toEqual([]);
    expect(priceReads).toBe(scenario === 'disabled before invocation' ? 0 : 1);
    expect(inventoryReads).toBe(0);
    return;
  }

  expect(result.isError).not.toBe(true);
  expect(sends).toEqual([expectedWrite]);
  const receipt = JSON.parse(body);
  if (scenario === 'unknown') {
    expect(receipt).toMatchObject({
      success: false,
      message: expect.stringMatching(/outcome unknown/i),
    });
    expect(inventoryReads).toBe(0);
  } else {
    expect(receipt).toMatchObject({
      success: true,
      message: expect.stringContaining('order 123'),
    });
    expect(inventoryReads).toBe(scenario === 'inventory write failed' ? 1 : 0);
    expect(await store.get('registrar-domains', 'namecom')).toBeNull();
  }
});
