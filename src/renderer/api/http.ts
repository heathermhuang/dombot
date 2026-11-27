import {
  CONNECTION_RESULT_HEADER,
  CONNECTION_RESULT_CONTRACT,
} from '../../shared/connection-contract';
import { hostPath } from '../lib/platform';
import type {
  ApiMethodName,
  BulkJob,
  BulkProgress,
  Domain,
  DombotApi,
  Revisions,
} from '../../shared/ipc';

// `window.api` for the web host: the same DombotApi the Electron preload
// exposes, over HTTP. Every request/response method is `POST /api/<name>`
// with `{ args }`; the Worker validates and dispatches through the same
// method table the desktop uses (src/worker/index.ts).
//
// What differs from the preload bridge:
//  - Events. There's no push channel, so the four `onX` subscriptions poll
//    `getRevisions` (fast while a bulk job runs, slow otherwise, paused when
//    the tab is hidden) and fire when a counter moves. The renderer then
//    refetches exactly as it does when Electron pushes.
//  - Bulk jobs. A Worker can't hold a loop, so this client drives a running
//    job by calling `stepBulk` until it finishes (see driveBulk).
//  - Browser-native bits: `openExternal` is window.open, `saveTextFile` is a
//    download, `getAppInfo` comes from the server with platform 'web'.
//  - Dates. Domains cross the wire as JSON, so ISO strings are revived here
//    (the Electron bridge's structured clone did that implicitly).

type Listener<T> = (payload: T) => void;

class HttpApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAt?: number,
  ) {
    super(message);
    this.name = 'HttpApiError';
  }
}

// Set by the bootstrap once the app is rendered behind a live session. Until
// then a 401 is just "not signed in yet" and must not trigger a reload (the
// login screen would loop).
let sessionActive = false;
export function setSessionActive(active: boolean): void {
  sessionActive = active;
}

type RequestArgs<K extends ApiMethodName> = Parameters<DombotApi[K]>;
type RequestResult<K extends ApiMethodName> = Awaited<ReturnType<DombotApi[K]>>;

async function call<K extends ApiMethodName>(
  method: K,
  ...args: RequestArgs<K>
): Promise<RequestResult<K>> {
  // JSON has no `undefined`: a trailing omitted optional would arrive as
  // `null` and fail the method's schema. Drop them; `invoke` pads them back.
  while (args.length > 0 && args[args.length - 1] === undefined) args.pop();
  const res = await fetch(hostPath(`/api/${method}`), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(method === 'connectRegistrarAccount'
        ? { [CONNECTION_RESULT_HEADER]: CONNECTION_RESULT_CONTRACT }
        : {}),
    },
    body: JSON.stringify({ args }),
    credentials: 'same-origin',
  });
  const body = (await res.json().catch(() => ({}))) as {
    result?: RequestResult<K>;
    error?: string;
  };
  if (!res.ok) {
    if (res.status === 401 && sessionActive) {
      // Session expired (or password rotated): back to the login screen.
      sessionActive = false;
      window.location.reload();
    }
    throw new HttpApiError(
      body.error ?? `${method} failed (${res.status})`,
      res.status,
      res.status === 429
        ? retryTime(res.headers.get('Retry-After'))
        : undefined,
    );
  }
  return body.result as RequestResult<K>;
}

function retryTime(value: string | null): number {
  const seconds = value?.trim() ? Number(value) : NaN;
  const at = Number.isFinite(seconds)
    ? Date.now() + seconds * 1_000
    : value
      ? Date.parse(value)
      : NaN;
  // Older gateways may omit Retry-After. Preserve their ten-minute budget.
  return Number.isFinite(at) && at > Date.now() ? at : Date.now() + 600_000;
}

let pricingRetryAt = 0;
const pricingRetryListeners = new Set<() => void>();
export const getPricingRetryAt = () => pricingRetryAt;
export function subscribePricingRetry(listener: () => void): () => void {
  pricingRetryListeners.add(listener);
  return () => {
    pricingRetryListeners.delete(listener);
  };
}
function setPricingRetryAt(at: number): void {
  if (pricingRetryAt === at) return;
  pricingRetryAt = at;
  for (const listener of pricingRetryListeners) listener();
}

// ── date revival ────────────────────────────────────────────────────────────

function reviveDomain<T extends Partial<Domain>>(d: T): T {
  const out = { ...d } as Partial<Domain>;
  if (out.createdDate != null) out.createdDate = new Date(out.createdDate);
  if (out.expirationDate != null)
    out.expirationDate = new Date(out.expirationDate);
  return out as T;
}

function reviveDomains<T extends { domains: Domain[] }>(p: T): T {
  return { ...p, domains: p.domains.map(reviveDomain) };
}

