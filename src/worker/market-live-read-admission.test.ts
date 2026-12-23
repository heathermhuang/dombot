import { afterEach, beforeEach, expect, it } from 'vitest';
import { coreMethods, invoke } from '../core/api';
import { createMcpRoutes } from '../core/mcp/routes';
import { MemoryDocStore } from '../core/storage/doc-store';
import {
  configureStore,
  flushWrites,
  hydrateStores,
} from '../core/storage/namespace';
import { configureProxyTransport } from '../core/services/proxy-transport';
import { saveProxyProfile } from '../core/services/proxies';

const origin = 'https://market-live-read.example';
const id = 'market-fixture';
const old = { url: 'https://old:fixture@1.1.1.1:8080/', egressIp: '1.0.0.1' };
const replacement = {
  url: 'https://new:fixture@8.8.8.8:8080/',
  egressIp: '8.8.4.4',
};
let app: ReturnType<typeof createMcpRoutes>;
let store: MemoryDocStore;

beforeEach(async () => {
  store = new MemoryDocStore();
  configureStore(store);
  await hydrateStores();
  await saveProxyProfile(old);
  await store.put('market-accounts', id, {
    id,
    market: 'afternic',
    enabled: true,
    label: 'Fixture',
    proxyId: 'default',
    createdAt: 1,
  });
  await store.put('market-credentials', id, {
    apiKey: 'synthetic-key',
    apiSecret: 'synthetic-secret',
  });
  await store.put('settings', 'mcpEnabled', true);
  await hydrateStores();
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
  configureProxyTransport();
  await flushWrites();
});

async function settings(surface: 'Core API' | 'MCP') {
  if (surface === 'Core API')
    return invoke(
      'getMarketListingDefaults',
      coreMethods.getMarketListingDefaults,
      [id],
    );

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
      params: { name: 'market_settings_get', arguments: { accountId: id } },
    }),
  });
  expect(response.status).toBe(200);
  const { result } = await response.json<{
    result: { isError?: boolean; content: { text: string }[] };
  }>();
  if (result.isError) throw Error(result.content[0].text);
  return JSON.parse(result.content[0].text);
}

it.each(['Core API', 'MCP'] as const)(
  'withholds a %s settings result from a replaced proxy and accepts a fresh read',
  async (surface) => {
    const origins: string[] = [];
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    configureProxyTransport(async (route, url) => {
      expect(new URL(url).pathname).toBe(
        '/v3/aftermarket/customers/my/accountSettings',
      );
      origins.push(route.ip);
      if (origins.length === 1) {
        entered.resolve();
        await release.promise;
        return Response.json({
          landingPage: 'old-fixture',
          maxLeasePeriod: 17,
        });
      }
      return Response.json({
        landingPage: 'current-fixture',
        maxLeasePeriod: 60,
      });
    });
    const pending = settings(surface);
    try {
      await Promise.race([
        entered.promise,
        pending.then(() => {
          throw Error('Expected the old proxy response to pause');
        }),
      ]);
      await saveProxyProfile(replacement);
      release.resolve();
      await expect(pending).rejects.toThrow(
        /market account or its connection changed/i,
      );
      await expect(settings(surface)).resolves.toMatchObject({
        landingPage: 'current-fixture',
        maxLeasePeriod: 60,
      });
      expect(origins).toEqual([old.egressIp, replacement.egressIp]);
    } finally {
      release.resolve();
      await Promise.allSettled([pending]);
    }
  },
);
