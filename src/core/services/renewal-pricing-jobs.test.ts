import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDomain,
  createRegistrar,
  type RequestOptions,
  type TldPricing,
  RateLimitError,
} from '@aoxborrow/registrar-client';
import { MemoryDocStore } from '../storage/doc-store';
import {
  configureStore,
  exportNamespaces,
  flushWrites,
  hydrateStores,
} from '../storage/namespace';
import { readEntry, writeEntry } from './cache';
import { setRegistrarEnabled } from './registrar-state';
import { encodeDynadotRateLimit } from '../../shared/dynadot-rate-limit';
import { stepRenewalPricing, syncAll } from './auto-sync';
import { coreMethods, invoke } from '../api';
import { resetBulkMemory } from './bulk-jobs';
import {
  configureIncrementalRenewalPricing,
  configureRegistrarFactory,
  getCachedPortfolio,
  getDomainDetail,
  getPortfolio,
  getRenewalPricingStatus,
  resetRegistrarClients,
  saveRegistrarCredentials,
  type RegistrarPortfolioEntry,
} from './registrars';

const domains = ['first.ai', 'second.ai', 'third.ai'].map((domainName) =>
  createDomain({ domainName, registrar: 'dynadot' }),
);
let listedDomains = domains;
const pricing = vi
  .fn<(domain: string, opts?: RequestOptions) => Promise<TldPricing>>()
  .mockResolvedValue({ tld: 'ai', renewal: 70, currency: 'USD' });
let raw: MemoryDocStore;

beforeEach(async () => {
  raw = new MemoryDocStore();
  configureStore(raw);
  await hydrateStores();
  resetRegistrarClients();
  configureIncrementalRenewalPricing(true);
  listedDomains = domains;
  pricing
    .mockReset()
    .mockResolvedValue({ tld: 'ai', renewal: 70, currency: 'USD' });
  configureRegistrarFactory((name, credentials) => {
    const provider = createRegistrar(name, credentials);
    provider.listDomains = async () => listedDomains;
    provider.getDomain = async () => domains[0];
    // Quote-age tests must not fall through to the provider or public DNS.
    provider.getNameservers = async () => ['ns1.example.invalid'];
    provider.getPricing = pricing;
    return provider;
  });
  await saveRegistrarCredentials('dynadot', {
    apiKey: 'test-key',
    apiSecret: 'test-secret',
  });
});
afterEach(async () => {
  vi.useRealTimers();
  await flushWrites();
  configureIncrementalRenewalPricing(false);
  configureRegistrarFactory(null);
  resetRegistrarClients();
  resetBulkMemory();
});

