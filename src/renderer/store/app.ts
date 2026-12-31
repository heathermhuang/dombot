import { domainKey } from '../../shared/account-key';
import { preferRegistrationObservation } from '../../shared/registration-observation';
import { toAscii } from '../../shared/domain-name';
import { create } from 'zustand';
import { ExchangeRates } from '../../shared/exchange-rates';
import {
  emptyPortfolio,
  findPortfolioRow,
  mergeCachedPortfolioDetail,
  projectPortfolio,
} from './portfolio-snapshot';
import {
  discardAccountDetails,
  PortfolioDetailLoader,
  withoutAccountDetail,
} from './portfolio-detail';
import {
  acceptsBulkSnapshot,
  applyBulkSnapshot,
  mergeResult,
  countSingleMutation,
  withKnownBulkTargets,
} from './portfolio-writes';
import {
  settlePortfolioPatch,
  stagePortfolioPatch,
  type PortfolioDetailState,
} from './portfolio-optimism';
import type {
  ImportedDomain,
  ImportedDomainFields,
  ListPrice,
  ListPriceInput,
  DomainSpellingInput,
  DomainSpellingsResult,
  AppInfo,
  AppSettings,
  BulkJob,
  BulkProgress,
  Domain,
  DomainOp,
  DomainOpResult,
  DomainPurchase,
  DomainTarget,
  DomainTransferOut,
  DomainEvent,
  OwnershipItem,
  PurchaseInput,
  RegistrationLookup,
  SaleInput,
  Folder,
  FolderInput,
  FolderPatch,
  McpInfo,
  RegistrarMeta,
  RegistrarName,
  RegistrarSync,
  RenewalPriceInput,
  RenewalPricing,
} from '../../shared/ipc';
import type {
  MarketAccountView,
  MarketInfo,
  MarketListing,
  MarketSale,
  MarketTraffic,
} from '../../shared/markets';

/** Listings grouped by name: one name can be listed on several markets. */
function byDomain(listings: MarketListing[]): Record<string, MarketListing[]> {
  const out: Record<string, MarketListing[]> = {};
  for (const l of listings) (out[toAscii(l.name)] ??= []).push(l);
  return out;
}

/** Hard ceiling on any sync — if the main-process fetch hangs (a registrar API
 * that never responds), reject so the "Syncing…" state can't stick forever.
 * Each API request may take 90 seconds and be retried, and a big portfolio
 * makes many, so this sits well above that. */
const SYNC_TIMEOUT_MINUTES = 15;
const SYNC_TIMEOUT_MS = SYNC_TIMEOUT_MINUTES * 60 * 1000;
function withSyncTimeout<T>(p: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(`Sync timed out after ${SYNC_TIMEOUT_MINUTES} minutes`),
        ),
      SYNC_TIMEOUT_MS,
    );
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

const detailLoader = new PortfolioDetailLoader((...args) =>
  window.api.getDomainDetail(...args),
);
let bulkProgressRefresh: Promise<void> | null = null;
let domainWriteOrder = 0;

interface AppState extends ReturnType<typeof projectPortfolio> {
  appInfo: AppInfo | null;
  mcpInfo: McpInfo | null;
  loadAppInfo: () => Promise<void>;
  loadMcpInfo: () => Promise<void>;

  portfolioLoading: boolean;
  portfolioError: string | null;
  /** How the current portfolio arrived: restored from cache on launch, or a
   * live fetch. Gates work that should only follow an explicit refresh (e.g.
   * the Renewals page auto-fetching per-name prices). */
  portfolioSource: 'cache' | 'live' | null;
  /** Bumped on every live refresh so views can force-refresh their lazy data. */
  refreshTick: number;
  /** Live registrar metadata (configured flag + per-registrar sync state), from
   * `getRegistrarMetadata`. `null` until first loaded. Shared source of truth so
   * the Settings cards, status bar, and Domains empty state never disagree —
   * cached portfolio counts must not show when nothing is configured, and
   * configuring/syncing a registrar updates every surface immediately. */
  registrars: RegistrarMeta[] | null;
  /** Refresh `registrars` metadata from the main process. */
  loadRegistrars: () => Promise<void>;
  /** Sync one registrar's domains (e.g. after saving its credentials), merge the
   * result into the portfolio, refresh `registrars`, and return its sync state. */
  syncRegistrar: (
    name: RegistrarName,
    accountId?: string,
  ) => Promise<RegistrarSync>;
  /** Enable/disable an account (keeps credentials and cached data). Disabling hides its
   * domains and stops syncs; enabling re-syncs it. Updates the portfolio,
   * pricing, and registrar metadata to match. */
  setRegistrarEnabled: (
    name: RegistrarName,
    enabled: boolean,
    accountId?: string,
  ) => Promise<void>;
  /** Restore portfolio + detail + pricing from the on-disk cache
   * with no network calls. Call once on app launch. */
  hydrateFromCache: () => Promise<void>;
  /** Re-read the portfolio + detail cache after an out-of-band write (an MCP
   * tool) and overlay the changes onto the current view, so an open Domains
   * table reflects them without a manual Sync. Always re-read local settings
   * and metadata, and overlay the cache once a portfolio is in view. */
  applyPortfolioCacheUpdate: () => Promise<void>;
  /** Drop every on-disk cache and reset the in-memory portfolio to empty, so
   * the app returns to its unloaded state and the next Load re-fetches fresh. */
  clearAllCaches: () => Promise<void>;
  loadPortfolio: () => Promise<void>;

