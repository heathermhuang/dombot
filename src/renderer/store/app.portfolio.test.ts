import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { domainKey } from '../../shared/account-key';
import type { DomainEvent } from '../../shared/domain-events';
import type {
  BulkJob,
  CachedSnapshot,
  DomainOp,
  DomainOpResult,
  DomainTarget,
  Domain,
  DombotApi,
  Portfolio,
  RegistrationLookup,
} from '../../shared/ipc';
import { useAppStore } from './app';
import { selectDisplayedDetail } from './portfolio-optimism';
import { bucketSelection } from '../lib/bulk';
import {
  allDomainRows,
  exportAllDomains,
  inventoryCsv,
} from '../lib/domain-export';
import { parseCsv } from '../../shared/csv';
import { confirmedInventoryRows } from './portfolio-snapshot';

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
    getDomainSpellings: async () => ({ 'example.com': 'Example.com' }),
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
      domainSpellings: { 'example.com': 'Example.com' },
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

const target: DomainTarget = {
  domainName: first.domainName,
  registrar: 'dynadot',
  accountId: first.accountId,
};
const lock = { kind: 'lock', locked: true } as const;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const otherTarget: DomainTarget = {
  ...target,
  accountId: 'other',
  domainName: other.domainName,
};
function runningBulk(overrides: Partial<BulkJob> = {}): BulkJob {
  return {
    id: 'bulk',
    op: lock,
    status: 'running',
    total: 2,
    results: [],
    counts: {
      ok: 0,
      failed: 0,
      unsupported: 0,
      skipped: 0,
      'rate-limited': 0,
      cancelled: 0,
      unknown: 0,
    },
    startedAt: 50,
    finishedAt: null,
    ...overrides,
  };
}

describe('renderer domain outcome overlays', () => {
  it('rolls back an optimistic patch on an uncertain outcome without touching a duplicate name on another account', async () => {
    const outcome = deferred<DomainOpResult>();
    const duplicate = domain(first.domainName, 'other');
    const duplicateKey = domainKey(duplicate);
    const enriched = { ...first, privacy: true };
    stubApi({ applyDomainOp: () => outcome.promise });
    useAppStore.setState({
      portfolio: [first, duplicate],
      enriched: { [firstKey]: enriched },
    });
    const action = useAppStore
      .getState()
      .applyDomainOp(target, lock, { locked: true });
    expect(useAppStore.getState().mutating).toEqual({ [firstKey]: true });
    expect(
      selectDisplayedDetail(useAppStore.getState())[firstKey],
    ).toMatchObject({
      locked: true,
      privacy: true,
    });
    outcome.resolve({
      target,
      status: 'unknown',
      message: 'check the provider',
      patch: { locked: true },
    });
    await expect(action).resolves.toMatchObject({ status: 'unknown' });
    expect(useAppStore.getState().enriched).toEqual({ [firstKey]: enriched });
    expect(useAppStore.getState().enriched[duplicateKey]).toBeUndefined();
    expect(useAppStore.getState().mutating).toEqual({});
  });

  it('preserves the single-operation row lookup horizon when a row first appears during the write', async () => {
    const outcome = deferred<DomainOpResult>();
    stubApi({ applyDomainOp: () => outcome.promise });
    const action = useAppStore.getState().applyDomainOp(target, lock);
    useAppStore.setState({ portfolio: [first] });
    outcome.resolve({
      target,
      status: 'ok',
      message: '',
      patch: { locked: true },
    });
    await action;
    expect(useAppStore.getState().enriched).toEqual({});
  });

  it('overlays a confirmed bulk result on current detail and leaves other-account flags intact', async () => {
    const job = runningBulk();
    stubApi({ startBulk: async () => job });
    useAppStore.setState({
      portfolio: [first, other],
      enriched: { [firstKey]: { ...first, nameservers: ['ns1.example'] } },
    });
    await useAppStore.getState().startBulk([target, otherTarget], lock);
    const result: DomainOpResult = {
      target,
      status: 'ok',
      message: '',
      patch: { locked: true },
    };
    useAppStore
      .getState()
      .applyBulkProgress({ jobId: job.id, done: 1, total: 2, result });
    expect(useAppStore.getState().enriched[firstKey]).toMatchObject({
      locked: true,
      nameservers: ['ns1.example'],
    });
    expect(useAppStore.getState().mutating).toEqual({ [otherKey]: true });
    expect(useAppStore.getState().bulk?.results).toEqual([result]);
    expect(useAppStore.getState().bulk?.counts.ok).toBe(1);
  });
});