describe('hosted renewal pricing', () => {
  it('distinguishes unsupported API quotes from failures without losing pending work', async () => {
    await getPortfolio(true);
    pricing.mockRejectedValueOnce(
      Object.assign(new Error('no quote'), { name: 'NotImplementedError' }),
    );
    expect(await stepRenewalPricing()).toMatchObject({
      remaining: 2,
      unsupported: 1,
      failed: 0,
    });
    pricing.mockRejectedValueOnce(new Error('invalid response'));
    expect(await stepRenewalPricing()).toMatchObject({
      remaining: 1,
      unsupported: 1,
      failed: 1,
    });
  });
  it('defers quote steps through the application API while a registrar bulk job is running', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await getPortfolio(true);
    const job = await invoke('startBulk', coreMethods.startBulk, [
      [{ registrar: 'dynadot', domainName: 'first.ai' }],
      { kind: 'authCode' },
    ]);
    expect(
      await invoke('stepRenewalPricing', coreMethods.stepRenewalPricing, []),
    ).toEqual({
      remaining: 3,
      failed: 0,
      nextAt: Date.now() + 15_000,
    });
    expect(pricing).not.toHaveBeenCalled();

    await invoke('cancelBulk', coreMethods.cancelBulk, [job.id]);
    await invoke('stepBulk', coreMethods.stepBulk, [job.id]);
    expect(
      await invoke('stepRenewalPricing', coreMethods.stepRenewalPricing, []),
    ).toEqual({
      remaining: 2,
      failed: 0,
    });
    expect(pricing).toHaveBeenCalledTimes(1);
  });

  it('turns a pricing restriction into native inventory recovery without losing pending prices', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await getPortfolio(true);
    const lastGood = getCachedPortfolio()!.fetchedAt;
    const restriction = {
      state: 'open' as const,
      reason: 'failed_request_ip' as const,
      scope: 'global' as const,
      probes: 0,
      notBefore: Date.now() + 1800000,
    };
    pricing.mockRejectedValueOnce(
      new RateLimitError(
        'HTTP 429 ' +
          encodeDynadotRateLimit({
            reason: 'failed_request_ip',
            endpoint: 'pricing',
            format: 'json',
            retryAfterSeconds: 60,
            retryAfterSource: 'fallback',
            circuit: restriction,
          }),
        60,
      ),
    );
    expect(await stepRenewalPricing()).toMatchObject({
      remaining: 0,
      blocked: 3,
      failed: 0,
    });
    await flushWrites();
    expect(await raw.get('renewal-pricing-jobs', 'dynadot')).toMatchObject({
      pending: domains.map((d) => d.domainName),
      failed: 0,
      notBefore: restriction.notBefore,
    });
    expect(
      readEntry<RegistrarPortfolioEntry>('portfolio', 'dynadot')!.data,
    ).toMatchObject({
      lastSyncedAt: lastGood,
      lastError:
        'Dynadot failed-request IP restriction. Cached domains are retained; renewal pricing is blocked with pending work retained.',
      recovery: {
        state: 'deferred',
        attempts: 0,
        retryAt: restriction.notBefore,
        restriction,
      },
    });
    await stepRenewalPricing();
    expect(pricing).toHaveBeenCalledTimes(1);
    vi.setSystemTime(restriction.notBefore + 1);
    await syncAll(86400000);
    expect(getRenewalPricingStatus()).toMatchObject({ remaining: 3 });
    await stepRenewalPricing();
    expect(pricing).toHaveBeenCalledTimes(2);
    expect(getRenewalPricingStatus()).toMatchObject({
      remaining: 2,
      failed: 0,
    });
  });
  it('retains the previous queue and inventory when a restricted outcome batch fails', async () => {
    await getPortfolio(true);
    await flushWrites();
    const prior = await raw.get('renewal-pricing-jobs', 'dynadot');
    const portfolio = readEntry<RegistrarPortfolioEntry>(
      'portfolio',
      'dynadot',
    );
    const restriction = {
      state: 'open' as const,
      reason: 'failed_request_ip' as const,
      scope: 'global' as const,
      probes: 0,
      notBefore: Date.now() + 60_000,
    };
    pricing.mockRejectedValueOnce(
      new RateLimitError(
        'HTTP 429 ' +
          encodeDynadotRateLimit({
            reason: 'failed_request_ip',
            endpoint: 'pricing',
            format: 'json',
            retryAfterSeconds: 60,
            retryAfterSource: 'fallback',
            circuit: restriction,
          }),
        60,
      ),
    );
    const commit = vi
      .spyOn(raw, 'putBatch')
      .mockRejectedValueOnce(new Error('synthetic batch failure'));
    await expect(stepRenewalPricing()).rejects.toThrow(
      'synthetic batch failure',
    );
    await expect(flushWrites()).rejects.toThrow('synthetic batch failure');
    expect(commit.mock.calls[0][0].map(({ ns }) => ns)).toEqual([
      'registrar-domains',
      'renewal-pricing-jobs',
    ]);
    expect(await raw.get('renewal-pricing-jobs', 'dynadot')).toEqual(prior);
    expect(await raw.get('registrar-domains', 'dynadot')).toEqual(portfolio);
    expect(readEntry('portfolio', 'dynadot')).toEqual(portfolio);
  });

  it('quotes every Dynadot holding, including uniform TLDs, after each inventory generation', async () => {
    listedDomains = ['ordinary.com', 'ordinary.net', 'premium.ai'].map(
      (domainName) => createDomain({ domainName, registrar: 'dynadot' }),
    );
    expect((await getPortfolio(true)).renewalPricing?.remaining).toBe(3);
    for (let i = 0; i < 3; i++) await stepRenewalPricing();
    expect(pricing.mock.calls.map(([domain]) => domain)).toEqual(
      listedDomains.map((d) => d.domainName),
    );
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 24 * 60 * 60_000 + 1);
    expect((await getPortfolio(true)).renewalPricing?.remaining).toBe(3);
  });

  it('repairs an older current-generation queue without a new inventory request or lost cooldown', async () => {
    listedDomains = [
      ...domains,
      createDomain({ domainName: 'omitted.com', registrar: 'dynadot' }),
    ];
    await getPortfolio(true);
    const syncedAt = readEntry<{ lastSyncedAt: number }>(
      'portfolio',
      'dynadot',
    )!.data.lastSyncedAt;
    const notBefore = Date.now() + 60_000;
    await flushWrites();
    await raw.put('renewal-pricing-jobs', 'dynadot', {
      syncedAt,
      pending: ['second.ai'],
      quoteStrategy: 'rest-single-search-v1',
      failed: 1,
      failures: { 'first.ai': { code: 'Error', at: Date.now() } },
      notBefore,
      attempts: 2,
    });
    configureStore(raw);
    await hydrateStores();
    resetRegistrarClients();
    expect(getRenewalPricingStatus()).toMatchObject({
      remaining: 3,
      failed: 1,
      nextAt: notBefore,
    });
    await stepRenewalPricing();
    await flushWrites();
    expect(await raw.get('renewal-pricing-jobs', 'dynadot')).toMatchObject({
      syncedAt,
      pending: ['second.ai', 'third.ai', 'omitted.com'],
      failed: 1,
      notBefore,
      attempts: 2,
    });
    expect(pricing).not.toHaveBeenCalled();
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'keeps the previous quote when the provider returns invalid renewal %s',
    async (renewal) => {
      writeEntry('detail', 'dynadot:first.ai', {
        renewalQuote: { renewal: 60, currency: 'USD' },
      });
      await getPortfolio(true);
      pricing.mockResolvedValueOnce({ tld: 'ai', renewal, currency: 'USD' });
      expect(await stepRenewalPricing()).toMatchObject({
        remaining: 2,
        failed: 1,
      });
      expect(
        readEntry<{ renewalQuote: { renewal: number } }>(
          'detail',
          'dynadot:first.ai',
        )?.data.renewalQuote.renewal,
      ).toBe(60);
    },
  );

  it('persists a rate-limit cooldown without dropping the pending quote', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await getPortfolio(true);
    pricing.mockRejectedValueOnce(new RateLimitError('Too many requests', 60));
    const paused = await stepRenewalPricing();
    expect(paused).toEqual({
      remaining: 3,
      failed: 0,
      nextAt: Date.now() + 60_000,
    });
    await stepRenewalPricing();
    expect(pricing).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 60_001);
    expect(await stepRenewalPricing()).toEqual({ remaining: 2, failed: 0 });
  });
  it.each(['local', 'shared'])(
    'keeps the quote pending through repeated %s cooldowns',
    async (source) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      await getPortfolio(true);
      pricing.mockRejectedValue(
        new RateLimitError(`HTTP 429 [dynadot:${source}-cooldown]`, 60),
      );
      for (let i = 0; i < 4; i++) {
        expect(await stepRenewalPricing()).toEqual({
          remaining: 3,
          failed: 0,
          nextAt: Date.now() + 60_000,
        });
        vi.setSystemTime(Date.now() + 60_001);
      }
      expect(pricing).toHaveBeenCalledTimes(4);
    },
  );

  it('bounds fast rate-limit retries without draining the quote queue', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    writeEntry('detail', 'dynadot:first.ai', {
      renewalQuote: { renewal: 60, currency: 'USD' },
    });
    await getPortfolio(true);
    pricing.mockRejectedValue(new RateLimitError('Too many requests', 60));
    for (let i = 0; i < 3; i++) {
      await stepRenewalPricing();
      vi.setSystemTime(Date.now() + 60_001);
    }
    expect(pricing).toHaveBeenCalledTimes(3);
    expect(getRenewalPricingStatus()).toMatchObject({
      remaining: 3,
      failed: 0,
    });
    expect(getRenewalPricingStatus().nextAt).toBeGreaterThan(
      Date.now() + 20 * 60_000,
    );
    await stepRenewalPricing();
    expect(pricing).toHaveBeenCalledTimes(3);
    const retryAt = getRenewalPricingStatus().nextAt!;
    pricing.mockResolvedValue({ tld: 'ai', renewal: 70, currency: 'USD' });
    vi.setSystemTime(retryAt + 1);
    expect(await stepRenewalPricing()).toEqual({ remaining: 2, failed: 0 });
    expect(
      readEntry<{ renewalQuote: { renewal: number } }>(
        'detail',
        'dynadot:first.ai',
      )?.data.renewalQuote.renewal,
    ).toBe(70);
  });
  it('retains queued prices while inventory is temporarily unavailable', async () => {
    await getPortfolio(true);
    const entry = readEntry('portfolio', 'dynadot')!;
    writeEntry('portfolio', 'dynadot', {
      ...(entry.data as object),
      lastError: 'HTTP 429',
    });
    await stepRenewalPricing();
    await flushWrites();
    expect(await raw.get('renewal-pricing-jobs', 'dynadot')).toMatchObject({
      pending: domains.map((d) => d.domainName),
    });
    expect(pricing).not.toHaveBeenCalled();
    expect(getRenewalPricingStatus()).toMatchObject({
      remaining: 0,
      blocked: 3,
    });
  });

  it('keeps a large inventory sync independent of hundreds of price requests', async () => {
    listedDomains = Array.from({ length: 600 }, (_, i) =>
      createDomain({ domainName: `name-${i}.ai`, registrar: 'dynadot' }),
    );
    const result = await getPortfolio(true);
    expect(result.domains).toHaveLength(600);
    expect(result.renewalPricing?.remaining).toBe(600);
    expect(pricing).not.toHaveBeenCalled();
  });
  it('returns fresh inventory without waiting for any renewal lookup', async () => {
    const result = await getPortfolio(true);
    expect(result.domains.map((d) => d.domainName)).toEqual(
      domains.map((d) => d.domainName),
    );
    expect(result.errors).toEqual([]);
    expect(result.renewalPricing).toEqual({ remaining: 3, failed: 0 });
    expect(pricing).not.toHaveBeenCalled();
    expect(exportNamespaces()['renewal-pricing-jobs']).toBeUndefined();
  });

  it('processes one quote per account and resumes after a fresh hydrate/client restart', async () => {
    await getPortfolio(true);
    await flushWrites();
    configureStore(raw);
    await hydrateStores();
    resetRegistrarClients();
    const fetchedAt = getCachedPortfolio()?.fetchedAt;
    expect(await stepRenewalPricing()).toEqual({ remaining: 2, failed: 0 });
    expect(pricing).toHaveBeenCalledTimes(1);
    expect(pricing.mock.calls[0][0]).toBe('first.ai');
    expect(pricing.mock.calls[0][1]).toMatchObject({ retries: 0 });
    expect(
      readEntry<{ renewalQuote: { renewal: number } }>(
        'detail',
        'dynadot:first.ai',
      )?.data.renewalQuote.renewal,
    ).toBe(70);
    expect(getCachedPortfolio()?.fetchedAt).toBe(fetchedAt);
    expect(await stepRenewalPricing()).toEqual({ remaining: 1, failed: 0 });
    expect(await stepRenewalPricing()).toEqual({ remaining: 0, failed: 0 });
  });

  it('retains the last price on failure and reports the failed refresh', async () => {
    writeEntry('detail', 'dynadot:first.ai', {
      renewalQuote: { renewal: 60, currency: 'USD' },
    });
    await getPortfolio(true);
    pricing.mockRejectedValueOnce(new Error('Provider unavailable'));
    expect(await stepRenewalPricing()).toEqual({ remaining: 2, failed: 1 });
    expect(
      readEntry<{ renewalQuote: { renewal: number } }>(
        'detail',
        'dynadot:first.ai',
      )?.data.renewalQuote.renewal,
    ).toBe(60);
    expect(getCachedPortfolio()?.errors).toEqual([]);
    await flushWrites();
    expect(await raw.get('renewal-pricing-jobs', 'dynadot')).toMatchObject({
      failures: { 'first.ai': { code: 'Error', at: expect.any(Number) } },
    });
  });

  it('drops work for a disabled account without contacting the provider', async () => {
    await getPortfolio(true);
    await setRegistrarEnabled('dynadot', false);
    expect(await stepRenewalPricing()).toEqual({ remaining: 0, failed: 0 });
    expect(pricing).not.toHaveBeenCalled();
  });

  it('reuses recent quotes and preserves their age when domain detail is refreshed', async () => {
    await getPortfolio(true);
    await stepRenewalPricing();
    const before = readEntry<{ renewalQuoteFetchedAt: number }>(
      'detail',
      'dynadot:first.ai',
    )?.data.renewalQuoteFetchedAt;
    await getDomainDetail('dynadot', 'first.ai', true);
    expect(
      readEntry<{ renewalQuoteFetchedAt: number }>('detail', 'dynadot:first.ai')
        ?.data.renewalQuoteFetchedAt,
    ).toBe(before);
    const result = await getPortfolio(true);
    expect(result.renewalPricing?.remaining).toBe(2);
    expect(getRenewalPricingStatus().remaining).toBe(2);
  });

  it('keeps desktop sync behavior synchronous', async () => {
    configureIncrementalRenewalPricing(false);
    const result = await getPortfolio(true);
    expect(result.renewalPricing).toBeUndefined();
    expect(pricing).toHaveBeenCalledTimes(3);
  });
});

