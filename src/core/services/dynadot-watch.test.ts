import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryDocStore } from '../storage/doc-store';
import {
  configureStore,
  hydrateStores,
  flushWrites,
} from '../storage/namespace';
import { configureManagedProxy, managedProxyFor } from './managed-proxy';
import { configureProxyTransport } from './proxy-transport';
import {
  getPortfolioPricing,
  enrolledDynadotPricing,
  saveRegistrarCredentials,
  configureIncrementalRenewalPricing,
} from './registrars';
import {
  parseWatchQuote,
  watchStatus,
  advanceWatch,
  type WatchState,
} from './dynadot-watch';
import { sha256Hex } from '../../shared/sha256';
import { setRegistrarEnabled } from './registrar-state';

const names = ['a.app', 'b.page', 'c.app', 'd.page', 'e.app', 'f.app', 'g.app'];
const now = Date.now();
let scope: string;
const key = 'fixture-key',
  id = 'dynadot';
const network = vi.fn();
const sample = (
  domain_name = 'a.app',
  renewal_price = '82.50',
  currency = 'USD',
  unit = '(price/1 year)',
) => ({
  code: 200,
  data: {
    domain_name,
    available: 'No',
    price_list: [{ unit, currency, renewal_price }],
  },
});
beforeEach(async () => {
  const store = new MemoryDocStore();
  configureStore(store);
  configureIncrementalRenewalPricing(true);
  configureManagedProxy('http://fixture:pw@proxy.example:8080', '8.8.8.8');
  configureProxyTransport(network);
  await hydrateStores();
  await saveRegistrarCredentials('dynadot', {
    apiKey: key,
    apiSecret: 'fixture-secret',
  });
  await flushWrites();
  const fingerprint = await sha256Hex(
    JSON.stringify([
      key,
      JSON.stringify(managedProxyFor('dynadot')),
      'api.dynadot.com',
    ]),
  );
  scope = await sha256Hex(JSON.stringify(['test', id, fingerprint, names]));
  await store.put('registrar-domains', id, {
    fetchedAt: now,
    data: {
      lastSyncedAt: now,
      lastError: null,
      domains: names.map((domainName) => ({
        domainName,
        expirationDate: new Date(now + 86400000).toISOString(),
      })),
    },
  });
  for (const n of names)
    await store.put('registrar-portal-quotes', id + ':' + n, {
      renewal: 14.5,
      currency: 'USD',
      observedAt: now - 5000,
    });
  await hydrateStores();
  network.mockReset().mockImplementation(async (_proxy, url, init) => {
    expect(init.method).toBe('GET');
    expect(url).toMatch(
      /^https:\/\/api\.dynadot\.com\/restful\/v2\/domains\/[a-z]\.(app|page)\/search\?show_price=true&currency=usd$/,
    );
    expect(init.headers.get('X-Signature')).toBeTruthy();
    return Response.json(
      {
        code: 400,
        error: { description: "This TLD isn't supported via the API." },
      },
      { status: 400 },
    );
  });
});
afterEach(async () => {
  await flushWrites();
  configureManagedProxy();
  configureProxyTransport();
  configureIncrementalRenewalPricing(false);
});
it('checks both extensions once, persists seven blocked outcomes without advancing observed prices', async () => {
  const run = (step: boolean) => enrolledDynadotPricing('test', scope, step);
  expect((await run(false)).watch.due).toBe(true);
  expect(network).not.toHaveBeenCalled();
  expect((await run(true)).watch.unsupported).toBe(5);
  await hydrateStores();
  expect((await run(true)).watch).toMatchObject({
    due: false,
    checked: 7,
    unsupported: 7,
    errors: 0,
    oldest: now - 5000,
    nearExpiry: false,
  });
  expect((await run(true)).handled).toBe(false);
  expect(network).toHaveBeenCalledTimes(2);
  for (const p of Object.values(getPortfolioPricing()))
    expect(p).toMatchObject({
      source: 'portal',
      renewal: 14.5,
      observedAt: now - 5000,
    });
});
it('accepts a matched annual price and saves the changed fee after readback', async () => {
  network.mockResolvedValueOnce(Response.json(sample()));
  const r = await enrolledDynadotPricing('test', scope, true);
  expect(r.watch.changes).toMatchObject([
    { domain: 'a.app', before: 1450, after: 8250 },
  ]);
  await hydrateStores();
  expect(getPortfolioPricing()['dynadot:a.app']).toMatchObject({
    source: 'api',
    renewal: 82.5,
    priceAge: 'current',
  });
});
it('does not send for another tenant, changed scope, route or disabled account', async () => {
  await enrolledDynadotPricing('other', scope, true);
  await enrolledDynadotPricing('test', 'wrong', true);
  configureManagedProxy('http://fixture:other@proxy.example:8080', '8.8.8.8');
  await enrolledDynadotPricing('test', scope, true);
  configureManagedProxy('http://fixture:pw@proxy.example:8080', '8.8.8.8');
  await setRegistrarEnabled(id, false);
  await enrolledDynadotPricing('test', scope, true);
  expect(network).not.toHaveBeenCalled();
});
it('requires exact identity, currency, price and duration', () => {
  for (const obj of [
    sample('c.app'),
    sample('a.app', '0'),
    sample('a.app', '-1'),
    sample('a.app', '29', 'EUR'),
    sample('a.app', '29', 'USD', '(price/2 years)'),
  ])
    expect(parseWatchQuote('a.app', 200, obj).kind).toBe('invalid');
});
it('rechecks automatically at twelve hours and honors a longer provider cooldown', () => {
  let state: WatchState = { scope, results: {}, changes: {} };
  for (const n of names)
    state = advanceWatch(
      state,
      names,
      n,
      { kind: 'quoted', cents: 1450 },
      1450,
      now,
    );
  expect(watchStatus(state, names, [now], now + 43200000 - 1).due).toBe(false);
  expect(watchStatus(state, names, [now], now + 43200000).due).toBe(true);
  expect(state.changes).toEqual({});
  state = advanceWatch(
    state,
    names,
    names[0],
    { kind: 'retry', delay: 86400000 },
    1450,
    now,
  );
  expect(state.results[names[0]].next).toBe(now + 86400000);
});
it('checks all seven separately when the API supplies prices and preserves the twelve-hour deadline across hydration', async () => {
  network.mockImplementation(async (_proxy, url) =>
    Response.json(sample(new URL(url).pathname.split('/')[4], '14.50')),
  );
  for (let i = 0; i < 7; i++) {
    const checked = await enrolledDynadotPricing('test', scope, true);
    expect(checked.watch.checked).toBe(i + 1);
    await hydrateStores();
  }
  expect(network).toHaveBeenCalledTimes(7);
  expect(new Set(network.mock.calls.map((c) => c[1])).size).toBe(7);
  expect(
    Object.values(getPortfolioPricing()).filter((q) => q.source === 'api'),
  ).toHaveLength(7);
  expect(
    (await enrolledDynadotPricing('test', scope, true)).watch,
  ).toMatchObject({ due: false, errors: 0, unsupported: 0, changes: [] });
  expect(network).toHaveBeenCalledTimes(7);
}, 20000);
it('does not contact another name while an account cooldown is active', async () => {
  network.mockResolvedValueOnce(
    new Response(null, { status: 429, headers: { 'Retry-After': '900' } }),
  );
  const result = await enrolledDynadotPricing('test', scope, true);
  expect(result.watch.next).toBeGreaterThanOrEqual(now + 900000);
  expect((await enrolledDynadotPricing('test', scope, true)).handled).toBe(
    false,
  );
  expect(network).toHaveBeenCalledTimes(1);
});