describe('renderer detail request ownership', () => {
  it.each(['sync', 'disable'] as const)(
    'discards only stale detail for the account after a %s',
    async (action) => {
      const firstRead = deferred<Partial<Domain>>();
      const otherRead = deferred<Partial<Domain>>();
      const inventory = portfolio(200);
      stubApi({
        getDomainDetail: (_registrar, _name, _force, accountId) =>
          accountId === 'first' ? firstRead.promise : otherRead.promise,
        syncRegistrar: async () => inventory,
        setRegistrarEnabled: async () => ({ ...inventory, domains: [other] }),
      });
      const pending = useAppStore.getState().enrichVisible([first, other]);
      if (action === 'sync')
        await useAppStore.getState().syncRegistrar('dynadot', 'first');
      else
        await useAppStore
          .getState()
          .setRegistrarEnabled('dynadot', false, 'first');
      const flagsAfterChange = useAppStore.getState().enriching;
      firstRead.resolve({ nameservers: ['stale.example'] });
      otherRead.resolve({ nameservers: ['other.example'] });
      await pending;
      expect(useAppStore.getState().enriched[firstKey]).toBeUndefined();
      expect(useAppStore.getState().enriched[otherKey]?.nameservers).toEqual([
        'other.example',
      ]);
      expect(flagsAfterChange).toEqual({ [otherKey]: true });
      expect(useAppStore.getState().enriching).toEqual({});
    },
  );

  it('keeps the current loading flag when a canceled request for the same row settles', async () => {
    const old = deferred<Partial<Domain>>();
    const fresh = deferred<Partial<Domain>>();
    const getDomainDetail = vi
      .fn<DombotApi['getDomainDetail']>()
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(fresh.promise);
    stubApi({ getDomainDetail, syncRegistrar: async () => portfolio(200) });
    const stale = useAppStore.getState().enrichVisible([first]);
    await useAppStore.getState().syncRegistrar('dynadot', 'first');
    const current = useAppStore.getState().enrichVisible([first]);
    old.resolve({ nameservers: ['stale.example'] });
    await stale;
    expect(useAppStore.getState().enriching[firstKey]).toBe(true);
    expect(useAppStore.getState().enriched[firstKey]).toBeUndefined();
    fresh.resolve({ nameservers: ['fresh.example'] });
    await current;
    expect(useAppStore.getState().enriched[firstKey].nameservers).toEqual([
      'fresh.example',
    ]);
    expect(useAppStore.getState().enriching[firstKey]).toBeUndefined();
    expect(getDomainDetail).toHaveBeenCalledTimes(2);
  });

  it('does not start a provider request after a canceled paced cache probe settles', async () => {
    const cached = deferred<null>();
    const getDomainDetail = vi.fn<DombotApi['getDomainDetail']>(
      async (_registrar, _name, _force, _accountId, cacheOnly) =>
        cacheOnly ? cached.promise : { nameservers: ['late.example'] },
    );
    const paced: Domain = { ...first, registrar: 'namecheap' };
    stubApi({ getDomainDetail, clearAllCaches: async () => {} });
    const pending = useAppStore.getState().enrichVisible([paced]);
    await useAppStore.getState().clearAllCaches();
    cached.resolve(null);
    await pending;
    expect(getDomainDetail).toHaveBeenCalledExactlyOnceWith(
      'namecheap',
      first.domainName,
      false,
      'first',
      true,
    );
    expect(useAppStore.getState().enriched).toEqual({});
  });
});

