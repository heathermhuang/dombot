import { createRegistrar, type Registrar } from '@aoxborrow/registrar-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMcpRoutes } from '../core/mcp/routes';
import { MemoryDocStore } from '../core/storage/doc-store';
import {
  configureStore,
  flushWrites,
  hydrateStores,
} from '../core/storage/namespace';
import {
  saveRegistrarCredentials,
  configureRegistrarFactory,
} from '../core/services/registrars';
import { updateSettings } from '../core/services/settings';

const origin = 'https://bounded-mcp.example';
let app: ReturnType<typeof createMcpRoutes>;
let store: MemoryDocStore;
const availability = vi.fn<Registrar['checkAvailability']>(async () => [
  { domainName: 'controlled-0.example', available: true },
]);
const pricing = vi.fn<Registrar['getPricing']>(async () => ({
  tld: 'example',
  currency: 'EUR',
  registration: 12,
}));
beforeEach(async () => {
  store = new MemoryDocStore();
  configureStore(store);
  await hydrateStores();
  updateSettings({ mcpEnabled: true });
  await saveRegistrarCredentials('gandi', { apiKey: 'synthetic-key' });
  const provider = createRegistrar('gandi', { apiKey: 'synthetic-key' });
  provider.checkAvailability = availability;
  provider.getPricing = pricing;
  configureRegistrarFactory(() => provider);
  availability.mockClear();
  pricing.mockClear();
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
  await flushWrites();
  configureRegistrarFactory(null);
});
async function rpc(method: string, params?: unknown) {
  const r = await app.request(origin + '/mcp', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer controlled',
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  expect(r.status).toBe(200);
  return r.json();
}
const domains = (n: number) =>
  Array.from({ length: n }, (_, i) => `controlled-${i}.example`);
describe('availability input bounds before registrar calls', () => {
  it('advertises the batch limit in MCP tool discovery', async () => {
    const listed = await rpc('tools/list');
    const tool = listed.result.tools.find(
      (t: { name: string }) => t.name === 'registrar_check_availability',
    );
    expect(tool.inputSchema.properties.domains.maxItems).toBe(100);
  });
  it('permits exactly 100 names in one bounded provider invocation', async () => {
    const requested = domains(100);
    const r = await rpc('tools/call', {
      name: 'registrar_check_availability',
      arguments: { registrar: 'gandi', domains: requested },
    });
    expect(r.error).toBeUndefined();
    expect(r.result.isError).not.toBe(true);
    expect(JSON.parse(r.result.content[0].text)).toEqual([
      { domainName: 'controlled-0.example', available: true },
    ]);
    expect(availability).toHaveBeenCalledExactlyOnceWith(requested, undefined);
  });
  it('rejects 101 names without invoking a provider', async () => {
    const r = await rpc('tools/call', {
      name: 'registrar_check_availability',
      arguments: { registrar: 'gandi', domains: domains(101) },
    });
    expect(r.error?.message ?? r.result?.content?.[0]?.text).toMatch(/100/);
    expect(availability).not.toHaveBeenCalled();
  });
  it('keeps the existing nonempty requirement', async () => {
    const r = await rpc('tools/call', {
      name: 'registrar_check_availability',
      arguments: { registrar: 'gandi', domains: [] },
    });
    expect(r.error ?? r.result?.isError).toBeTruthy();
    expect(availability).not.toHaveBeenCalled();
  });
});
it('returns the raw registrar pricing shape for an active connection', async () => {
  const r = await rpc('tools/call', {
    name: 'registrar_pricing',
    arguments: { registrar: 'gandi', tld: 'example' },
  });
  expect(r.error).toBeUndefined();
  expect(r.result.isError).not.toBe(true);
  expect(JSON.parse(r.result.content[0].text)).toEqual({
    tld: 'example',
    currency: 'EUR',
    registration: 12,
  });
});
it.each([
  ['registrar_check_availability', { domains: domains(1) }],
  ['registrar_pricing', { tld: 'example' }],
] as const)('admits %s against committed enablement', async (name, args) => {
  // Another isolate changes the durable state during this request's hydrated view.
  await store.put('registrars', 'disabled', ['gandi']);
  const r = await rpc('tools/call', {
    name,
    arguments: { registrar: 'gandi', ...args },
  });
  expect(r.error?.message ?? r.result?.content?.[0]?.text).toMatch(
    /disabled.*No operation was sent/,
  );
  expect(availability).not.toHaveBeenCalled();
  expect(pricing).not.toHaveBeenCalled();
});

it('rejects a late availability result after the provider connection is disabled', async () => {
  availability.mockImplementationOnce(async () => {
    await store.put('registrars', 'disabled', ['gandi']);
    return [{ domainName: 'controlled-0.example', available: true }];
  });
  const r = await rpc('tools/call', {
    name: 'registrar_check_availability',
    arguments: { registrar: 'gandi', domains: domains(1) },
  });
  expect(r.result.isError).toBe(true);
  expect(r.result.content[0].text).toMatch(/connection changed while reading/);
  expect(r.result.content[0].text).not.toContain('controlled-0.example');
  expect(availability).toHaveBeenCalledTimes(1);
});
