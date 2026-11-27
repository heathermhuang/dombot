import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { domainKey } from '../../shared/account-key';
import type {
  CachedSnapshot,
  Domain,
  DombotApi,
  Portfolio,
} from '../../shared/ipc';
import { useAppStore } from './app';

const now = 500_000;
const domain = (domainName: string, accountId: string): Domain =>
  ({
    domainName,
    accountId,
    registrar: 'dynadot',
    source: 'registrar',
    status: 'ok',
    createdDate: null,
    expirationDate: null,
    renewalDate: null,
    autoRenew: true,
    locked: false,
    privacy: false,
    nameservers: [],
    syncedAt: new Date(0),
    deleted: false,
  }) as Domain;
const first = domain('firm.example', 'first');
const other = domain('other.example', 'other');
const firstKey = domainKey(first);
const otherKey = domainKey(other);
const portfolio = (fetchedAt: number | null): Portfolio => ({
  domains: [first, other],
  errors: [{ registrar: 'dynadot', accountId: 'other', message: 'fixture' }],
  registrars: ['dynadot'],
  registrarLabels: { dynadot: 'Dynadot' },
  fetchedAt,
  renewalPricing: { remaining: 2, failed: 1, blocked: 1 },
});

function stubApi(overrides: Partial<DombotApi>) {
  const api = {
    getRegistrarMetadata: async () => [],
    getPortfolioPricing: async () => ({}),
    getPurchases: async () => ({}),
    getListPrices: async () => ({}),
    getDomainEvents: async () => [],
    getImportedDomains: async () => ({}),
    getFolders: async () => ({ folders: [], assignments: {} }),
    getExchangeRates: async () => ({}),
    listMarketAccounts: async () => [],
    getMarketListings: async () => [],
    getMarketCatalog: async () => [],
    getMarketSales: async () => [],
    getMarketTraffic: async () => ({
      accountDays: [],
      domains: {},
      byMarket: {},
    }),
    ...overrides,
  } satisfies Partial<DombotApi>;
  vi.stubGlobal('window', { api });
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  vi.spyOn(Date, 'now').mockReturnValue(now);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('renderer portfolio transitions', () => {
  it('restores the cached timestamp and detail without counting a live refresh', async () => {
    const cached = portfolio(50);
    stubApi({
      hydrateFromCache: async () => ({
        portfolio: cached,
        detail: { [firstKey]: { locked: true } },
        pricing: {},
      }),
    });
    await useAppStore.getState().hydrateFromCache();
    expect(useAppStore.getState()).toMatchObject({
      portfolio: cached.domains,
      portfolioErrors: cached.errors,
      portfolioRegistrars: cached.registrars,
      portfolioRegistrarLabels: cached.registrarLabels,
      renewalPricing: cached.renewalPricing,
      parkioSources: [],
      portfolioLoadedAt: 50,
      portfolioSource: 'cache',
      refreshTick: 0,
      enriched: { [firstKey]: { ...first, locked: true } },
    });
  });

  it('keeps a live refresh that lands while startup hydration is pending', async () => {
    let resolveCache!: (snapshot: CachedSnapshot) => void;
    const snapshot = new Promise<CachedSnapshot>((resolve) => {
      resolveCache = resolve;
    });
    const live = portfolio(null);
    const listPortfolio = vi.fn(async () => live);
    stubApi({ hydrateFromCache: () => snapshot, listPortfolio });
    const hydration = useAppStore.getState().hydrateFromCache();
    useAppStore.setState({
      enriched: { [firstKey]: first },
      enriching: { [firstKey]: true },
    });
    await useAppStore.getState().loadPortfolio();
    resolveCache({
      portfolio: { ...portfolio(50), domains: [] },
      detail: {},
      pricing: {},
    });
    await hydration;
    expect(listPortfolio).toHaveBeenCalledExactlyOnceWith(true);
    expect(useAppStore.getState()).toMatchObject({
      portfolio: live.domains,
      portfolioSource: 'live',
      portfolioLoadedAt: now,
      refreshTick: 1,
      enriched: {},
      enriching: {},
    });
    expect(Object.keys(useAppStore.getState().enriched)).toHaveLength(0);
    expect(Object.keys(useAppStore.getState().enriching)).toHaveLength(0);
  });

  it('keeps other-account detail after a registrar sync and advances the refresh tick', async () => {
    const live = portfolio(null);
    stubApi({ syncRegistrar: vi.fn(async () => live) });
    useAppStore.setState({
      portfolioSource: 'cache',
      refreshTick: 2,
      enriched: { [firstKey]: first, [otherKey]: other },
    });
    await useAppStore.getState().syncRegistrar('dynadot', 'first');
    expect(useAppStore.getState()).toMatchObject({
      portfolio: live.domains,
      portfolioLoadedAt: now,
      portfolioSource: 'cache',
      refreshTick: 3,
    });
    expect(useAppStore.getState().enriched).toEqual({ [otherKey]: other });
  });

  it('retains the prior timestamp and tick when enabling or disabling returns no fetch time', async () => {
    const enabled = vi.fn(async () => portfolio(null));
    stubApi({ setRegistrarEnabled: enabled });
    useAppStore.setState({
      portfolioSource: 'cache',
      portfolioLoadedAt: 50,
      refreshTick: 2,
    });
    await useAppStore.getState().setRegistrarEnabled('dynadot', false, 'first');
    expect(enabled).toHaveBeenCalledExactlyOnceWith('dynadot', false, 'first');
    expect(useAppStore.getState()).toMatchObject({
      portfolio: [first, other],
      portfolioLoadedAt: 50,
      portfolioSource: 'cache',
      refreshTick: 2,
    });
  });

  it('overlays the current cache and preserves detail and live provenance', async () => {
    const cached = {
      ...portfolio(null),
      domains: [{ ...first, autoRenew: false }],
    };
    stubApi({
      hydrateFromCache: async () => ({
        portfolio: cached,
        detail: { [firstKey]: { locked: true } },
        pricing: {},
      }),
    });
    useAppStore.setState({
      portfolioSource: 'live',
      portfolioLoadedAt: 50,
      refreshTick: 2,
      enriched: {
        [firstKey]: { ...first, accountLabel: 'Enriched' },
        [otherKey]: other,
      },
    });
    await useAppStore.getState().applyPortfolioCacheUpdate();
    expect(useAppStore.getState()).toMatchObject({
      portfolio: cached.domains,
      portfolioLoadedAt: null,
      portfolioSource: 'live',
      refreshTick: 2,
      enriched: {
        [firstKey]: {
          accountLabel: 'Enriched',
          autoRenew: false,
          locked: true,
        },
        [otherKey]: other,
      },
    });
  });
});