describe('renderer bulk mutation ownership', () => {
  it('reattaches only outstanding targets from the job and matches exact account IDs', async () => {
    const duplicate = domain(first.domainName, 'other');
    const snapshot = { ...runningBulk(), outstandingTargets: [target] };
    stubApi({ getBulkJob: async () => snapshot });
    useAppStore.setState({ portfolio: [first, other, duplicate] });
    await useAppStore.getState().attachBulk();
    expect(useAppStore.getState().mutating).toEqual({ [firstKey]: true });
  });

  it('shows the job without guessing target rows when an older worker omits them', async () => {
    const job = runningBulk();
    stubApi({ getBulkJob: async () => job });
    useAppStore.setState({ portfolio: [first, other] });
    await useAppStore.getState().attachBulk();
    expect(useAppStore.getState().bulk?.id).toBe(job.id);
    expect(useAppStore.getState().mutating).toEqual({});
  });

  it('keeps whichever single or bulk write is still pending on the same row', async () => {
    const firstWrite = deferred<DomainOpResult>();
    const secondWrite = deferred<DomainOpResult>();
    const job = { ...runningBulk(), outstandingTargets: [target, otherTarget] };
    const apply = vi
      .fn<DombotApi['applyDomainOp']>()
      .mockReturnValueOnce(firstWrite.promise)
      .mockReturnValueOnce(secondWrite.promise);
    stubApi({ startBulk: async () => job, applyDomainOp: apply });
    await useAppStore.getState().startBulk([target, otherTarget], lock);
    const firstAction = useAppStore.getState().applyDomainOp(target, lock);
    const secondAction = useAppStore
      .getState()
      .applyDomainOp(otherTarget, lock);
    const firstResult: DomainOpResult = { target, status: 'ok', message: '' };
    firstWrite.resolve(firstResult);
    await firstAction;
    expect(useAppStore.getState().mutating).toEqual({
      [firstKey]: true,
      [otherKey]: true,
    });
    useAppStore.getState().applyBulkProgress({
      jobId: job.id,
      done: 1,
      total: 2,
      result: firstResult,
    });
    useAppStore.getState().applyBulkFinished({
      ...job,
      status: 'done',
      results: [firstResult],
      outstandingTargets: [],
    });
    expect(useAppStore.getState().mutating).toEqual({ [otherKey]: true });
    secondWrite.resolve({ target: otherTarget, status: 'ok', message: '' });
    await secondAction;
    expect(useAppStore.getState().mutating).toEqual({});
  });
});

describe('renderer bulk snapshot ordering', () => {
  const result: DomainOpResult = { target, status: 'ok', message: '' };
  const running = runningBulk({ outstandingTargets: [target, otherTarget] });
  const finished = runningBulk({
    id: running.id,
    status: 'done',
    results: [result],
    outstandingTargets: [],
  });

  it.each(['attach', 'start'] as const)(
    'keeps completion when it arrives before %s returns',
    async (action) => {
      const read = deferred<BulkJob>();
      stubApi({
        getBulkJob: () => read.promise,
        startBulk: () => read.promise,
      });
      const store = useAppStore.getState();
      const request =
        action === 'attach'
          ? store.attachBulk()
          : store.startBulk([target, otherTarget], lock);
      store.applyBulkFinished(finished);
      read.resolve(running);
      await request;
      expect(useAppStore.getState().bulk).toEqual(finished);
      expect(useAppStore.getState().mutating).toEqual({});
    },
  );

  it('keeps a newer attach when a prior request for a different job returns last', async () => {
    const read = deferred<BulkJob>();
    const newer = runningBulk({
      id: 'newer',
      outstandingTargets: [otherTarget],
    });
    const getBulkJob = vi
      .fn<DombotApi['getBulkJob']>()
      .mockReturnValueOnce(read.promise)
      .mockResolvedValueOnce(newer);
    stubApi({ getBulkJob });
    const older = useAppStore.getState().attachBulk();
    await useAppStore.getState().attachBulk();
    read.resolve(running);
    await older;
    expect(useAppStore.getState().bulk).toEqual(newer);
    expect(useAppStore.getState().mutating).toEqual({ [otherKey]: true });
  });

  it('does not put already-recorded work back into the outstanding projection', async () => {
    const read = deferred<BulkJob>();
    stubApi({ getBulkJob: () => read.promise, startBulk: async () => running });
    const store = useAppStore.getState();
    await store.startBulk([target, otherTarget], lock);
    const attaching = store.attachBulk();
    const progress = { jobId: running.id, done: 1, total: 2, result };
    store.applyBulkProgress(progress);
    store.applyBulkProgress(progress);
    read.resolve(running);
    await attaching;
    expect(useAppStore.getState().bulk?.results).toEqual([result]);
    expect(useAppStore.getState().bulk?.counts.ok).toBe(1);
    expect(useAppStore.getState().mutating).toEqual({ [otherKey]: true });
  });
});