it('retries legacy-strategy failures once without losing cooldown, attempt count or the last failure record', async () => {
  await getPortfolio(true);
  const syncedAt = readEntry<{ lastSyncedAt: number }>('portfolio', 'dynadot')!
    .data.lastSyncedAt;
  const notBefore = Date.now() + 60_000;
  const prior = { code: 'quote_unavailable', at: Date.now() };
  await flushWrites();
  await raw.put('renewal-pricing-jobs', 'dynadot', {
    syncedAt,
    pending: ['second.ai'],
    failed: 1,
    failures: { 'first.ai': prior },
    notBefore,
    attempts: 2,
  });
  configureStore(raw);
  await hydrateStores();
  resetRegistrarClients();
  expect(getRenewalPricingStatus()).toMatchObject({
    remaining: 3,
    failed: 0,
    nextAt: notBefore,
  });
  await stepRenewalPricing();
  await flushWrites();
  expect(await raw.get('renewal-pricing-jobs', 'dynadot')).toMatchObject({
    quoteStrategy: 'rest-single-search-v1',
    pending: ['second.ai', 'first.ai', 'third.ai'],
    failed: 1,
    failures: { 'first.ai': prior },
    notBefore,
    attempts: 2,
  });
  expect(pricing).not.toHaveBeenCalled();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(notBefore + 1);
  await stepRenewalPricing();
  await stepRenewalPricing();
  await stepRenewalPricing();
  await flushWrites();
  expect(getRenewalPricingStatus()).toEqual({ remaining: 0, failed: 0 });
  expect(await raw.get('renewal-pricing-jobs', 'dynadot')).toMatchObject({
    failed: 0,
    failures: {},
  });
  pricing.mockClear();
  await stepRenewalPricing();
  expect(pricing).not.toHaveBeenCalled();
});