  // Lazy per-domain detail (nameservers/privacy/lock), keyed by `${registrar}:${domainName}`.
  // Some registrars' list endpoints omit these; we fetch full detail only for
  // on-screen rows that the list left without nameservers. See `enrichVisible`.
  enriched: Record<string, Domain>;
  optimisticDetail: PortfolioDetailState['optimisticDetail'];
  /** Domains whose detail fetch is currently in flight (for per-cell loading). */
  enriching: Record<string, boolean>;
  /** Fetch detail for on-screen rows. `force` re-fetches even cached rows and
   * bypasses the registrar/registry cache in main (used after a live refresh).
   * `background` queues paced registrars' rows behind on-screen ones. */
  enrichVisible: (
    domains: Domain[],
    force?: boolean,
    background?: boolean,
  ) => Promise<void>;
  /** True while a whole-portfolio detail (nameserver) load runs, so the
   * Nameservers filter can show that its groups aren't complete yet. */
  detailAllLoading: boolean;
  /** Enrich every domain still missing detail — the eager whole-portfolio load
   * that backs the Nameservers filter. */
  loadAllDetail: (domains: Domain[]) => Promise<void>;

  // Per-domain writes currently in flight, keyed `${registrar}:${domainName}`,
  // so a toggled cell can disable itself until the round trip settles.
  mutating: Record<string, boolean>;
  singleMutations: Record<string, number>;
  /**
   * Apply one domain operation at its registrar (see shared/ipc `DomainOp`).
   * With `optimistic`, the merged row reflects those fields immediately and
   * reverts if the outcome isn't `ok`; without it the row only updates from the
   * result's patch. The row is marked `mutating` for the round trip. Never
   * throws — a transport failure comes back as a `failed` result too, so
   * callers render one shape.
   */
  applyDomainOp: (
    target: DomainTarget,
    op: DomainOp,
    optimistic?: Partial<Domain>,
  ) => Promise<DomainOpResult>;

  // Outbound transfers read for pending sales' names, keyed like `enriched`:
  // whether the buyer's registrar has asked for the name (Sales' Approve
  // transfer). Read live, never persisted; null when there is none.
  transfersOut: Record<string, DomainTransferOut | null>;
  /** Read one name's transfer-out into `transfersOut`. A failed read stores
   *  nothing, so the row shows no Approve transfer. */
  loadTransferOut: (target: DomainTarget) => Promise<void>;

  // Annual renewal pricing, keyed by `${registrar}:${domainName}`. Backs the
  // Renewals dashboard and the Domains renewal column. Computed in main from
  // local data (base rates + TLD rates + Sync-captured quotes + manual
  // overrides); it arrives with the launch snapshot and is refreshed after
  // each Sync — there's no separate pricing fetch or refresh.
  pricing: Record<string, RenewalPricing>;
  /** Re-read the whole-portfolio pricing map from main (local, no network). */
  loadPricing: () => Promise<void>;
  /** The shipped archive plus the rates the host fetched since, for
   *  converting totals into the preferred currency (docs/exchange-rates.md). */
  exchangeRates: ExchangeRates;
  loadExchangeRates: () => Promise<void>;
  setManualPrice: (
    domain: string,
    price: RenewalPriceInput | null,
  ) => Promise<void>;