it('re-reads an authoritative bulk snapshot when a progress event skips an item', async () => {
  const job = runningBulk({ outstandingTargets: [target, otherTarget] });
  const firstResult: DomainOpResult = { target, status: 'ok', message: '' };
  const secondResult: DomainOpResult = {
    target: otherTarget,
    status: 'ok',
    message: '',
  };
  const snapshot = deferred<BulkJob>();
  const getBulkJob = vi.fn<DombotApi['getBulkJob']>(() => snapshot.promise);
  stubApi({ startBulk: async () => job, getBulkJob });
  const store = useAppStore.getState();
  await store.startBulk([target, otherTarget], lock);
  const gap = { jobId: job.id, done: 2, total: 2, result: secondResult };
  store.applyBulkProgress(gap);
  store.applyBulkProgress(gap);
  expect(getBulkJob).toHaveBeenCalledTimes(1);
  expect(useAppStore.getState().bulk?.results).toEqual([]);
  const authoritative = {
    ...job,
    results: [firstResult, secondResult],
    counts: { ...job.counts, ok: 2 },
    outstandingTargets: [],
  };
  snapshot.resolve(authoritative);
  await vi.waitFor(() =>
    expect(useAppStore.getState().bulk).toEqual(authoritative),
  );
  expect(useAppStore.getState().mutating).toEqual({});
});