it.each([
  [
    'fresh quote in the current generation',
    10,
    false,
    ['second.ai', 'third.ai'],
  ],
  [
    'quote from before the inventory snapshot',
    -10,
    false,
    ['first.ai', 'second.ai', 'third.ai'],
  ],
  ['recorded strategy retry', 10, true, ['first.ai', 'second.ai', 'third.ai']],
] as const)(
  'reconciles a pending name with %s',
  async (_scenario, offset, strategyRetry, pending) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await getPortfolio(true);
    const syncedAt = readEntry<RegistrarPortfolioEntry>('portfolio', 'dynadot')!
      .data.lastSyncedAt!;
    vi.setSystemTime(syncedAt + 30);
    const notBefore = Date.now() + 60_000;
    await flushWrites();
    await raw.put('registrar-details', 'dynadot:first.ai', {
      data: {
        renewalQuote: { renewal: 70, currency: 'USD' },
        renewalQuoteFetchedAt: syncedAt + offset,
      },
      fetchedAt: syncedAt + offset,
    });
    await raw.put('renewal-pricing-jobs', 'dynadot', {
      syncedAt,
      quoteStrategy: strategyRetry
        ? 'previous-strategy'
        : 'rest-single-search-v1',
      pending: ['first.ai', 'second.ai', 'third.ai'],
      failed: strategyRetry ? 1 : 0,
      ...(strategyRetry && {
        failures: { 'first.ai': { code: 'quote_unavailable', at: syncedAt } },
      }),
      notBefore,
      attempts: 2,
    });
    configureStore(raw);
    await hydrateStores();

    expect(await stepRenewalPricing()).toEqual({
      remaining: pending.length,
      failed: 0,
      nextAt: notBefore,
    });
    await flushWrites();
    expect(await raw.get('renewal-pricing-jobs', 'dynadot')).toMatchObject({
      pending,
      attempts: 2,
      notBefore,
    });
    expect(pricing).not.toHaveBeenCalled();

    vi.setSystemTime(notBefore);
    await stepRenewalPricing();
    expect(pricing).toHaveBeenCalledExactlyOnceWith(pending[0], { retries: 0 });
  },
);