  // User-defined folders for organizing domains, plus the domain→folder map
  // (keyed `${registrar}:${domainName}`, the same key as `pricing`/`enriched`).
  // Folders are user data, not cache — `clearAllCaches` leaves them untouched.
  folders: Folder[];
  folderAssignments: Record<string, string>;
  /** Load folder definitions + assignments from disk. Called once on launch. */
  loadFolders: () => Promise<void>;
  createFolder: (input: FolderInput) => Promise<Folder>;
  updateFolder: (id: string, patch: FolderPatch) => Promise<void>;
  reorderFolders: (ids: string[]) => Promise<void>;
  /** Delete a folder; also drops any local assignments pointing at it. */
  deleteFolder: (id: string) => Promise<void>;
  /** Assign a domain to a folder, or unassign it with a null folderId. */
  assignFolder: (domainName: string, folderId: string | null) => Promise<void>;

  // User-adjustable app settings (e.g. the background-sync interval). `null`
  // until first loaded.
  settings: AppSettings | null;
  /** Load app settings from disk. Called once on launch. */
  loadSettings: () => Promise<void>;
  /** Set the background auto-sync interval in minutes (0 = off); applied live in
   * main. */
  setAutoSyncInterval: (minutes: number) => Promise<void>;
  /** Push a just-saved nameserver set to the front of the recent presets. */
  rememberNameservers: (nameservers: string[]) => Promise<void>;
  /** Turn the embedded MCP server on or off; applied live in main. */
  setMcpEnabled: (enabled: boolean) => Promise<void>;
  /** Turn the daily check for a newer release on or off. */
  setUpdateChecks: (enabled: boolean) => Promise<void>;
  /** Save the preferred currency and the on-screen number format. */
  saveMoneySettings: (
    patch: Pick<AppSettings, 'preferredCurrency' | 'numberFormat'>,
  ) => Promise<void>;

  /** Purchase records keyed by normalized domain name. */
  purchases: Record<string, DomainPurchase>;
  loadPurchases: () => Promise<void>;
  savePurchase: (input: PurchaseInput) => Promise<void>;
  saveSale: (input: SaleInput) => Promise<void>;
  saveNotes: (domainName: string, notes: string) => Promise<void>;

  /**
   * Names you own that no connected account reports, keyed by normalized
   * domain name. Reloaded with the event log, since a sync can take one over.
   */
  importedDomains: Record<string, ImportedDomain>;
  loadImportedDomains: () => Promise<void>;
  saveImportedDomain: (
    domainName: string,
    fields: ImportedDomainFields,
  ) => Promise<void>;

  /** Connected market accounts (Settings → Markets); null until loaded. */
  marketAccounts: MarketAccountView[] | null;
  /** Synced listings of enabled market accounts, by normalized domain name. */
  marketListings: Record<string, MarketListing[]>;
  /** The markets DomBot supports. */
  marketCatalog: MarketInfo[];
  /** Recorded market sales, newest first. */
  marketSales: MarketSale[];
  /** Traffic for the Markets page and the views/leads columns. */
  marketTraffic: MarketTraffic;
  loadMarkets: () => Promise<void>;
  /** Swap in the accounts a market API call returned, and reload listings. */
  setMarketAccounts: (accounts: MarketAccountView[]) => Promise<void>;
  /**
   * Re-read these names' listings on every enabled market account (Refresh
   * on Domains); resolves to the labels of accounts that couldn't be read.
   */
  refreshMarketListings: (names: string[]) => Promise<string[]>;
  /** Every enabled market account is syncing (Sync now, or Settings →
   * Markets' Sync all); one account's own sync shows on its card alone. */
  marketsSyncing: boolean;
  /**
   * While a Sync runs: each account it covers, keyed `kind:id`, and its last
   * attempt when the Sync began. Progress counts the accounts that have
   * attempted since (lib/sync-state.ts).
   */
  syncBaseline: Record<string, number | null> | null;
  /** Sync every enabled market account, then reload what they hold. A failed
   * account records its error on its card; this throws only when an account
   * ran out of time (it carries on in the background) or the call failed. */
  syncMarkets: () => Promise<void>;

  /** Asking prices keyed by normalized domain name. */
  listPrices: Record<string, ListPrice>;
  loadListPrices: () => Promise<void>;
  /** Set or clear (all amounts blank) asking prices in one write. */
  saveListPrices: (inputs: ListPriceInput[]) => Promise<void>;

  /** Your capitalization of names, keyed by normalized domain name. */
  domainSpellings: Record<string, string>;
  loadDomainSpellings: () => Promise<void>;
  /**
   * Set or clear capitalizations, and send them to the markets that show
   * one. Returns the market listings that refused it.
   */
  saveDomainSpellings: (
    inputs: DomainSpellingInput[],
  ) => Promise<DomainSpellingsResult['marketErrors']>;

  /**
   * Public registration for names on History, keyed by domain name; null for
   * a name that couldn't be looked up.
   */
  registrationLookups: Record<string, RegistrationLookup | null>;
  loadRegistrationLookups: (domainNames: string[]) => Promise<void>;