describe('optimistic field ownership', () => {
  it.each([{ nameservers: ['ns1.confirmed.example'] }, { locked: true }])(
    'retains a later confirmed bulk patch %o after an earlier single write fails',
    async (patch) => {
      const write = deferred<DomainOpResult>();
      const duplicate = { ...first, accountId: 'other' };
      const duplicateKey = domainKey(duplicate);
      const job = runningBulk({ outstandingTargets: [target] });
      stubApi({
        applyDomainOp: () => write.promise,
        startBulk: async () => job,
      });
      useAppStore.setState({ portfolio: [first, duplicate] });
      const store = useAppStore.getState();
      const single = store.applyDomainOp(target, lock, { locked: true });
      await store.startBulk([target], lock);
      store.applyBulkProgress({
        jobId: job.id,
        done: 1,
        total: 2,
        result: { target, status: 'ok', message: '', patch },
      });
      write.resolve({ target, status: 'failed', message: 'fixture' });
      await single;
      expect(useAppStore.getState().enriched[firstKey]).toMatchObject({
        ...first,
        ...patch,
      });
      expect(useAppStore.getState().enriched[duplicateKey]).toBeUndefined();
    },
  );

  it('keeps newer optimism above a prior success until the newer write settles', async () => {
    const firstWrite = deferred<DomainOpResult>();
    const laterWrite = deferred<DomainOpResult>();
    const apply = vi
      .fn<DombotApi['applyDomainOp']>()
      .mockReturnValueOnce(firstWrite.promise)
      .mockReturnValueOnce(laterWrite.promise);
    stubApi({ applyDomainOp: apply });
    useAppStore.setState({ portfolio: [first] });
    const store = useAppStore.getState();
    const earlier = store.applyDomainOp(target, lock, { locked: true });
    const later = store.applyDomainOp(
      target,
      { kind: 'lock', locked: false },
      { locked: false },
    );
    firstWrite.resolve({
      target,
      status: 'ok',
      message: '',
      patch: { locked: true },
    });
    await earlier;
    const during = selectDisplayedDetail(useAppStore.getState())[firstKey]
      ?.locked;
    laterWrite.resolve({ target, status: 'failed', message: 'fixture' });
    await later;
    expect(during).toBe(false);
    expect(useAppStore.getState().enriched[firstKey]?.locked).toBe(true);
  });

  it('preserves an acknowledged optimistic field on a legacy success without a patch', async () => {
    const write = deferred<DomainOpResult>();
    stubApi({ applyDomainOp: () => write.promise });
    useAppStore.setState({ portfolio: [first] });
    const pending = useAppStore
      .getState()
      .applyDomainOp(target, lock, { locked: true });
    const visible = selectDisplayedDetail(useAppStore.getState());
    useAppStore.setState({ refreshTick: 7 });
    expect(selectDisplayedDetail(useAppStore.getState())).toBe(visible);
    expect(visible[firstKey].locked).toBe(true);
    expect(useAppStore.getState().enriched[firstKey]).toBeUndefined();
    write.resolve({ target, status: 'ok', message: '' });
    await pending;
    expect(useAppStore.getState().enriched[firstKey].locked).toBe(true);
    expect(useAppStore.getState().optimisticDetail).toEqual({});
  });

  it('keeps a confirmed field visible when the previous speculative write acknowledges without a patch', async () => {
    const write = deferred<DomainOpResult>();
    const job = runningBulk({ outstandingTargets: [target] });
    stubApi({ applyDomainOp: () => write.promise, startBulk: async () => job });
    useAppStore.setState({ portfolio: [first] });
    const store = useAppStore.getState();
    const pending = store.applyDomainOp(target, lock, { locked: true });
    await store.startBulk([target], lock);
    store.applyBulkProgress({
      jobId: job.id,
      done: 1,
      total: 2,
      result: { target, status: 'ok', message: '', patch: { locked: false } },
    });
    expect(selectDisplayedDetail(useAppStore.getState())[firstKey].locked).toBe(
      false,
    );
    write.resolve({ target, status: 'ok', message: '' });
    await pending;
    expect(useAppStore.getState().enriched[firstKey].locked).toBe(false);
  });

  it('does not resurrect a row cleared while its write was in flight', async () => {
    const write = deferred<DomainOpResult>();
    stubApi({
      applyDomainOp: () => write.promise,
      clearAllCaches: async () => {},
    });
    useAppStore.setState({ portfolio: [first] });
    const store = useAppStore.getState();
    const pending = store.applyDomainOp(target, lock, { locked: true });
    await store.clearAllCaches();
    write.resolve({
      target,
      status: 'ok',
      message: '',
      patch: { locked: true },
    });
    await pending;
    expect(useAppStore.getState().enriched).toEqual({});
  });
});