function reviveJob(job: BulkJob | null): BulkJob | null {
  if (!job) return null;
  return {
    ...job,
    results: job.results.map((r) =>
      r.patch ? { ...r, patch: reviveDomain(r.patch) } : r,
    ),
  };
}

// ── polling ─────────────────────────────────────────────────────────────────

const FAST_MS = 2_000;
const SLOW_MS = 15_000;

class Poller {
  private last: Revisions | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private busy = false;
  readonly listeners = {
    portfolio: new Set<Listener<void>>(),
    bulk: new Set<Listener<void>>(),
    approvals: new Set<Listener<void>>(),
  };

  constructor(private readonly isFast: () => boolean) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.tick();
    });
  }

  private hasListeners(): boolean {
    return Object.values(this.listeners).some((s) => s.size > 0);
  }

  schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    if (!this.hasListeners()) return;
    this.timer = setTimeout(
      () => void this.tick(),
      this.isFast() ? FAST_MS : SLOW_MS,
    );
  }

  async tick(): Promise<void> {
    if (!this.hasListeners()) return;
    if (this.busy || document.visibilityState !== 'visible') {
      this.schedule();
      return;
    }
    this.busy = true;
    try {
      const rev = await call('getRevisions');
      if (rev.renewalPricingPending) void driveRenewalPricing();
      if (this.last) {
        for (const kind of ['portfolio', 'bulk', 'approvals'] as const) {
          if (rev[kind] !== this.last[kind]) {
            for (const l of this.listeners[kind]) l();
          }
        }
      } else {
        // First baseline. It can come well after mount (a hidden tab doesn't
        // poll), so an approval that arrived in between would otherwise sit
        // unnoticed until the next change; re-checking is one small call.
        for (const l of this.listeners.approvals) l();
      }
      this.last = rev;
    } catch {
      // Transient; the next tick retries.
    } finally {
      this.busy = false;
      this.schedule();
    }
  }

  subscribe(kind: keyof Poller['listeners'], l: Listener<void>): () => void {
    this.listeners[kind].add(l);
    if (!this.timer) void this.tick();
    return () => {
      this.listeners[kind].delete(l);
    };
  }
}

// ── bulk driving ────────────────────────────────────────────────────────────

/** Whether this client is currently stepping a job (drives the poll rate). */
let driving: string | null = null;
let pricingDriving = false;
let pricingRetryTimer: ReturnType<typeof setTimeout> | undefined;

/** Read-only pricing work is persisted by the Worker. Open owner tabs advance
 * small batches even when another tab is selected; reloads resume the rest. */
async function driveRenewalPricing(): Promise<void> {
  if (pricingDriving || Date.now() < pricingRetryAt) return;
  clearTimeout(pricingRetryTimer);
  setPricingRetryAt(0);
  pricingDriving = true;
  try {
    for (;;) {
      const status = await call('stepRenewalPricing');
      if (status.remaining === 0) return;
      const wait = (status.nextAt ?? 0) - Date.now();
      if (wait > 0)
        await new Promise<void>((resolve) => setTimeout(resolve, wait));
    }
  } catch (error) {
    if (error instanceof HttpApiError && error.status === 429) {
      setPricingRetryAt(error.retryAt!);
      // Continue an already-running background job even if the tab is hidden.
      pricingRetryTimer = setTimeout(
        () => void driveRenewalPricing(),
        pricingRetryAt - Date.now(),
      );
    }
    // Revision polls resume persisted reads only after the quota resets.
  } finally {
    pricingDriving = false;
  }
}

const progressListeners = new Set<Listener<BulkProgress>>();
const finishedListeners = new Set<Listener<BulkJob>>();

/**
 * Steps a running job to completion from the browser: each `stepBulk`
 * returns the job after one slice plus when the next may start. Progress
 * events are synthesized from the results that arrived in each step, so the
 * renderer's existing handlers see the same stream the desktop pushes.
 */