  /**
   * The domain event log: purchases, sales, and what sync saw. Ownership
   * (Owned / Archive) and the alerts are derived from it (shared/ownership.ts,
   * shared/sync-diff.ts).
   */
  domainEvents: DomainEvent[];
  loadDomainEvents: () => Promise<void>;
  /** Mark names Sold with no price, dated `date` (blank: today). */
  markSold: (items: OwnershipItem[], date?: string | null) => Promise<void>;
  setAlertsDismissed: (ids: string[], dismissed: boolean) => Promise<void>;
  setDeparturesDropped: (ids: string[], dropped: boolean) => Promise<void>;
  setSaleTransferred: (id: string, transferred: boolean) => Promise<void>;
  /** Undo one of your own events. */
  deleteUserEvent: (id: string) => Promise<void>;
  /** Delete: everything it holds about names no account holds. */
  deleteDomains: (domainNames: string[]) => Promise<void>;

  // The bulk job (main owns it; this mirrors it). One at a time.
  bulk: BulkJob | null;
  /** Start a job; rows in it read as `mutating` until their item lands. */
  startBulk: (targets: DomainTarget[], op: DomainOp) => Promise<BulkJob>;
  cancelBulk: () => Promise<void>;
  /** Re-read the current/last job from main (launch, or after navigating). */
  attachBulk: (live?: boolean) => Promise<void>;
  /** Event handlers wired once in App: overlay each item's patch on its row. */
  applyBulkProgress: (p: BulkProgress) => void;
  applyBulkFinished: (job: BulkJob) => void;
}