describe('bulk eligibility uses confirmed row evidence', () => {
  it('can skip a confirmed value without confusing the same name at another account', async () => {
    const write = deferred<DomainOpResult>();
    const duplicate = { ...first, accountId: 'other' };
    stubApi({ applyDomainOp: () => write.promise });
    useAppStore.setState({
      portfolio: [first, duplicate],
      enriched: { [firstKey]: { ...first, locked: true } },
    });
    const pending = useAppStore
      .getState()
      .applyDomainOp(
        target,
        { kind: 'lock', locked: false },
        { locked: false },
      );
    const state = useAppStore.getState();
    const visible = selectDisplayedDetail(state)[firstKey];
    const result = bucketSelection(
      [visible, duplicate],
      lock,
      null,
      confirmedInventoryRows(state.portfolio, state.enriched),
    );
    write.resolve({ target, status: 'failed', message: 'fixture' });
    await pending;
    expect(visible.locked).toBe(false);
    expect(result.skipped.map(({ domain }) => domainKey(domain))).toEqual([
      firstKey,
    ]);
    expect(result.eligible).toEqual([duplicate]);
  });

  const operations: [DomainOp, Partial<Domain>][] = [
    [lock, { locked: true }],
    [{ kind: 'privacy', enabled: true }, { privacy: true }],
    [{ kind: 'autoRenew', enabled: false }, { autoRenew: false }],
  ];
  it.each(operations)(
    'keeps %o eligible when the matching value is only optimistic',
    async (op, patch) => {
      const write = deferred<DomainOpResult>();
      stubApi({ applyDomainOp: () => write.promise });
      useAppStore.setState({ portfolio: [first] });
      const pending = useAppStore.getState().applyDomainOp(target, op, patch);
      const displayed = selectDisplayedDetail(useAppStore.getState());
      const { portfolio, enriched } = useAppStore.getState();
      const result = bucketSelection(
        [displayed[firstKey]],
        op,
        null,
        confirmedInventoryRows(portfolio, enriched),
      );
      write.resolve({ target, status: 'failed', message: 'fixture' });
      await pending;
      expect(result.eligible).toEqual([displayed[firstKey]]);
      expect(result.skipped).toEqual([]);
    },
  );
});

it('keeps inventory identity in export when loaded detail carries stale identity fields', () => {
  const summary: Domain = {
    ...first,
    accountLabel: 'Current account',
    createdDateIssue: 'invalid',
  };
  const detail: Domain = {
    ...first,
    registrar: 'namecheap',
    accountId: 'old-account',
    accountLabel: 'Old account',
    domainName: 'provider-alias.example',
    locked: true,
    createdDate: new Date(0),
  };
  useAppStore.setState({
    portfolio: [summary],
    enriched: { [firstKey]: detail },
  });
  const rows = allDomainRows();
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    registrar: summary.registrar,
    accountId: summary.accountId,
    accountLabel: summary.accountLabel,
    domainName: summary.domainName,
    locked: true,
    createdDate: detail.createdDate,
  });
  expect(rows[0]).not.toHaveProperty('createdDateIssue');
});

it('writes confirmed registrar values to CSV while a speculative toggle remains visible', async () => {
  const write = deferred<DomainOpResult>();
  const saveTextFile = vi.fn<DombotApi['saveTextFile']>(async () => ({
    saved: true,
  }));
  stubApi({
    applyDomainOp: () => write.promise,
    getManualPrices: async () => ({}),
    saveTextFile,
  });
  useAppStore.setState({ portfolio: [first, other] });
  const pending = useAppStore
    .getState()
    .applyDomainOp(
      target,
      { kind: 'autoRenew', enabled: false },
      { autoRenew: false },
    );
  const displayed = selectDisplayedDetail(useAppStore.getState())[firstKey];
  const count = await exportAllDomains();
  const archive = {
    ...other,
    departed: true,
    createdDate: new Date('2019-01-01T00:00:00Z'),
  };
  const [scopeHeader, ...scopeRows] = parseCsv(
    await inventoryCsv([archive, displayed]),
  );
  expect(
    scopeRows.map((record) => record[scopeHeader.indexOf('Domain')]),
  ).toEqual([other.domainName, first.domainName]);
  expect(scopeRows[0][scopeHeader.indexOf('Created')]).toBe('2019-01-01');
  expect(scopeRows[1][scopeHeader.indexOf('Auto-renew')]).toBe('Yes');
  write.resolve({ target, status: 'failed', message: 'fixture' });
  await pending;
  const [header, ...records] = parseCsv(saveTextFile.mock.calls[0][0]);
  const firstExport = records.find(
    (record) => record[header.indexOf('Domain')] === first.domainName,
  );
  expect(count).toBe(2);
  expect(displayed.autoRenew).toBe(false);
  expect(firstExport?.[header.indexOf('Auto-renew')]).toBe('Yes');
});