async function driveBulk(jobId: string, seenResults: number): Promise<void> {
  if (driving) return;
  driving = jobId;
  let seen = seenResults;
  try {
    for (;;) {
      const { job, nextAt } = await call('stepBulk', jobId);
      const revived = reviveJob(job)!;
      for (let i = seen; i < revived.results.length; i++) {
        const p: BulkProgress = {
          jobId: revived.id,
          result: revived.results[i],
          done: i + 1,
          total: revived.total,
        };
        for (const l of progressListeners) l(p);
      }
      seen = revived.results.length;
      if (revived.status !== 'running') {
        for (const l of finishedListeners) l(revived);
        return;
      }
      const wait = nextAt === null ? 0 : Math.max(0, nextAt - Date.now());
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
  } catch (err) {
    console.error('[bulk] stepping stopped:', err);
  } finally {
    driving = null;
  }
}

// ── the api object ──────────────────────────────────────────────────────────

/** `openExternal` in a browser: a new tab. */
export function openExternalInBrowser(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** `saveTextFile` in a browser: a download. CSV gets a BOM for Excel. */
export function saveTextFileInBrowser(
  content: string,
  suggestedName: string,
): { saved: true; path: string } {
  const csv = /\.csv$/i.test(suggestedName);
  const blob = new Blob([csv ? '\ufeff' + content : content], {
    type: csv ? 'text/csv;charset=utf-8' : 'application/json',
  });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = suggestedName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
  return { saved: true, path: suggestedName };
}

export function createHttpApi(): DombotApi {
  const poller = new Poller(() => driving !== null || pricingDriving);
  const bind =
    <K extends ApiMethodName>(method: K) =>
    (...args: RequestArgs<K>) =>
      call(method, ...args);

  return {
    ping: bind('ping'),
    getAppInfo: bind('getAppInfo'),
    getReleaseFeed: bind('getReleaseFeed'),
    getUpdaterState: bind('getUpdaterState'),
    downloadUpdate: bind('downloadUpdate'),
    installUpdate: bind('installUpdate'),
    // A self-hosted instance's log is the Worker's (wrangler tail).
    showLogFile: async () => {},
    openExternal: async (url) => openExternalInBrowser(url),
    saveTextFile: async (content, suggestedName) =>
      saveTextFileInBrowser(content, suggestedName),

    hydrateFromCache: async () => {
      const snap = await call('hydrateFromCache');
      if (snap.portfolio?.renewalPricing?.remaining) void driveRenewalPricing();
      return {
        ...snap,
        portfolio: snap.portfolio ? reviveDomains(snap.portfolio) : null,
        detail: Object.fromEntries(
          Object.entries(snap.detail).map(([k, v]) => [k, reviveDomain(v)]),
        ),
      };
    },
    clearAllCaches: bind('clearAllCaches'),
    exportData: bind('exportData'),
    importData: bind('importData'),
    getPortfolioPricing: bind('getPortfolioPricing'),
    getRegistrarRenewalQuote: bind('getRegistrarRenewalQuote'),
    stepRenewalPricing: bind('stepRenewalPricing'),
    getManualPrices: bind('getManualPrices'),
    setManualPrice: bind('setManualPrice'),

    listPortfolio: async (refresh) => {
      const portfolio = await call('listPortfolio', refresh);
      if (portfolio.renewalPricing?.remaining) void driveRenewalPricing();
      return reviveDomains(portfolio);
    },
    syncRegistrar: async (name, accountId) => {
      const portfolio = await call('syncRegistrar', name, accountId);
      if (portfolio.renewalPricing?.remaining) void driveRenewalPricing();
      return reviveDomains(portfolio);
    },
    getDomainDetail: async (
      registrar,
      domainName,
      refresh = false,
      accountId,
      cacheOnly,
    ) => {
      const d = await call(
        'getDomainDetail',
        registrar,
        domainName,
        refresh,
        accountId,
        cacheOnly,
      );
      return d ? reviveDomain(d) : null;
    },
    applyDomainOp: async (target, op) => {
      const r = await call('applyDomainOp', target, op);
      return r.patch ? { ...r, patch: reviveDomain(r.patch) } : r;
    },
    getUrlForwarding: bind('getUrlForwarding'),
    getEmailForwarding: bind('getEmailForwarding'),
    getTransferOut: bind('getTransferOut'),

    startBulk: async (targets, op) => {
      const job = reviveJob(await call('startBulk', targets, op))!;
      void driveBulk(job.id, 0);
      return job;
    },
    cancelBulk: bind('cancelBulk'),
    getBulkJob: async () => {
      let job: BulkJob | null;
      try {
        job = reviveJob(await call('getBulkJob'));
      } catch (error) {
        // This probe runs at startup. A stale session must not force a fresh
        // sign-in just to open the app; job results remain protected server-side.
        if (error instanceof HttpApiError && error.status === 428) return null;
        throw error;
      }
      // Re-attach: if a job is still running (page reload mid-job), resume
      // stepping it from here.
      if (job?.status === 'running') void driveBulk(job.id, job.results.length);
      return job;
    },
    stepBulk: async (jobId) => {
      const s = await call('stepBulk', jobId);
      return { ...s, job: reviveJob(s.job)! };
    },
    onBulkProgress: (cb) => {
      progressListeners.add(cb);
      return () => {
        progressListeners.delete(cb);
      };
    },
    onBulkFinished: (cb) => {
      finishedListeners.add(cb);
      return () => {
        finishedListeners.delete(cb);
      };
    },

    getRegistrarCatalog: bind('getRegistrarCatalog'),
    connectRegistrarAccount: bind('connectRegistrarAccount'),
    createRegistrarAccount: bind('createRegistrarAccount'),
    renameRegistrarAccount: bind('renameRegistrarAccount'),
    removeRegistrarAccount: bind('removeRegistrarAccount'),
    testRegistrarAccount: bind('testRegistrarAccount'),
    getRegistrarMetadata: bind('getRegistrarMetadata'),
    getRegistrarCredentials: bind('getRegistrarCredentials'),
    saveRegistrarCredentials: bind('saveRegistrarCredentials'),
    getProxySettings: bind('getProxySettings'),
    saveProxySettings: bind('saveProxySettings'),
    removeProxySettings: bind('removeProxySettings'),
    testProxySettings: bind('testProxySettings'),
    setRegistrarEnabled: async (name, enabled, accountId) =>
      reviveDomains(
        await call('setRegistrarEnabled', name, enabled, accountId),
      ),

    // The host reports a relative endpoint (it doesn't know its public
    // origin); the browser does.
    getMcpInfo: async () => {
      const info = await call('getMcpInfo');
      return {
        ...info,
        url: info.url
          ? new URL(hostPath(info.url), window.location.href).href
          : '',
      };
    },
    listPendingApprovals: bind('listPendingApprovals'),
    resolveApproval: bind('resolveApproval'),
    listMcpClients: bind('listMcpClients'),
    revokeMcpClient: bind('revokeMcpClient'),
    onApprovalsChanged: (cb) => poller.subscribe('approvals', cb),
    onPortfolioChanged: (cb) => poller.subscribe('portfolio', cb),
    // No app menu in the browser.
    onSyncRequested: () => () => {},
    onNavigateRequested: () => () => {},

    getFolders: bind('getFolders'),
    createFolder: bind('createFolder'),
    updateFolder: bind('updateFolder'),
    reorderFolders: bind('reorderFolders'),
    deleteFolder: bind('deleteFolder'),
    assignFolder: bind('assignFolder'),

    getExchangeRates: bind('getExchangeRates'),
    getSettings: bind('getSettings'),
    updateSettings: bind('updateSettings'),
    getPurchases: bind('getPurchases'),
    setPurchase: bind('setPurchase'),
    setNotes: bind('setNotes'),
    previewDomainImport: bind('previewDomainImport'),
    importDomains: bind('importDomains'),
    getImportedDomains: bind('getImportedDomains'),
    updateImportedDomain: bind('updateImportedDomain'),
    getListPrices: bind('getListPrices'),
    setListPrices: bind('setListPrices'),
    getMarketCatalog: bind('getMarketCatalog'),
    listMarketAccounts: bind('listMarketAccounts'),
    connectMarketAccount: bind('connectMarketAccount'),
    renameMarketAccount: bind('renameMarketAccount'),
    linkMarketAccount: bind('linkMarketAccount'),
    setMarketVerification: bind('setMarketVerification'),
    setMarketAccountEnabled: bind('setMarketAccountEnabled'),
    getMarketCredentials: bind('getMarketCredentials'),
    saveMarketCredentials: bind('saveMarketCredentials'),
    removeMarketAccount: bind('removeMarketAccount'),
    syncMarketAccount: bind('syncMarketAccount'),
    getMarketListings: bind('getMarketListings'),
    getMarketSales: bind('getMarketSales'),
    getMarketTraffic: bind('getMarketTraffic'),
    writeMarketListings: bind('writeMarketListings'),
    pushMarketPrices: bind('pushMarketPrices'),
    startMarketBulk: bind('startMarketBulk'),
    advanceMarketBulk: bind('advanceMarketBulk'),
    cancelMarketBulk: bind('cancelMarketBulk'),
    deleteMarketListings: bind('deleteMarketListings'),
    relistMarketListings: bind('relistMarketListings'),
    refreshMarketListings: bind('refreshMarketListings'),
    requestMarketVerification: bind('requestMarketVerification'),
    setMarketSaleAuthCode: bind('setMarketSaleAuthCode'),
    sendMarketSaleMessage: bind('sendMarketSaleMessage'),
    getMarketListingDefaults: bind('getMarketListingDefaults'),
    setMarketListingDefaults: bind('setMarketListingDefaults'),
    setSale: bind('setSale'),
    getDomainEvents: bind('getDomainEvents'),
    markSold: bind('markSold'),
    setAlertsDismissed: bind('setAlertsDismissed'),
    setDeparturesDropped: bind('setDeparturesDropped'),
    setSaleTransferred: bind('setSaleTransferred'),
    deleteUserEvent: bind('deleteUserEvent'),
    deleteDomains: bind('deleteDomains'),
    getRegistrationQuote: bind('getRegistrationQuote'),
    lookupRegistrations: bind('lookupRegistrations'),

    getRevisions: bind('getRevisions'),
  };
}