/** Renderer state and transitions over the shared host API. */
export const useAppStore = create<AppState>((set, get) => ({
  appInfo: null,
  mcpInfo: null,
  loadAppInfo: async () => {
    const appInfo = await window.api.getAppInfo();
    set({ appInfo });
  },
  loadMcpInfo: async () => {
    const mcpInfo = await window.api.getMcpInfo();
    set({ mcpInfo });
  },

  ...emptyPortfolio(),
  portfolioLoading: false,
  portfolioError: null,
  portfolioSource: null,
  refreshTick: 0,
  registrars: null,

  loadRegistrars: async () => {
    set({ registrars: await window.api.getRegistrarMetadata() });
  },

  syncRegistrar: async (name, accountId) => {
    const account = accountId ?? name;
    set((state) => ({
      enriched: withoutAccountDetail(state.enriched, account),
      optimisticDetail: withoutAccountDetail(state.optimisticDetail, account),
    }));
    const result = await withSyncTimeout(
      window.api.syncRegistrar(name, accountId),
    );
    // Merge the updated aggregate into the portfolio without disturbing other
    // registrars' lazily-loaded detail/pricing (those maps stay keyed by
    // registrar:domain and remain valid). A full "Sync domains" is what clears
    // them.
    detailLoader.invalidateAccount(account);
    set((state) => ({
      ...projectPortfolio(result, result.fetchedAt ?? Date.now()),
      ...discardAccountDetails(state, account),
      optimisticDetail: withoutAccountDetail(state.optimisticDetail, account),
      portfolioSource: state.portfolioSource ?? 'live',
      refreshTick: state.refreshTick + 1,
    }));
    // Refresh sync statuses (this registrar's lastSyncedAt/lastError) for the
    // Settings cards and the status-bar pill, and the pricing map so this
    // registrar's just-synced renewal prices show (local, no network).
    await get().loadRegistrars();
    await get().loadPricing();
    await get().loadDomainEvents();
    await get().loadFolders();
    const meta = get().registrars?.find(
      (r) => r.name === name && (!accountId || r.accountId === accountId),
    );
    return (
      meta?.sync ?? {
        lastSyncedAt: null,
        lastError: null,
        lastErrorAt: null,
        domainCount: 0,
        trackedSince: null,
      }
    );
  },

  setRegistrarEnabled: async (name, enabled, accountId) => {
    // Main flips the flag, then either re-syncs (enable) or hides the account's
    // cached data (disable), and returns the reassembled portfolio.
    const result = await withSyncTimeout(
      window.api.setRegistrarEnabled(name, enabled, accountId),
    );
    const account = accountId ?? name;
    detailLoader.invalidateAccount(account);
    set((state) => ({
      ...projectPortfolio(
        result,
        result.fetchedAt ?? state.portfolioLoadedAt ?? Date.now(),
      ),
      ...discardAccountDetails(state, account),
      optimisticDetail: withoutAccountDetail(state.optimisticDetail, account),
      portfolioSource: state.portfolioSource ?? 'live',
    }));
    // Reflect the enabled flag + any new sync status in the Settings cards and
    // status bar, and re-read pricing for the updated portfolio.
    await get().loadRegistrars();
    await get().loadPricing();
    await get().loadDomainEvents();
    await get().loadFolders();
  },

  hydrateFromCache: async () => {
    // Only hydrate before any live load — never clobber fresher data.
    if (get().portfolioSource !== null || get().portfolioLoading) return;
    const snapshot = await window.api.hydrateFromCache();
    if (!snapshot.portfolio) {
      // No registrar data, but imported names still have prices.
      if (get().portfolioSource === null) set({ pricing: snapshot.pricing });
      return;
    }
    // Don't overwrite a live load that landed while this was awaiting.
    if (get().portfolioSource !== null) return;

    const { portfolio, detail, pricing } = snapshot;
    set({
      ...projectPortfolio(portfolio),
      portfolioSource: 'cache',
      enriched: mergeCachedPortfolioDetail(portfolio.domains, detail),
      pricing,
    });
  },

  applyPortfolioCacheUpdate: async () => {
    // DomBot's own data isn't cache: an MCP tool can change history, folders,
    // notes, prices, imported names (read with the events) or an account's
    // enabled state before the portfolio has ever loaded, so re-read it all
    // unconditionally. Each is a local read, no network.
    const local = Promise.all([
      get().loadDomainEvents(),
      get().loadFolders(),
      get().loadPurchases(),
      get().loadListPrices(),
      get().loadDomainSpellings(),
      get().loadPricing(),
      get().loadRegistrars(),
      get().loadMarkets(),
      get().loadExchangeRates(),
    ]).then(() => undefined);
    // Before the first load there's nothing in view to overlay; the launch
    // hydrate path covers a fresh start.
    if (get().portfolioSource === null) return local;
    const snapshot = await window.api.hydrateFromCache();
    const portfolio = snapshot.portfolio;
    if (!portfolio) {
      set({
        portfolio: [],
        parkioSources: [],
        portfolioErrors: [],
        renewalPricing: null,
        portfolioRegistrars: [],
        enriched: {},
        optimisticDetail: {},
        // Imported names keep their prices without registrar data.
        pricing: snapshot.pricing,
      });
      return local;
    }
    set((state) => ({
      ...projectPortfolio(portfolio),
      enriched: mergeCachedPortfolioDetail(
        portfolio.domains,
        snapshot.detail,
        state.enriched,
      ),
    }));
    await local;
  },

  clearAllCaches: async () => {
    await window.api.clearAllCaches();
    detailLoader.invalidateAll();
    set({
      ...emptyPortfolio(),
      portfolioSource: null,
      portfolioError: null,
      enriched: {},
      optimisticDetail: {},
      enriching: {},
      pricing: {},
      detailAllLoading: false,
    });
    // Imported names aren't cache: re-read their prices. Market listings
    // were cache: re-read what's left.
    await Promise.all([get().loadPricing(), get().loadMarkets()]);
  },

  loadPortfolio: async () => {
    set({ portfolioLoading: true, portfolioError: null });
    try {
      const result = await withSyncTimeout(window.api.listPortfolio(true));
      // Fresh summary data invalidates any prior per-domain detail.
      detailLoader.invalidateAll();
      set((state) => ({
        ...projectPortfolio(result, result.fetchedAt ?? Date.now()),
        portfolioLoading: false,
        portfolioSource: 'live',
        refreshTick: state.refreshTick + 1,
        enriched: {},
        optimisticDetail: {},
        enriching: {},
        pricing: {},
        detailAllLoading: false,
      }));
      // Per-registrar sync statuses changed — refresh the shared metadata, and
      // re-read the pricing map: the sync just refreshed renewal quotes and the
      // prices are computed locally in main (no network).
      void get().loadRegistrars();
      void get().loadPricing();
      void get().loadDomainEvents();
      void get().loadFolders();
      void get().loadExchangeRates();
    } catch (err) {
      set({
        portfolioLoading: false,
        portfolioError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  enriched: {},

  optimisticDetail: {},
  enriching: {},
  mutating: {},
  singleMutations: {},
  applyDomainOp: async (target, op, optimistic) => {
    const key = domainKey(target);
    const order = ++domainWriteOrder;
    const startedWithRow = Boolean(findPortfolioRow(get(), key));
    set((state) => ({
      ...countSingleMutation(state, key, 1),
      ...(startedWithRow &&
        optimistic && {
          optimisticDetail: stagePortfolioPatch(state, key, order, optimistic),
        }),
    }));
    let result: DomainOpResult | undefined;
    try {
      result = await window.api.applyDomainOp(target, op);
      return result;
    } catch (err) {
      return {
        target,
        status: 'failed',
        message: err instanceof Error ? err.message : String(err),
      };
    } finally {
      set((state) => ({
        ...countSingleMutation(state, key, -1),
        ...settlePortfolioPatch(state, key, order, startedWithRow, result),
      }));
    }
  },
  transfersOut: {},
  loadTransferOut: async (target) => {
    try {
      const transfer = await window.api.getTransferOut(target);
      set((s) => ({
        transfersOut: { ...s.transfersOut, [domainKey(target)]: transfer },
      }));
    } catch {
      // Shown as nothing to approve.
    }
  },
  enrichVisible: (domains, force = false, background = false) =>
    detailLoader.enrich(domains, force, background, get, set),

  detailAllLoading: false,
  loadAllDetail: (domains) =>
    detailLoader.loadAll(() => get().enrichVisible(domains, false, true), set),

  pricing: {},
  loadPricing: async () => {
    const pricing = await window.api.getPortfolioPricing();
    set({ pricing });
  },
  exchangeRates: new ExchangeRates(),
  loadExchangeRates: async () => {
    set({
      exchangeRates: new ExchangeRates(await window.api.getExchangeRates()),
    });
  },
  setManualPrice: async (domain, price) => {
    await window.api.setManualPrice(domain, price);
    // The override changes one domain's price; re-read the whole map (local, no
    // network) so the dashboard totals and the row both reflect it.
    await get().loadPricing();
  },

  folders: [],
  folderAssignments: {},
  loadFolders: async () => {
    const { folders, assignments } = await window.api.getFolders();
    set({ folders, folderAssignments: assignments });
  },
  createFolder: async (input) => {
    const folder = await window.api.createFolder(input);
    set((state) => ({ folders: [...state.folders, folder] }));
    return folder;
  },
  updateFolder: async (id, patch) => {
    await window.api.updateFolder(id, patch);
    set((state) => ({
      folders: state.folders.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    }));
  },
  reorderFolders: async (ids) => {
    // Optimistic, so a dropped row doesn't jump back while the write lands;
    // mirrors the service (unlisted folders keep their order after the rest).
    const before = get().folders;
    const rank = new Map(ids.map((id, i) => [id, i]));
    const listed = before
      .filter((f) => rank.has(f.id))
      .sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    set({ folders: [...listed, ...before.filter((f) => !rank.has(f.id))] });
    try {
      await window.api.reorderFolders(ids);
    } catch (err) {
      set({ folders: before });
      throw err;
    }
  },
  deleteFolder: async (id) => {
    await window.api.deleteFolder(id);
    set((state) => {
      // Mirror the service: drop the folder and any assignments pointing at it.
      const folderAssignments: Record<string, string> = {};
      for (const [key, folderId] of Object.entries(state.folderAssignments)) {
        if (folderId !== id) folderAssignments[key] = folderId;
      }
      return {
        folders: state.folders.filter((f) => f.id !== id),
        folderAssignments,
      };
    });
  },
  assignFolder: async (domainName, folderId) => {
    await window.api.assignFolder(domainName, folderId);
    const key = toAscii(domainName);
    set((state) => {
      const folderAssignments = { ...state.folderAssignments };
      if (folderId === null) delete folderAssignments[key];
      else folderAssignments[key] = folderId;
      return { folderAssignments };
    });
  },

  settings: null,
  loadSettings: async () => {
    set({ settings: await window.api.getSettings() });
  },
  setAutoSyncInterval: async (minutes) => {
    const settings = await window.api.updateSettings({
      autoSyncIntervalMinutes: minutes,
    });
    set({ settings });
  },
  saveMoneySettings: async (patch) => {
    const settings = await window.api.updateSettings(patch);
    set({ settings });
  },
  purchases: {},
  loadPurchases: async () => {
    set({ purchases: await window.api.getPurchases() });
  },
  savePurchase: async (input) => {
    const saved = await window.api.setPurchase(input);
    void get().loadDomainEvents();
    const key = toAscii(input.domainName);
    set((state) => {
      const purchases = { ...state.purchases };
      if (saved) purchases[key] = saved;
      else delete purchases[key];
      return { purchases };
    });
  },
  saveNotes: async (domainName, notes) => {
    const saved = await window.api.setNotes(domainName, notes);
    const key = toAscii(domainName);
    set((state) => {
      const purchases = { ...state.purchases };
      if (saved) purchases[key] = saved;
      else delete purchases[key];
      return { purchases };
    });
  },
  saveSale: async (input) => {
    const saved = await window.api.setSale(input);
    void get().loadDomainEvents();
    const key = toAscii(input.domainName);
    set((state) => {
      const purchases = { ...state.purchases };
      if (saved) purchases[key] = saved;
      else delete purchases[key];
      return { purchases };
    });
  },
  importedDomains: {},
  loadImportedDomains: async () => {
    set({ importedDomains: await window.api.getImportedDomains() });
  },
  saveImportedDomain: async (domainName, fields) => {
    set({
      importedDomains: await window.api.updateImportedDomain(
        domainName,
        fields,
      ),
    });
    void get().loadPricing();
  },
  marketAccounts: null,
  marketListings: {},
  marketCatalog: [],
  marketSales: [],
  marketTraffic: { accountDays: [], domains: {}, byMarket: {} },
  loadMarkets: async () => {
    const [accounts, listings, catalog, sales, traffic] = await Promise.all([
      window.api.listMarketAccounts(),
      window.api.getMarketListings(),
      get().marketCatalog.length
        ? Promise.resolve(get().marketCatalog)
        : window.api.getMarketCatalog(),
      window.api.getMarketSales(),
      window.api.getMarketTraffic(),
    ]);
    set({
      marketAccounts: accounts,
      marketListings: byDomain(listings),
      marketCatalog: catalog,
      marketSales: sales,
      marketTraffic: traffic,
    });
  },
  setMarketAccounts: async (accounts) => {
    set({ marketAccounts: accounts });
    const [listings, sales] = await Promise.all([
      window.api.getMarketListings(),
      window.api.getMarketSales(),
    ]);
    set({ marketListings: byDomain(listings), marketSales: sales });
  },
  refreshMarketListings: async (names) => {
    const { failed } = await window.api.refreshMarketListings(names);
    set({ marketListings: byDomain(await window.api.getMarketListings()) });
    return failed;
  },
  marketsSyncing: false,
  syncBaseline: null,
  syncMarkets: async () => {
    set({ marketsSyncing: true });
    // One account at a time, as auto-sync does, each with its own time
    // budget: one account's traffic slice alone can take minutes. An account
    // that runs over keeps syncing in core (a later Sync joins it) while the
    // rest go ahead.
    let failure: unknown = null;
    try {
      const ids = (get().marketAccounts ?? [])
        .filter((a) => a.enabled && a.configured)
        .map((a) => a.id);
      for (const id of ids) {
        try {
          await get().setMarketAccounts(
            await withSyncTimeout(window.api.syncMarketAccount(id)),
          );
        } catch (err) {
          failure ??= err;
        }
      }
    } finally {
      // Whatever finished: traffic too, and the sold events a sync records.
      await Promise.all([get().loadMarkets(), get().loadDomainEvents()]).catch(
        () => {},
      );
      set({ marketsSyncing: false });
    }
    if (failure) throw failure;
  },
  listPrices: {},
  loadListPrices: async () => {
    set({ listPrices: await window.api.getListPrices() });
  },
  saveListPrices: async (inputs) => {
    set({ listPrices: await window.api.setListPrices(inputs) });
  },
  domainSpellings: {},
  loadDomainSpellings: async () => {
    set({ domainSpellings: await window.api.getDomainSpellings() });
  },
  saveDomainSpellings: async (inputs) => {
    const { spellings, marketErrors } =
      await window.api.setDomainSpellings(inputs);
    set({ domainSpellings: spellings });
    return marketErrors;
  },
  registrationLookups: {},
  loadRegistrationLookups: async (domainNames) => {
    if (domainNames.length === 0) return;
    const found = await window.api
      .lookupRegistrations(domainNames)
      .catch(() => ({}) as Record<string, RegistrationLookup>);
    set((state) => {
      const next = { ...state.registrationLookups };
      for (const [key, row] of Object.entries(found)) {
        next[key] = preferRegistrationObservation(key, next[key], row);
      }
      // A name left out couldn't be looked up, so Archive stops waiting on it.
      // An earlier answer for it stands.
      for (const name of domainNames) {
        const key = toAscii(name);
        if (next[key] === undefined) next[key] = null;
      }
      return { registrationLookups: next };
    });
  },
  domainEvents: [],
  loadDomainEvents: async () => {
    // A sync that writes events may also have taken imported names over.
    const [domainEvents, importedDomains] = await Promise.all([
      window.api.getDomainEvents(),
      window.api.getImportedDomains(),
    ]);
    set({ domainEvents, importedDomains });
  },
  markSold: async (items, date) => {
    set({ domainEvents: await window.api.markSold(items, date) });
    await get().loadPurchases();
  },
  setSaleTransferred: async (id, transferred) => {
    set({
      domainEvents: await window.api.setSaleTransferred(id, transferred),
    });
  },
  setDeparturesDropped: async (ids, dropped) => {
    set({ domainEvents: await window.api.setDeparturesDropped(ids, dropped) });
  },
  setAlertsDismissed: async (ids, dismissed) => {
    set({ domainEvents: await window.api.setAlertsDismissed(ids, dismissed) });
  },
  deleteUserEvent: async (id) => {
    set({ domainEvents: await window.api.deleteUserEvent(id) });
    await get().loadPurchases();
  },
  deleteDomains: async (domainNames) => {
    set({ domainEvents: await window.api.deleteDomains(domainNames) });
    await Promise.all([
      get().loadPurchases(),
      get().loadFolders(),
      get().loadPricing(),
      get().loadListPrices(),
      get().loadDomainSpellings(),
      get().loadImportedDomains(),
    ]);
  },
  setUpdateChecks: async (enabled) => {
    const settings = await window.api.updateSettings({
      updateChecks: enabled,
    });
    set({ settings });
  },
  setMcpEnabled: async (enabled) => {
    const settings = await window.api.updateSettings({ mcpEnabled: enabled });
    // The server starts/stops asynchronously in main; re-read its status so
    // the status bar and the MCP page reflect it.
    const mcpInfo = await window.api.getMcpInfo();
    set({ settings, mcpInfo });
  },
  bulk: null,
  startBulk: async (targets, op) => {
    const observed = get().bulk;
    const job = await window.api.startBulk(targets, op);
    set((state) => {
      const current = state.bulk;
      if (acceptsBulkSnapshot(observed, current, job)) {
        return applyBulkSnapshot(state, withKnownBulkTargets(job, targets));
      }
      // A newer snapshot from an older host may still need the start targets.
      if (current?.id === job.id && !current.outstandingTargets) {
        return applyBulkSnapshot(state, withKnownBulkTargets(current, targets));
      }
      return state;
    });
    return job;
  },
  cancelBulk: async () => {
    const job = get().bulk;
    if (job && job.status === 'running') await window.api.cancelBulk(job.id);
  },
  attachBulk: async (live = false) => {
    const observed = get().bulk;
    const job = await window.api.getBulkJob();
    set((state) =>
      acceptsBulkSnapshot(observed, state.bulk, job)
        ? applyBulkSnapshot(state, job, live)
        : state,
    );
  },
  applyBulkProgress: ({ jobId, done, result }) => {
    let needsSnapshot = false;
    set((state) => {
      const current = state.bulk;
      if (current?.id === jobId && current.status !== 'running') return state;
      if (current?.id !== jobId || done > current.results.length + 1) {
        needsSnapshot = true;
        return state;
      }
      if (done <= current.results.length) {
        // Already recorded, maybe from a redacted snapshot: keep its counts
        // and patch, but take an auth code this event carries.
        const held = current.results[done - 1];
        const merged = held && mergeResult(held, result);
        if (!merged || merged === held) return state;
        const results = [...current.results];
        results[done - 1] = merged;
        return { bulk: { ...current, results } };
      }
      const counts = { ...current.counts };
      counts[result.status] = (counts[result.status] ?? 0) + 1;
      return applyBulkSnapshot(state, {
        ...current,
        counts,
        results: [...current.results, result],
        outstandingTargets: undefined,
      });
    });
    if (needsSnapshot && !bulkProgressRefresh) {
      bulkProgressRefresh = get()
        .attachBulk(true)
        .catch(() => {
          // A later progress or completion event can reconcile.
        })
        .finally(() => {
          bulkProgressRefresh = null;
        });
    }
  },
  applyBulkFinished: (job) =>
    set((state) => {
      const current = state.bulk;
      if (
        current &&
        current.id !== job.id &&
        job.startedAt <= current.startedAt
      )
        return state;
      return acceptsBulkSnapshot(current, current, job)
        ? applyBulkSnapshot(state, job, true)
        : state;
    }),
  rememberNameservers: async (nameservers) => {
    const key = (set: string[]) => [...set].sort().join('\n');
    const current = get().settings?.recentNameservers ?? [];
    const recentNameservers = [
      nameservers,
      ...current.filter((s) => key(s) !== key(nameservers)),
    ].slice(0, 3);
    const settings = await window.api.updateSettings({ recentNameservers });
    set({ settings });
  },
}));