it('writes cached Archive evidence consistently for registered, free and unresolved names', async () => {
  const names = [
    'known.archive.example',
    'free.archive.example',
    'unknown.archive.example',
    'unchecked.archive.example',
  ];
  const domainEvents: DomainEvent[] = names.map((name) => ({
    id: name,
    domain: name,
    type: 'removed',
    source: 'sync',
    date: '2026-11-25',
    createdAt: Date.parse('2026-11-25'),
    updatedAt: null,
    accountId: 'dynadot',
    expires: '2026-10-01',
  }));
  const known: RegistrationLookup = {
    domainName: names[0],
    registered: true,
    registrar: 'Current registrar example',
    registrarLabel: 'Current registrar',
    registrarIanaId: 42,
    created: '2020-01-03T00:00:00.000Z',
    expires: '2029-01-03T00:00:00.000Z',
    checkedAt: '2026-11-27T00:00:00.000Z',
  };
  const free: RegistrationLookup = {
    ...known,
    domainName: names[1],
    registered: false,
    registrar: null,
    registrarLabel: null,
    created: null,
    expires: null,
  };
  const saveTextFile = vi.fn<DombotApi['saveTextFile']>(async () => ({
    saved: true,
  }));
  stubApi({ getManualPrices: async () => ({}), saveTextFile });
  useAppStore.setState({
    domainEvents,
    registrationLookups: {
      [names[0]]: known,
      [names[1]]: free,
      [names[2]]: null,
    },
  });
  const count = await exportAllDomains();
  expect(count).toBe(4);
  const [header, ...records] = parseCsv(saveTextFile.mock.calls[0][0]);
  const row = (name: string) => {
    const record = records.find(
      (value) => value[header.indexOf('Domain')] === name,
    );
    return ['Registrar', 'Created', 'Expires', 'Status'].map(
      (column) => record?.[header.indexOf(column)],
    );
  };
  expect(row(names[0]).slice(0, 3)).toEqual([
    'Current registrar',
    '2020-01-03',
    '2029-01-03',
  ]);
  expect(row(names[1])).toEqual(['', '', '', 'Deleted']);
  expect(row(names[2]).slice(0, 3)).toEqual(['', '', '2026-10-01']);
  expect(row(names[3]).slice(0, 3)).toEqual(['', '', '2026-10-01']);
  const archived = allDomainRows();
  expect(
    archived.find((value) => value.domainName === names[2])
      ?.registrationPending,
  ).toBe(false);
  expect(
    archived.find((value) => value.domainName === names[3])
      ?.registrationPending,
  ).toBe(true);
  const [selectedHeader, ...selectedRows] = parseCsv(
    await inventoryCsv([
      archived.find((value) => value.domainName === names[0])!,
    ]),
  );
  expect(selectedRows).toHaveLength(1);
  expect(selectedRows[0][selectedHeader.indexOf('Expires')]).toBe('2029-01-03');
});

it('keeps newer registration evidence when an earlier request settles afterward', async () => {
  const name = first.domainName;
  const earlier = deferred<Record<string, RegistrationLookup>>();
  const lookupRegistrations = vi
    .fn<DombotApi['lookupRegistrations']>()
    .mockReturnValueOnce(earlier.promise)
    .mockResolvedValueOnce({
      [name]: {
        registered: false,
        registrar: null,
        created: null,
        expires: null,
        checkedAt: '2026-11-27T00:00:01.000Z',
      },
    })
    .mockRejectedValueOnce(new Error('fixture provider absent'));
  stubApi({ lookupRegistrations });
  const store = useAppStore.getState();
  const pending = store.loadRegistrationLookups([name]);
  await store.loadRegistrationLookups([name]);
  earlier.resolve({
    [name]: {
      registered: true,
      registrar: 'Old provider',
      created: null,
      expires: '2027-01-01',
      checkedAt: '2026-11-27T00:00:00.000Z',
    },
  });
  await pending;
  await store.loadRegistrationLookups([name, other.domainName]);
  expect(useAppStore.getState().registrationLookups).toMatchObject({
    [name]: { registered: false, checkedAt: '2026-11-27T00:00:01.000Z' },
    [other.domainName]: null,
  });
});
