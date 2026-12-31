import {
  afterInventoryFailure,
  authenticationFailed,
  automaticSyncHeld,
  credentialRecovery,
} from '../../shared/credential-recovery';
import { cappedRenewalFetch } from './capped-renewal';
import { withEvidence } from './renewal-evidence';
import {
  registrarDetailKey as detailKey,
  RENEWAL_PRICING_JOBS_NAMESPACE,
} from '../storage/names';
import {
  matchesWatch,
  readWatchQuote,
  advanceWatch,
  watchStatus,
  type WatchState,
} from './dynadot-watch';
import { portalObservations } from './pricing';
import { projectDynadotRestriction } from '../../shared/dynadot-circuit';
import { tldOf } from '../../shared/tlds';
import {
  recoverCreationDates,
  withCachedRegistryCreation,
} from './registry-creation';
import { mergeDomainDetail } from '../../shared/creation-date';
import {
  withParkioProjection,
  refreshParkioProjection,
  parkioProjection,
} from './parkio-projection';
import {
  readDynadotCooldownSource,
  readDynadotRateLimit,
} from '../../shared/dynadot-rate-limit';
import { protectRegistrar } from './registrar-errors';
import { API_TIMEOUT_MS } from '../api-timeout';

import { importedRows } from '../../shared/imported-domains';
import { getImportedDomains } from './imported-domains';
import {
  AbortError,
  NotImplementedError,
  OutcomeUnknownError,
  RateLimitError,
  RegistrarError,
  RegistrarClient,
  listPortfolio,
  redactSecrets,
  registrars,
  type OperationResult,
  type RegisterDomainInput,
  type Registrar,
  type RegistrarCredentials,
  type RegistrarName,
  type RequestOptions,
  type SetPrivacyOptions,
  type TransferDomainInput,
} from '@aoxborrow/registrar-client';
import {
  accountById,
  assertUniqueAccountLabel,
  createAccount,
  nextAccountLabel,
  saveAccountCredentials,
  isSavedAccount,
  listAccounts,
  registrarRouteSnapshot,
  retireAccountConnection,
} from './accounts';
import { domainKey } from '../../shared/account-key';
import { connectFailureMessage } from '../../shared/registrar-help';
import {
  assertDomainName,
  normalizeNameservers,
  toAscii,
} from '../../shared/domain-name';
import { qualifyRenewalDate } from '../../shared/renewal-date';
import { observedPricing } from '../../shared/renewal-price-age';
import { currencyInfo } from '../../shared/money';
import { expiryDay, type AccountHoldings } from '../../shared/sync-diff';
import { recordSync } from './domain-history';
import { serialByKey } from './serial-by-key';
import { getStoredCredentials } from './credentials';
import { captureRoutedRegistrarAuthority } from './registrar-authority';
import { createProxiedRegistrar, proxyFailureMessage } from './proxy-transport';
import {
  checkDispatchAuthority,
  withRequestAdmission,
  type DispatchClaim,
  type AdmissionAwareFetch,
  type FetchScope,
} from './request-admission';
import {
  createRegistrationAwareRegistrar,
  NamecomRegistrationCheck,
} from './namecom-registration';
import { namecomTransferEvidence } from './namecom-transfer-evidence';
import {
  createDynadotFetch,
  clearDynadotPricingCapabilities,
  prepareDynadotPricingReset,
} from './dynadot-transport';
import {
  commitNamespacePuts,
  commitNamespaceChangesIf,
  flushWrites,
  hydrateStores,
  matchPersistedDocuments,
  Namespace,
  type NamespaceDeleteScope,
  type NamespacePut,
} from '../storage/namespace';
import type { DocWriteCondition } from '../storage/doc-store';
import { recordSyncAttempt } from './sync-diagnostics';
import type { SyncTrigger } from '../../shared/sync-monitor';
import { broadcastPortfolioChanged } from '../events';
import { errorSummary } from './error-summary';
import { dynadotLimiter } from '../markets/dynadot';
import { removeMarketAccountsOf } from './markets/accounts';

import { consentIp } from './consent-ip';
import {
  recordsPrivacyConsent,
  reportsLock,
  reportsPrivacy,
} from '../../shared/domain-ops';
import {
  accountProxyRoute,
  candidateRouteChanged,
  getProxyProfile,
  isProxyRouteCurrent,
  proxyRouteSnapshot,
} from './proxy-profiles';
import { managedProxyFor } from './managed-proxy';
import {
  DEFAULT_PROXY_ID,
  proxySecrets,
  type ProxyRoute,
} from '../../shared/proxy';
import { resolveNameservers } from '../dns';
import { isRateLimitMessage } from '../../shared/rate-limit';
import {
  isRegistrarEnabled,
  refreshRegistrarEnablement,
  registrarEnablementCheck,
  setRegistrarEnabled,
} from './registrar-state';
import {
  prepareCachePut,
  prepareRegistrarAccountCacheRemoval,
  isStale,
  mergeCacheEntry,
  readAll,
  readEntry,
  readPersistedCacheEntry,
  type CacheEntry,
} from './cache';
import {
  resolvePricing,
  resolvePersistedPricing,
  prepareRegistrarPriceRemoval,
  prepareTldRate,
  usesPerNameQuote,
  supportsOwnedRenewalQuote,
  type RenewalQuote,
} from './pricing';
import {
  dummyNameForTld,
  planGoDaddyRenewalFetches,
  renewalFromGodaddyPricing,
  tldsNeedingPremiumFlags,
} from './godaddy-renewal-quotes';
import {
  OPTIONAL_SETTINGS_FEATURES,
  missingOptionalField,
} from '../../shared/registrar-fields';
import type {
  ConnectRegistrarResult,
  Domain,
  DomainTarget,
  RegistrarAccount,
  RegistrarConfigField,
  RegistrarDefinition,
  Portfolio,
  PortfolioErrorInfo,
  RegistrarMeta,
  RenewalPricing,
  RenewalPricingProgress,
} from '../../shared/ipc';

// A cached per-domain detail record: the domain's detail fields (nameservers,
// privacy, lock, creation date) plus an optional per-name renewal quote captured
// during Sync for the registrars that can price a specific owned domain. Keeping
// the quote here means one cache for all domain data — refreshed and cleared with
// the detail, never on a separate pricing schedule.
type DetailRecord = Partial<Domain> & {
  nameserversFetchedAt?: number;
  renewalQuote?: RenewalQuote;
  renewalQuoteFetchedAt?: number;
  previousRenewalQuote?: RenewalPricing['previousQuote'];
};

/** A detail record without its renewal quote — the domain-only view callers get. */
function withoutQuote(record: DetailRecord): Partial<Domain> {
  const rest = { ...record };
  delete rest.nameserversFetchedAt;
  delete rest.renewalQuote;
  delete rest.previousRenewalQuote;
  delete rest.renewalQuoteFetchedAt;
  delete rest.accountId;
  delete rest.accountLabel;
  return rest;
}

// Fields a registrar's detail call can't read, which registrar-client fills
// with a default instead. The list reports them, so detail must never cover
// the list row's value. Namecheap's getInfo has no auto-renew flag, so every
// Namecheap detail read came back "off". Mirrors registrar-client's
// per-provider `listOnlyFields`; a test keeps the two in step.
export const LIST_ONLY_FIELDS: Partial<
  Record<RegistrarName, readonly (keyof Domain)[]>
> = {
  namecheap: ['autoRenew'],
};

/** A detail record without the fields its registrar's list owns. */
function withoutListOnly<T extends Partial<Domain>>(
  registrar: RegistrarName | undefined,
  record: T,
): T {
  const fields = registrar ? LIST_ONLY_FIELDS[registrar] : undefined;
  if (!fields) return record;
  const rest = { ...record };
  for (const field of fields) delete rest[field];
  return rest;
}

/** True when a cached record holds a detail read, not only the renewal quote
 *  Sync stores (and the expiry dates Sync carries into it). A full read always
 *  has nameservers; a partial one has nameservers or a creation date. */
function hasDetail(record: DetailRecord): boolean {
  return Array.isArray(record.nameservers) || record.createdDate != null;
}

/** What a cached record adds over the list row, or null when it holds no
 *  detail read yet. */
function detailView(
  registrar: RegistrarName | undefined,
  record: DetailRecord,
): Partial<Domain> | null {
  if (!hasDetail(record)) return null;
  return withoutListOnly(registrar, withoutQuote(record));
}

/** Each account's registrar, for reading detail entries keyed by account. */
function registrarByAccount(): Map<string, RegistrarName> {
  return new Map(listAccounts().map((a) => [a.id, a.registrar]));
}

/** Out of quota at the registrar. registrar-client raises a RateLimitError,
 *  Namecheap's error 500000 ("Too many requests") included; the message test
 *  catches any provider that still words it in a plain Error. */
function isRateLimited(err: unknown): boolean {
  if (err instanceof RateLimitError) return true;
  return isRateLimitMessage(err instanceof Error ? err.message : String(err));
}

/** True when a listed date needs no write: the list omits it, or the cached
 *  value (a Date, or its JSON string once reloaded) is the same instant. */
function sameDate(
  listed: Date | null | undefined,
  cached: Date | string | null | undefined,
): boolean {
  if (listed == null) return true;
  return (
    cached != null && new Date(cached).getTime() === new Date(listed).getTime()
  );
}

/** A cached row: what the account's list returned. `assemblePortfolio`
 *  stamps the account and `source` on it. */
type CachedDomain = Omit<Domain, 'source'>;

/**
 * One registrar's slice of the portfolio, cached under the 'portfolio' namespace
 * keyed by registrar id (so each syncs independently). `lastSyncedAt` is the last
 * time domains were fetched *successfully*; `lastError` is the most recent
 * attempt's error (null when it succeeded), and `lastErrorAt` when it happened.
 * On a failed sync we keep the last-good `domains` and `lastSyncedAt`, and only
 * set the error.
 */
export interface RegistrarPortfolioEntry {
  authentication?: RegistrarMeta['sync']['authentication'];
  domains: CachedDomain[];
  externalRegistrations?: string[];
  lastSyncedAt: number | null;
  lastError: string | null;
  /** Absent in entries written before it was recorded. */
  lastErrorAt?: number | null;
  /** Account-local backoff. A successful sync replaces the whole entry. */
  inventoryFailures?: number;
  inventoryRetryAt?: number;
  recovery?: RegistrarMeta['sync']['recovery'];
}

/** Older bundles can contain raw transport errors with credentials in URLs
 * and echoed response bodies. Sanitize those before storing or displaying. */
function registrarErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const transport = message.match(
    /^(Request to|Failed to reach|Failed to parse JSON response from) '([^']+)'(?: failed with (?:HTTP )?(\d{3})| timed out after (\d+)ms)?/,
  );
  if (!transport) return message;
  if (transport[1] === 'Failed to reach') {
    const proxy = proxyFailureMessage(message);
    if (proxy) return proxy;
  }
  try {
    const url = new URL(transport[2]);
    const endpoint = `${url.origin}${url.pathname}`;
    if (transport[3])
      return `Request to '${endpoint}' failed with HTTP ${transport[3]}`;
    if (transport[4])
      return `Request to '${endpoint}' timed out after ${transport[4]}ms`;
    return `${transport[1]} '${endpoint}'`;
  } catch {
    return 'Registrar request failed.';
  }
}

/** Dates round-trip through JSON as ISO strings; revive them back to `Date`. */
function reviveCachedDomain<T extends Partial<Domain>>(d: T): T {
  const out = { ...d } as Partial<Domain>;
  if (out.createdDate != null) out.createdDate = new Date(out.createdDate);
  if (out.expirationDate != null)
    out.expirationDate = new Date(out.expirationDate);
  if (out.renewalDate != null) out.renewalDate = new Date(out.renewalDate);
  if (Array.isArray(out.nameservers))
    out.nameservers = normalizeNameservers(out.nameservers);
  return withCachedRegistryCreation(out as T);
}

function qualifiedDomainDates<T extends Partial<Domain>>(
  d: T,
  registrar = d.registrar,
): T {
  return reviveCachedDomain(qualifyRenewalDate(d, registrar));
}

// Cache one client per account so we don't rebuild it on every call.
type RegistrarRouteSnapshot = ReturnType<typeof registrarRouteSnapshot>;
interface RegistrarClientBinding {
  route: RegistrarRouteSnapshot;
  client: RegistrarClient;
  scopedFetch?: FetchScope;
}
interface ConnectedRegistrarClient extends RegistrarClientBinding {
  fingerprint: string;
}
const clients = new Map<string, ConnectedRegistrarClient>();
type InventorySyncOutcome = 'discarded' | RegistrarObservation | undefined;
const inventoryInFlight = new Map<string, Promise<InventorySyncOutcome>>();

const RENEWAL_QUOTE_STRATEGY = 'rest-single-search-v1';
interface RenewalPricingJob {
  watch?: WatchState;
  quoteStrategy?: string;
  syncedAt: number;
  pending: string[];
  failed: number;
  failures?: Record<string, { code: string; at: number }>;
  notBefore?: number;
  attempts?: number;
}
const renewalJobs = new Namespace<RenewalPricingJob>(
  RENEWAL_PRICING_JOBS_NAMESPACE,
  {
    cache: true,
    local: true,
  },
);
let incrementalRenewalPricing = false;
/** Workers advance read-only pricing in bounded requests; desktop keeps its
 * existing in-process sync. Jobs survive reloads and stay out of data exports. */
export function configureIncrementalRenewalPricing(enabled: boolean): void {
  incrementalRenewalPricing = enabled;
}

/** Reconcile cached holdings without a provider refresh. Older queues omitted
 * uniform TLDs; finished queues also need to notice quotes aging past 24 hours.
 * Retry the previous lookup strategy's failures once; retain their records
 * until success, and preserve order, attempts and the real cooldown. */
function currentRenewalJob(
  id: string,
  entry: RegistrarPortfolioEntry,
): RenewalPricingJob | null {
  if (entry.lastSyncedAt == null) return null;
  const saved = renewalJobs.get(id);
  const current = saved?.syncedAt === entry.lastSyncedAt ? saved : undefined;
  const retryPriorFailures = Boolean(
    current && current.quoteStrategy !== RENEWAL_QUOTE_STRATEGY,
  );
  const pending = new Set(current?.pending ?? []);
  const now = Date.now();
  for (const { domainName } of entry.domains) {
    if (current?.failures?.[domainName]) {
      if (retryPriorFailures) pending.add(domainName);
      continue;
    }
    const detail = readEntry<DetailRecord>('detail', detailKey(id, domainName));
    const quote = detail?.data.renewalQuote;
    const at = detail?.data.renewalQuoteFetchedAt ?? 0;
    const fresh =
      quote?.renewal != null &&
      Number.isFinite(quote.renewal) &&
      quote.renewal >= 0 &&
      currencyInfo(quote.currency) &&
      Number.isFinite(at) &&
      at <= now &&
      now - at < 24 * 60 * 60_000;
    if (!fresh) pending.add(domainName);
    else if (current && at >= current.syncedAt) {
      // Older two-write steps could durably save the quote before the queue.
      pending.delete(domainName);
    }
  }
  return {
    ...current,
    ...(saved?.watch ? { watch: saved.watch } : {}),
    syncedAt: entry.lastSyncedAt,
    quoteStrategy: RENEWAL_QUOTE_STRATEGY,
    pending: [...pending],
    failed: current?.failed ?? 0,
    ...(saved?.notBefore ? { notBefore: saved.notBefore } : {}),
  };
}

function currentRenewalJobs(): [string, RenewalPricingJob][] {
  return getActiveAccounts().flatMap((account) => {
    if (account.registrar !== 'dynadot') return [];
    const entry = readRegistrarEntry(account.id);
    const job = entry && currentRenewalJob(account.id, entry);
    return job ? [[account.id, job] as [string, RenewalPricingJob]] : [];
  });
}

function renewalIssues(job: RenewalPricingJob) {
  const keys = Object.keys(job.failures ?? {});
  const pending = new Set(job.pending);
  // A prior failed quote being retried is pending. Retain its failure record
  // until an actual successful read replaces it, and retain unattributed counts.
  let failed = Math.max(0, job.failed - keys.length);
  let unsupported = 0;
  for (const key of keys) {
    if (pending.has(key)) continue;
    if (job.failures?.[key].code === 'NotImplementedError') unsupported++;
    else failed++;
  }
  return { failed, unsupported };
}
export function getRenewalPricingStatus(): RenewalPricingProgress {
  const active = new Set(getActiveAccounts().map((a) => a.id));
  let remaining = 0;
  let blocked = 0;
  let failed = 0;
  let unsupported = 0;
  let nextAt = Infinity;
  for (const [id, job] of currentRenewalJobs()) {
    const entry = readRegistrarEntry(id);
    if (!active.has(id) || entry?.lastSyncedAt !== job.syncedAt) continue;
    const issues = renewalIssues(job);
    unsupported += issues.unsupported;
    failed += issues.failed;
    if (entry.lastError) {
      blocked += job.pending.length;
      continue;
    }
    remaining += job.pending.length;
    if (job.pending.length > 0) nextAt = Math.min(nextAt, job.notBefore ?? 0);
  }
  return {
    remaining,
    failed,
    ...(unsupported ? { unsupported } : {}),
    ...(blocked ? { blocked } : {}),
    ...(nextAt > Date.now() && Number.isFinite(nextAt) ? { nextAt } : {}),
  };
}

// Called exclusively by the signed, centrally budgeted pricing continuation.
// No enrollment comes from a caller or a domain in an HTTP request.
export async function enrolledDynadotPricing(
  workspace: string,
  scope: string,
  step: boolean,
) {
  const unavailable = {
    due: false,
    next: 0,
    oldest: 0,
    checked: 0,
    unsupported: 0,
    errors: 1,
    changes: [],
  };
  for (const account of getActiveAccounts()) {
    if (account.registrar !== 'dynadot') continue;
    const id = account.id,
      portal = portalObservations(id);
    if (portal.length !== 7) continue;
    const names = portal.map((r) => r.domain);
    const route = registrarRouteSnapshot(account),
      proxy = route.proxy;
    if (!proxy || account.proxyId) continue;
    const { apiKey, apiSecret } = resolveCredentials('dynadot', id);
    if (
      !apiKey ||
      !apiSecret ||
      !(await matchesWatch(scope, workspace, id, apiKey, proxy, names))
    )
      continue;
    const entry = readRegistrarEntry(id),
      now = Date.now();
    if (
      !entry?.lastSyncedAt ||
      entry.lastError ||
      entry.lastSyncedAt > now ||
      now - entry.lastSyncedAt > 2 * 86400000 ||
      inventoryInFlight.has(id)
    )
      break;
    if (
      !portal.every(
        (r) =>
          r.currency === 'USD' &&
          r.observedAt > 0 &&
          r.observedAt <= now &&
          Number.isFinite(r.renewal) &&
          r.renewal > 0 &&
          entry.domains.filter(
            (d) =>
              d.domainName === r.domain &&
              !d.deleted &&
              d.expirationDate &&
              new Date(d.expirationDate).getTime() > now,
          ).length === 1,
      )
    )
      break;
    const job = currentRenewalJob(id, entry);
    if (!job) break;
    let state: WatchState =
      job.watch?.scope === scope
        ? job.watch
        : { scope, results: {}, changes: {} };
    const latest = portal.map((r) => {
      const d = readEntry<DetailRecord>(
        'detail',
        detailKey(id, r.domain),
      )?.data;
      if (
        d?.renewalQuote?.renewal != null &&
        d.renewalQuote.currency === 'USD' &&
        d.renewalQuoteFetchedAt &&
        d.renewalQuoteFetchedAt > r.observedAt &&
        d.renewalQuoteFetchedAt <= now
      )
        return {
          at: d.renewalQuoteFetchedAt,
          cents: Math.round(d.renewalQuote.renewal * 100),
        };
      return { at: r.observedAt, cents: Math.round(r.renewal * 100) };
    });
    const dates = latest.map((r) => r.at);
    const summary = (at: number) => ({
      ...watchStatus(state, names, dates, at, job.notBefore),
      nearExpiry: names.some((name, index) => {
        const expiry = entry.domains.find(
          (d) => d.domainName === name && !d.deleted,
        )?.expirationDate;
        return (
          expiry != null &&
          new Date(expiry).getTime() <= at + 30 * 86400000 &&
          at - dates[index] >= 7 * 86400000
        );
      }),
    });
    const dueIndex = names.findIndex(
      (n) => (state.results[n]?.next ?? 0) <= now,
    );
    if (!step || dueIndex < 0 || (job.notBefore ?? 0) > now)
      return {
        handled: false,
        watch: summary(now),
      };
    if (
      entry.recovery &&
      dynadotInventorySyncHeld(entry.recovery, 'scheduled', now)
    )
      break;
    const name = names[dueIndex];
    const authority = await captureRoutedRegistrarAuthority(id, route);
    if (!authority) break;
    const generation = generations.get(id) ?? 0;
    const publication = registrarObservation(id, () => generation, authority);
    const current = async () =>
      publication.active() &&
      (await publication.isCurrent()) &&
      readRegistrarEntry(id)?.lastSyncedAt === entry.lastSyncedAt &&
      isRegistrarEnabled(id);
    if (!(await current())) break;
    const result = await readWatchQuote(
      id,
      name,
      proxy,
      apiKey,
      apiSecret,
      async () => {
        if (!(await current()))
          throw Error('Renewal check no longer authorized');
      },
    ).catch(() => ({ kind: 'retry' as const, delay: 600000, shared: false }));
    if (!(await current())) break;
    const at = Date.now();
    state = advanceWatch(
      state,
      names,
      name,
      result,
      latest[dueIndex].cents,
      at,
    );
    const puts: NamespacePut[] = [];
    if (result.kind === 'quoted') {
      puts.push(
        prepareRenewalQuote(id, name, {
          currency: 'USD',
          renewal: result.cents / 100,
        }),
      );
      dates[dueIndex] = at;
      job.pending = job.pending.filter((n) => n !== name);
      if (job.failures?.[name]) {
        job.failures = { ...job.failures };
        delete job.failures[name];
        job.failed = Math.max(0, job.failed - 1);
      }
    }
    if (result.kind === 'retry' && result.shared)
      job.notBefore = Math.max(job.notBefore ?? 0, state.results[name].next);
    puts.push(renewalJobs.prepareSet(id, { ...job, watch: state }));
    if (!(await publication.publish(puts, commitNamespacePuts))) break;
    if (result.kind === 'quoted') broadcastPortfolioChanged();
    return {
      handled: true,
      watch: summary(at),
    };
  }
  return { handled: false, watch: unavailable };
}

/** At most one quote per account per request. Never performs a paid operation.
 * A failed/crashed request leaves its pending read available for another step. */
export async function advanceRenewalPricing(
  deferForMs: () => number | undefined,
): Promise<RenewalPricingProgress> {
  if (!incrementalRenewalPricing) return getRenewalPricingStatus();
  const delayMs = deferForMs();
  if (delayMs !== undefined)
    return { ...getRenewalPricingStatus(), nextAt: Date.now() + delayMs };
  await refreshRegistrarEnablement();
  const jobs = new Map(currentRenewalJobs());
  const queued = renewalJobs.all();
  const accountIds = new Set([...Object.keys(queued), ...jobs.keys()]);
  const active = new Map(getActiveAccounts().map((a) => [a.id, a]));
  let changed = false;
  const results = await Promise.allSettled(
    [...accountIds].map(async (id) => {
      const account = active.get(id);
      const entry = readRegistrarEntry(id);
      const job = jobs.get(id) ?? queued[id];
      if (!account || entry?.lastSyncedAt !== job.syncedAt) {
        // Disabling suspends the queue. Credential retirement clears its data.
        if (isRegistrarEnabled(id)) await renewalJobs.delete(id);
        return;
      }
      const route = registrarRouteSnapshot(account);
      const authority = await captureRoutedRegistrarAuthority(id, route);
      if (!authority) return;
      let generation = generations.get(id) ?? 0;
      const publication = registrarObservation(id, () => generation, authority);
      const save = (puts: NamespacePut[]) =>
        publication.publish(puts, commitNamespacePuts);
      if (JSON.stringify(queued[id]) !== JSON.stringify(job)) {
        if (!(await save([renewalJobs.prepareSet(id, job)]))) return;
      }
      if (entry.lastError || inventoryInFlight.has(id)) return;
      const domain = job.pending[0];
      if (!domain || (job.notBefore ?? 0) > Date.now()) return;
      if (!entry.domains.some((d) => d.domainName === domain)) {
        changed =
          (await save([
            renewalJobs.prepareSet(id, {
              ...job,
              pending: job.pending.slice(1),
            }),
          ])) || changed;
        return;
      }
      if (!(await publication.isCurrent())) return;
      let quote: RenewalQuote | null = null;
      let failure: unknown;
      // Background slices don't spend minutes retrying one optional quote.
      try {
        const { client } = connectedRegistrar(account.registrar, id, route);
        generation = generations.get(id) ?? 0;
        if (!(await publication.isCurrent())) return;
        quote = await fetchRenewalQuote(
          account.registrar,
          domain,
          id,
          { retries: 0 },
          (error) => {
            failure = error;
          },
          client,
        );
      } catch (error) {
        failure = error;
        // An unavailable provider leaves the last saved quote visible.
      }
      if (
        renewalJobs.get(id)?.syncedAt !== job.syncedAt ||
        readRegistrarEntry(id)?.lastSyncedAt !== job.syncedAt ||
        !publication.active()
      )
        return;
      const restriction = readDynadotRateLimit(failure)?.circuit;
      const puts = restriction
        ? [
            prepareCachePut('portfolio', id, {
              ...entry,
              ...projectDynadotRestriction(
                restriction,
                entry.recovery?.attempts ?? 0,
                'pricing',
              ),
            }),
          ]
        : [];
      const queueCooldown =
        failure instanceof Error &&
        readDynadotCooldownSource(failure.message) !== undefined;
      if (
        (failure instanceof RateLimitError ||
          (failure instanceof RegistrarError && failure.shouldRetry())) &&
        (failure instanceof RateLimitError ||
          queueCooldown ||
          (job.attempts ?? 0) < 2)
      ) {
        // A global/provider throttle is not a per-domain quote failure.
        // After three real rejections, leave the queue intact and retry slowly.
        const seconds =
          failure instanceof RateLimitError
            ? Math.max(
                60,
                failure.retryAfter ?? 60,
                !queueCooldown && (job.attempts ?? 0) >= 2 ? 30 * 60 : 0,
              )
            : 30;
        changed =
          (await save([
            ...puts,
            renewalJobs.prepareSet(id, {
              ...job,
              notBefore: Math.max(
                Date.now() + seconds * 1000,
                restriction?.notBefore ?? 0,
              ),
              attempts: queueCooldown
                ? (job.attempts ?? 0)
                : Math.min(3, (job.attempts ?? 0) + 1),
            }),
          ])) || changed;
        return;
      }
      if (quote?.renewal != null)
        puts.push(prepareRenewalQuote(id, domain, quote));
      const failures = { ...job.failures };
      const wasFailed = Object.hasOwn(failures, domain);
      if (quote?.renewal == null)
        failures[domain] = {
          code: failure instanceof Error ? failure.name : 'quote_unavailable',
          at: Date.now(),
        };
      else delete failures[domain];
      changed =
        (await save([
          ...puts,
          renewalJobs.prepareSet(id, {
            ...job,
            pending: job.pending.slice(1),
            failed: Math.max(
              0,
              job.failed +
                (quote?.renewal == null
                  ? wasFailed
                    ? 0
                    : 1
                  : wasFailed
                    ? -1
                    : 0),
            ),
            failures,
            notBefore: 0,
            attempts: 0,
          }),
        ])) || changed;
    }),
  );
  if (changed) broadcastPortfolioChanged();
  const failedWrite = results.find((result) => result.status === 'rejected');
  if (failedWrite?.status === 'rejected') throw failedWrite.reason;
  await refreshRegistrarEnablement();
  return getRenewalPricingStatus();
}

/** Builds the provider behind a client. Hosts swap it to run the app against
 *  something other than the real registrars (the demo's in-memory one). */
export type RegistrarFactory = (
  name: RegistrarName,
  credentials: RegistrarCredentials,
  accountId: string,
) => Registrar;

let factory: RegistrarFactory | null = null;

/** Installs (or with null, removes) a replacement provider factory. Existing
 *  clients keep their provider until `resetRegistrarClients()`. */
export function configureRegistrarFactory(next: RegistrarFactory | null): void {
  factory = next;
}

function buildProvider(
  name: RegistrarName,
  credentials: RegistrarCredentials,
  accountId: string,
  proxy: ProxyRoute | null,
): { provider: Registrar; scopedFetch?: FetchScope } {
  if (factory) return { provider: factory(name, credentials, accountId) };
  let scopedFetch: FetchScope | undefined;
  const wrapFetch = (send: AdmissionAwareFetch) => {
    if (name === 'dynadot') {
      const paced = createDynadotFetch(
        send,
        {
          accountId,
          apiKey: credentials.apiKey ?? '',
          routeKey: JSON.stringify(proxy),
        },
        dynadotLimiter(accountId),
      );
      scopedFetch = paced.withAdmission;
      return paced;
    }
    scopedFetch = (admit) => withRequestAdmission(send, admit);
    return send;
  };
  const directFetch = proxy
    ? undefined
    : wrapFetch((input, init) => globalThis.fetch(input, init));
  const provider = proxy
    ? createProxiedRegistrar(name, credentials, proxy, wrapFetch)
    : createRegistrationAwareRegistrar(name, credentials, {
        timeout: API_TIMEOUT_MS,
        ...(name === 'dynadot' ? { fetch: directFetch } : {}),
      });
  return { provider, scopedFetch };
}
const generations = new Map<string, number>();
function invalidateAccount(id: string): void {
  inventoryInFlight.delete(id);
  clients.delete(id);
  generations.set(id, (generations.get(id) ?? 0) + 1);
}

/** All built-in registrar ids, e.g. "dynadot", "godaddy". */
export const registrarNames = Object.keys(registrars) as [
  RegistrarName,
  ...RegistrarName[],
];

// Settings the app collects beyond the library's `configFields`, in the account
// form's collapsed Optional section. GoDaddy advertises only its PAT but still
// reads these when they're passed: its v2 customer API (URL forwarding,
// transfers out) is keyed by a customer UUID, which the library looks up from
// the customer ID with the legacy key and secret, a lookup a PAT can't make.
// GoDaddy retires the key and secret in 2026. Expect v3 (PAT) routes for these
// by then, as auto-renew and transfer-lock got in Oct 2026; move to them and
// drop this section. Until then, the UUID never changes for an account (per
// GoDaddy's 403-on-v2 docs), so storing the one the save-time check looks up
// would leave the key and secret needed only at save. GoDaddy's docs show the
// lookup with a PAT, but live a PAT still gets 401 (checked 2026-11-03).
const OPTIONAL_CONFIG_FIELDS: Partial<
  Record<RegistrarName, RegistrarConfigField[]>
> = {
  godaddy: [
    {
      name: 'customerId',
      label: 'Customer Number',
      type: 'text',
      required: false,
      section: 'optional',
    },
    {
      name: 'apiKey',
      label: 'API Key (Legacy)',
      type: 'password',
      required: false,
      section: 'optional',
    },
    {
      name: 'apiSecret',
      label: 'API Secret (Legacy)',
      type: 'password',
      required: false,
      section: 'optional',
    },
  ],
};

// What saving an account's Optional settings tries first, and what it says when
// they don't work. GoDaddy: the Customer Number lookup its URL forwarding and
// transfers out make before each call, which uses all three settings (private
// in registrar-client 0.13, so reached by name).
const OPTIONAL_SETTINGS_CHECKS: Partial<
  Record<
    RegistrarName,
    {
      run: (provider: Registrar, options?: RequestOptions) => Promise<unknown>;
      failure: string;
    }
  >
> = {
  godaddy: {
    run: (provider, options) =>
      (
        provider as unknown as {
          resolveCustomerId(options?: RequestOptions): Promise<string>;
        }
      ).resolveCustomerId(options),
    failure:
      'GoDaddy couldn’t look up the Customer Number with this API Key and API Secret. Check the Optional settings.',
  },
};

/** Why the Optional settings in `values` don't work, or null when they do or
 *  aren't filled in. */
async function checkOptionalSettings(
  name: RegistrarName,
  provider: Registrar,
  values: RegistrarCredentials,
  options?: RequestOptions,
): Promise<string | null> {
  const check = OPTIONAL_SETTINGS_CHECKS[name];
  const fields = OPTIONAL_CONFIG_FIELDS[name] ?? [];
  if (!check || !fields.every((f) => values[f.name]?.trim())) return null;
  try {
    await check.run(provider, options);
    return null;
  } catch {
    return check.failure;
  }
}

/** True when the account has every Optional setting its registrar offers. */
function hasOptionalSettings(name: RegistrarName, accountId: string): boolean {
  const fields = OPTIONAL_CONFIG_FIELDS[name];
  return (
    !!fields?.length &&
    fields.every((f) => Boolean(resolveField(name, accountId, f.name)))
  );
}

/** The provider's capability list (core + extended `Feature` ids), less the
 *  features the account's Optional settings unlock while it lacks them
 *  (OPTIONAL_SETTINGS_FEATURES): all of those when no account is given. */
export function getRegistrarFeatures(
  name: RegistrarName,
  accountId?: string,
): readonly string[] {
  const unusable = OPTIONAL_SETTINGS_FEATURES[name];
  const features = registrars[name].features;
  if (!unusable || (accountId && hasOptionalSettings(name, accountId)))
    return features;
  return features.filter((f) => !unusable.includes(f));
}

/** The features usable on a domain's account (see getRegistrarFeatures),
 *  resolving the account when the target doesn't name one. */
export function getDomainFeatures(target: DomainTarget): readonly string[] {
  let accountId = target.accountId;
  if (!accountId) {
    try {
      accountId = resolveDomainAccount(target.registrar, target.domainName).id;
    } catch {
      // No single account: leave every feature in, so the operation resolves
      // the account again and reports why it can't, not the Optional settings.
      return registrars[target.registrar].features;
    }
  }
  return getRegistrarFeatures(target.registrar, accountId);
}

/** Resolve once before work starts. Labels never participate in routing. */
export function resolveAccount(
  name: RegistrarName,
  accountId?: string,
  domainName?: string,
): RegistrarAccount {
  const accounts = listAccounts().filter((a) => a.registrar === name);
  const configured = accounts.filter((a) => isConfigured(name, a.id));
  const target = domainName?.trim().toLowerCase();
  const owners = target
    ? listAccounts().filter((a) =>
        readRegistrarEntry(a.id)?.domains.some(
          (d) => d.domainName.toLowerCase() === target,
        ),
      )
    : [];
  let account: RegistrarAccount | undefined;
  if (accountId) {
    account = accountById(accountId);
    if (account.registrar !== name)
      throw new Error(
        `Account "${accountId}" does not belong to registrar "${name}".`,
      );
  } else {
    const ownersHere = owners.filter((a) => a.registrar === name);
    const matches = ownersHere.filter(
      (a) => configured.some((c) => c.id === a.id) && isRegistrarEnabled(a.id),
    );
    if (matches.length === 1) account = matches[0];
    else if (matches.length > 1)
      throw new Error(
        'Multiple accounts match. Pass accountId to disambiguate.',
      );
    // A single cached owner that isn't usable (disabled or missing credentials):
    // resolve to it so the caller gets the precise reason, not a misleading
    // "multiple accounts match" when only one account actually holds the domain.
    else if (ownersHere.length === 1) account = ownersHere[0];
    else if (ownersHere.length > 1 || configured.length > 1)
      throw new Error(
        'Multiple accounts match. Pass accountId to disambiguate.',
      );
    else
      account =
        configured[0] ?? (accounts.length === 1 ? accounts[0] : undefined);
  }
  if (!account)
    throw new Error(
      'No account selected. Configure an account in Settings or pass accountId.',
    );
  if (owners.length && !owners.some((a) => a.id === account.id))
    throw new Error(
      `Domain "${domainName}" is cached in a different account. Sync or select its owning account.`,
    );
  return account;
}

/** Validates a domain target before any cached read or provider operation. */
export function resolveDomainAccount(
  name: RegistrarName,
  domain: string,
  accountId?: string,
): RegistrarAccount {
  const account = resolveAccount(name, accountId, domain);
  requireActive(account);
  return account;
}

function requireActive(account: RegistrarAccount): void {
  if (!isRegistrarEnabled(account.id))
    throw new Error(`Account "${account.label}" is disabled.`);
  if (!isConfigured(account.registrar, account.id))
    throw new Error(
      `Missing credentials for "${account.label}" (configure in Settings).`,
    );
}

async function readConnectedRegistrar<T>(
  name: RegistrarName,
  accountId: string | undefined,
  read: (client: RegistrarClient, options?: RequestOptions) => Promise<T>,
): Promise<T> {
  const account = resolveAccount(name, accountId);
  const connection = await prepareDomainControlConnection(name, account.id);
  return readOnRegistrarConnection(connection, read);
}

/** Live pricing for the explicitly selected or inferred connected account. */
export function getRegistrarPricing(
  name: RegistrarName,
  tldOrDomain: string,
  accountId?: string,
) {
  return readConnectedRegistrar(name, accountId, (client, options) =>
    client.getPricing(tldOrDomain, options),
  );
}

export function checkRegistrarAvailability(
  name: RegistrarName,
  domains: string[],
  accountId?: string,
) {
  return readConnectedRegistrar(name, accountId, (client, options) =>
    client.checkAvailability(domains, options),
  );
}

/** Live provider inventory without a portfolio cache write. */
export async function listRegistrarDomains(
  registrar: RegistrarName,
  accountId?: string,
) {
  const account = resolveAccount(registrar, accountId);
  const connection = await prepareDomainControlConnection(
    registrar,
    account.id,
  );
  return readOnRegistrarConnection(connection, async (client, options) => {
    const domains = await client.listDomains(options);
    await requireRegistrarReadCurrent(connection);
    return (await recoverCreationDates(domains)).map((domain) => ({
      ...domain,
      registrar,
      accountId: account.id,
      accountLabel: account.label,
    }));
  });
}

export function getRegistrarDomainFallback(
  account: RegistrarAccount,
  domain: string,
) {
  return readConnectedRegistrar(
    account.registrar,
    account.id,
    (client, options) => client.getDomain(domain, options),
  );
}

export function getRegistrarNameserversFallback(
  account: RegistrarAccount,
  domain: string,
) {
  return readConnectedRegistrar(
    account.registrar,
    account.id,
    (client, options) => client.getNameservers(domain, options),
  );
}

/**
 * The registrar's own registration fee for this name, from `getPricing`.
 * `amount` is null when the registrar has no pricing API, or the quote
 * didn't include a registration fee. The amount is a plain decimal string.
 */
export async function getRegistrationQuote(
  name: RegistrarName,
  domainName: string,
  accountId?: string,
): Promise<{ amount: string | null; currency: string }> {
  let pricing;
  try {
    pricing = await getRegistrarPricing(name, domainName, accountId);
  } catch (err) {
    if (err instanceof NotImplementedError)
      return { amount: null, currency: 'USD' };
    throw err;
  }
  // A code DomBot doesn't know is no price, not a price in dollars.
  const info = currencyInfo(pricing.currency ?? 'USD');
  if (!info) return { amount: null, currency: 'USD' };
  const { code, decimals } = info;
  const registration = pricing.registration;
  if (
    typeof registration !== 'number' ||
    !Number.isFinite(registration) ||
    registration < 0
  ) {
    return { amount: null, currency: code };
  }
  return { amount: registration.toFixed(decimals), currency: code };
}

export function getRegistrarClient(
  name: RegistrarName,
  accountId?: string,
): RegistrarClient {
  return connectedRegistrar(name, accountId).client;
}

function connectedRegistrar(
  name: RegistrarName,
  accountId?: string,
  route?: RegistrarRouteSnapshot,
): ConnectedRegistrarClient {
  const account = resolveAccount(name, accountId);
  requireActive(account);
  const credentials = resolveCredentials(name, account.id);
  // An account may route through the fixed IP proxy. The route is folded into
  // the fingerprint below, so editing the proxy or flipping the account's
  // toggle rebuilds the client.
  route ??= registrarRouteSnapshot(account);
  const fingerprint = JSON.stringify([credentials, route.identity]);
  const previous = clients.get(account.id);
  if (previous?.fingerprint === fingerprint) return previous;
  if (previous) invalidateAccount(account.id);
  const connected = {
    ...buildAccountClient(name, credentials, account.id, route),
    fingerprint,
  };
  clients.set(account.id, connected);
  return connected;
}

function buildAccountClient(
  name: RegistrarName,
  credentials: RegistrarCredentials,
  accountId: string,
  route: RegistrarRouteSnapshot,
): RegistrarClientBinding {
  const { provider, scopedFetch } = buildProvider(
    name,
    credentials,
    accountId,
    route.proxy,
  );
  return {
    route,
    client: new RegistrarClient(
      protectRegistrar(provider, accountSecrets(accountId, route.proxy)),
    ),
    scopedFetch,
  };
}

/** Verify the host-managed route without changing a saved customer override,
 * credentials, cached holdings, or the client's route for concurrent jobs. */
export async function testRegistrarAccount(
  name: RegistrarName,
  accountId?: string,
  managedRoute = false,
) {
  if (!managedRoute)
    return readConnectedRegistrar(name, accountId, (client, options) =>
      client.testConnection(options),
    );
  const account = resolveAccount(name, accountId);
  requireActive(account);
  const route = registrarRouteSnapshot(account, { managedOnly: true });
  if (!route.proxy)
    throw new Error('No managed connection is configured for this registrar.');
  const client = buildAccountClient(
    name,
    resolveCredentials(name, account.id),
    account.id,
    route,
  );
  const connection = await authorizeRegistrarClient(account.id, client);
  return readOnRegistrarConnection(
    connection,
    (managed, options) => managed.testConnection(options),
    { retries: 0 },
  );
}

/** Every string that must never appear in this account's diagnostics. */
function accountSecrets(
  accountId: string,
  proxy?: ProxyRoute | null,
): Record<string, string | undefined> {
  const secrets: Record<string, string | undefined> = {
    ...getStoredCredentials(accountId),
  };
  const url =
    proxy === undefined
      ? getProxyProfile(
          listAccounts().find((a) => a.id === accountId)?.proxyId ??
            DEFAULT_PROXY_ID,
        )?.url
      : proxy?.url;
  proxySecrets(url).forEach((value, i) => (secrets[`proxy:${i}`] = value));
  return secrets;
}

export function getConfiguredRegistrars(): RegistrarName[] {
  return [
    ...new Set(
      listAccounts()
        .filter((a) => isConfigured(a.registrar, a.id))
        .map((a) => a.registrar),
    ),
  ];
}

export function getActiveAccounts(): RegistrarAccount[] {
  return listAccounts().filter(
    (a) => isConfigured(a.registrar, a.id) && isRegistrarEnabled(a.id),
  );
}

export function getActiveRegistrars(): RegistrarName[] {
  return [...new Set(getActiveAccounts().map((a) => a.registrar))];
}

// A registrar row needs a name to be a domain. A bad registrar response can
// list rows without one (NameBright did when its API changed casing); they'd
// show as blank rows and fail every per-domain call, so they're dropped on sync
// and on read (the latter for rows cached before this guard).
function hasDomainName(d: { domainName: string }): boolean {
  return typeof d.domainName === 'string' && d.domainName.trim() !== '';
}

/** One registrar's cached slice (dates revived), or null when never synced. */
function readRegistrarEntry(name: string): RegistrarPortfolioEntry | null {
  const cached = readEntry<RegistrarPortfolioEntry>('portfolio', name);
  if (!cached) return null;
  return {
    ...cached.data,
    lastError: cached.data.lastError
      ? redactSecrets(
          registrarErrorMessage(cached.data.lastError),
          accountSecrets(name),
        )
      : null,
    // Internal sync/error paths must retain the raw cached renewal field.
    // Qualification belongs only in the public read projection below.
    domains: cached.data.domains.filter(hasDomainName).map(reviveCachedDomain),
  };
}

/** Display-name map for every built-in registrar (id → e.g. "Dynadot"). */
function registrarLabelMap(): Record<string, string> {
  return Object.fromEntries(
    registrarNames.map((name) => [name, registrars[name].displayName]),
  );
}

/**
 * Assembles the aggregate portfolio from the per-registrar cache slices of every
 * *configured* registrar. `registrars` and the headline `fetchedAt` cover only
 * registrars that have synced successfully at least once (so counts reflect real
 * data); a configured registrar that only ever errored still contributes its
 * error. No network — pure cache read.
 */
function ownedRegistrarRows(
  entry: RegistrarPortfolioEntry,
  account: RegistrarAccount,
): CachedDomain[] {
  const external = new Set(entry.externalRegistrations);
  const evidence =
    account.registrar === 'namecom'
      ? namecomTransferEvidence(account.id)
      : undefined;
  if (evidence?.size) {
    const holdings = new Map(
      getActiveAccounts()
        .filter((row) => row.registrar === 'dynadot')
        .map((row) => [
          row.id,
          new Map(
            (readRegistrarEntry(row.id)?.domains ?? []).map((domain) => [
              toAscii(domain.domainName),
              expiryDay(domain.expirationDate),
            ]),
          ),
        ]),
    );
    for (const row of entry.domains) {
      const name = toAscii(row.domainName);
      const proof = evidence.get(name);
      if (!proof || expiryDay(row.expirationDate) !== proof.namecomExpiry)
        continue;
      const sponsorExpiry = holdings.get(proof.dynadotAccount)?.get(name);
      if (sponsorExpiry && sponsorExpiry >= proof.dynadotExpiry)
        external.add(name);
    }
  }
  return entry.domains.filter(
    (row) => hasDomainName(row) && !external.has(toAscii(row.domainName)),
  );
}

function assemblePortfolio(): Portfolio {
  const domains: Domain[] = [];
  const errors: PortfolioErrorInfo[] = [];
  const registrarIds: string[] = [];
  let fetchedAt: number | null = null;

  for (const account of getActiveAccounts()) {
    const name = account.registrar;
    const entry = readRegistrarEntry(account.id);
    if (!entry) continue;
    domains.push(
      ...ownedRegistrarRows(entry, account).map((d): Domain => ({
        ...qualifyRenewalDate(d, name),
        registrar: name,
        accountId: account.id,
        accountLabel: account.label,
        source: 'registrar',
      })),
    );
    if (entry.lastError)
      errors.push({
        registrar: name,
        accountId: account.id,
        accountLabel: account.label,
        message: entry.lastError,
      });
    if (entry.lastSyncedAt != null) {
      registrarIds.push(name);
      fetchedAt = Math.max(fetchedAt ?? 0, entry.lastSyncedAt);
    }
  }

  return {
    domains,
    errors,
    registrars: [...new Set(registrarIds)],
    registrarLabels: registrarLabelMap(),
    fetchedAt,
    ...(incrementalRenewalPricing
      ? { renewalPricing: getRenewalPricingStatus() }
      : {}),
  };
}

function dynadotInventorySyncHeld(
  recovery: NonNullable<RegistrarPortfolioEntry['recovery']>,
  trigger: SyncTrigger,
  now: number,
): boolean {
  const { restriction, retryAt, state } = recovery;
  return (
    (retryAt ?? 0) > now ||
    (restriction?.notBefore ?? 0) > now ||
    restriction?.state === 'attention_required' ||
    (trigger === 'scheduled' && state === 'failed' && !restriction)
  );
}

/**
 * Syncs one registrar's domains into the cache. On success we replace its slice
 * with the freshly-listed domains and stamp `lastSyncedAt`. On failure (missing
 * creds, or a per-registrar list error) we keep the last-good domains and
 * `lastSyncedAt` and only record `lastError`, so a transient failure doesn't blank
 * a registrar that was working.
 */
async function performInventorySync(
  account: RegistrarAccount,
  trigger: SyncTrigger,
  originalConnection?: DomainControlConnection,
): Promise<InventorySyncOutcome> {
  const startedAt = Date.now();
  let syncError: unknown;
  const { registrar: name, id: accountId } = account;
  let generation = generations.get(accountId) ?? 0;
  const prev = readRegistrarEntry(accountId);
  if (
    name === 'dynadot' &&
    prev?.recovery &&
    dynadotInventorySyncHeld(prev.recovery, trigger, Date.now())
  )
    return;
  const route = originalConnection
    ? undefined
    : registrarRouteSnapshot(account);
  const authority = route
    ? await captureRoutedRegistrarAuthority(accountId, route)
    : originalConnection;
  if (!authority) return 'discarded';
  const publication = registrarObservation(
    accountId,
    () => generation,
    authority,
  );
  if (!(await publication.isCurrent())) return 'discarded';
  const previousByName = new Map(
    (prev?.domains ?? []).map((d) => [d.domainName.toLowerCase(), d]),
  );
  let entry: RegistrarPortfolioEntry;
  try {
    const client =
      originalConnection?.client ??
      connectedRegistrar(name, accountId, route).client;
    generation = (generations.get(accountId) ?? 0) + 1;
    generations.set(accountId, generation);
    if (!(await publication.isCurrent())) return 'discarded';
    const { domains, errors } = await listPortfolio(
      [client],
      name === 'dynadot' ? { retries: 0 } : undefined,
    );
    if (!(await publication.isCurrent())) return 'discarded';
    const recovered = errors[0]?.error
      ? []
      : await recoverCreationDates(domains.filter(hasDomainName));
    const error = errors[0]?.error;
    const reportedNames = prev?.externalRegistrations?.length
      ? new Set(recovered.map((domain) => toAscii(domain.domainName)))
      : null;
    syncError = error;
    entry = error
      ? {
          domains: prev?.domains ?? [],
          externalRegistrations: prev?.externalRegistrations,
          lastSyncedAt: prev?.lastSyncedAt ?? null,
          lastError: registrarErrorMessage(error),
          lastErrorAt: Date.now(),
        }
      : {
          domains: recovered.map((d) =>
            mergeDomainDetail(
              previousByName.get(d.domainName.toLowerCase()) ?? d,
              d,
            ),
          ),
          externalRegistrations: prev?.externalRegistrations?.filter((domain) =>
            reportedNames?.has(domain),
          ),
          lastSyncedAt: Date.now(),
          lastError: null,
          lastErrorAt: null,
        };
  } catch (err) {
    syncError = err;
    entry = {
      domains: prev?.domains ?? [],
      externalRegistrations: prev?.externalRegistrations,
      lastSyncedAt: prev?.lastSyncedAt ?? null,
      lastError: registrarErrorMessage(err),
      lastErrorAt: Date.now(),
    };
  }
  if (!publication.active()) return 'discarded';
  if (entry.lastError) {
    entry.authentication = afterInventoryFailure(
      credentialRecovery(prev),
      authenticationFailed(syncError),
      entry.lastErrorAt!,
    );
    const failures = Math.min(8, (prev?.inventoryFailures ?? 0) + 1);
    const retryAfter =
      syncError instanceof RateLimitError ? syncError.retryAfter : undefined;
    entry.inventoryFailures = failures;
    entry.inventoryRetryAt =
      entry.authentication?.state === 'retry'
        ? entry.authentication.retryAt
        : Date.now() +
          Math.max(
            Math.min(6 * 3600, 300 * 2 ** (failures - 1)),
            retryAfter != null && Number.isFinite(retryAfter) ? retryAfter : 0,
          ) *
            1000;
  }
  const queueCooldown =
    syncError instanceof Error &&
    readDynadotCooldownSource(syncError.message) !== undefined;
  if (queueCooldown) entry.lastErrorAt = prev?.lastErrorAt ?? null;
  if (name === 'dynadot') {
    if (syncError instanceof RateLimitError) {
      // A recovered incident's old count is historical, including records
      // written by releases that retained it. Never spend a new retry budget
      // on a shared cooldown that sent no request to the registrar.
      const previousAttempts =
        prev?.recovery?.state === 'recovered'
          ? 0
          : (prev?.recovery?.attempts ?? 0);
      const restriction =
        readDynadotRateLimit(syncError)?.circuit ??
        (queueCooldown ? prev?.recovery?.restriction : undefined);
      if (restriction) {
        entry = {
          ...entry,
          ...projectDynadotRestriction(
            restriction,
            queueCooldown ? previousAttempts : previousAttempts + 1,
            'inventory',
          ),
        };
      } else {
        const attempts = queueCooldown
          ? previousAttempts
          : (trigger === 'scheduled' ? previousAttempts : 0) + 1;
        entry.recovery = {
          state: attempts >= 3 ? 'failed' : 'deferred',
          attempts,
          retryAt:
            Date.now() +
            Math.max(
              syncError.retryAfter != null &&
                Number.isFinite(syncError.retryAfter) &&
                syncError.retryAfter >= 0
                ? syncError.retryAfter
                : 60,
              60 * 2 ** Math.max(0, attempts - 1),
            ) *
              1000,
        };
        entry.lastError =
          attempts >= 3
            ? 'Dynadot rate limit: automatic inventory retries stopped after three attempts. Cached domains are preserved. Try Sync after the cooldown.'
            : 'Dynadot rate limit: inventory refresh is deferred. Cached domains are preserved; a scheduled retry is pending.';
      }
    } else if (!entry.lastError && prev?.lastError) {
      entry.recovery = {
        state: 'recovered',
        attempts: 0,
      };
    }
  }
  const successful = !entry.lastError && entry.lastSyncedAt != null;
  const job =
    successful && incrementalRenewalPricing && name === 'dynadot'
      ? currentRenewalJob(accountId, entry)
      : null;
  const puts = [prepareCachePut('portfolio', accountId, entry)];
  if (job) puts.push(renewalJobs.prepareSet(accountId, job));
  if (!(await publication.publish(puts))) return 'discarded';

  // A shared cooldown is a deferral, not another request/failure at Dynadot.
  if (name === 'dynadot' && !queueCooldown)
    recordSyncAttempt(
      {
        accountId,
        trigger,
        startedAt,
        at: Date.now(),
        durationMs: Date.now() - startedAt,
        ok: !entry.lastError,
        lastGoodAt: entry.lastSyncedAt,
        domains: entry.domains.length,
        route: account.proxyId
          ? 'custom'
          : managedProxyFor(name)
            ? 'managed'
            : 'direct',
      },
      syncError,
    );
  if (entry.lastError) {
    // The UI shows the message; the log keeps the class and status too.
    console.error(
      `[registrars] ${name} "${account.label}" sync failed: ${
        syncError === undefined ? entry.lastError : errorSummary(syncError)
      }`,
    );
  }

  if (successful) {
    const detailPuts: NamespacePut[] = [];
    // Older detail is overlaid on list rows by both the UI and MCP. Carry
    // reported expiry dates into that cache so an external renewal survives
    // the overlay. Keep detail-only fields, quotes and their age intact; a
    // list that omits a date must not erase a previously known value.
    for (const domain of entry.domains) {
      if (
        domain.createdDate == null &&
        domain.expirationDate == null &&
        domain.renewalDate == null
      )
        continue;
      const key = detailKey(accountId, domain.domainName);
      const cachedEntry = readEntry<DetailRecord>('detail', key);
      if (!cachedEntry) continue;
      const cached = cachedEntry.data;
      // Inventory dates do not turn a pricing-only cache entry into a detail read.
      const reconcileCreation = hasDetail(cached) && domain.createdDate != null;
      if (
        (!reconcileCreation ||
          sameDate(domain.createdDate, cached.createdDate)) &&
        sameDate(domain.expirationDate, cached.expirationDate) &&
        sameDate(domain.renewalDate, cached.renewalDate)
      )
        continue;
      const detail: DetailRecord = {
        ...cached,
        ...(reconcileCreation
          ? {
              createdDate: domain.createdDate,
              createdDateIssue: undefined,
              createdDateSource: domain.createdDateSource,
            }
          : {}),
        ...(domain.expirationDate != null
          ? { expirationDate: domain.expirationDate }
          : {}),
        ...(domain.renewalDate != null
          ? { renewalDate: domain.renewalDate }
          : {}),
      };
      detailPuts.push(
        prepareCachePut('detail', key, detail, cachedEntry.fetchedAt),
      );
    }
    for (let i = 0; i < detailPuts.length; i += 50) {
      if (!(await publication.publish(detailPuts.slice(i, i + 50))))
        return 'discarded';
    }
    // Refresh renewal quotes as part of the sync when the host has no job.
    if (!job) {
      await syncRenewalQuotes(
        name,
        ownedRegistrarRows(entry, account),
        accountId,
        publication,
      );
      if (!publication.active()) return 'discarded';
    }
  }
  return publication;
}

/** Coalesce overlapping reads of one account; a fleet pass can share a manual pull. */
function syncRegistrarInto(
  account: RegistrarAccount,
  trigger: SyncTrigger,
  originalConnection?: DomainControlConnection,
): Promise<InventorySyncOutcome> {
  const running = inventoryInFlight.get(account.id);
  if (running) return running;
  const work = performInventorySync(account, trigger, originalConnection);
  inventoryInFlight.set(account.id, work);
  const clear = () => {
    if (inventoryInFlight.get(account.id) === work)
      inventoryInFlight.delete(account.id);
  };
  void work.then(clear, clear);
  return work;
}

/** Select accounts before batching, so one recently refreshed account cannot
 * postpone its siblings. Provider-specific recovery deadlines take priority. */
export async function syncDueAccounts(intervalMs: number): Promise<boolean> {
  const now = Date.now();
  const due = getActiveAccounts().filter((account) => {
    const entry = readRegistrarEntry(account.id);
    if (automaticSyncHeld(credentialRecovery(entry), now)) return false;
    if (account.registrar === 'dynadot' && entry?.recovery) {
      if (dynadotInventorySyncHeld(entry.recovery, 'scheduled', now))
        return false;
      if (entry.lastError && entry.recovery.state !== 'recovered') return true;
    }
    if (entry?.lastError && entry.inventoryRetryAt != null) {
      return now >= entry.inventoryRetryAt;
    }
    if (
      account.registrar === 'dynadot' &&
      entry?.lastError &&
      /429|rate.?limit|too many/i.test(entry.lastError)
    )
      return true;
    const at = entry?.lastSyncedAt;
    return (
      at == null ||
      !Number.isFinite(at) ||
      at > now + 60_000 ||
      now - at >= intervalMs
    );
  });
  if (!due.length) return false;
  await refreshParkioProjection(false);
  await syncAccounts(due, 'scheduled');
  return true;
}

/**
 * Fetch a fresh per-name renewal quote for a domain (the premium-accurate price
 * a registrar reports for a domain you own), or null on any failure. Only called
 * for `usesPerNameQuote` registrars, so `getPricing` is always supported here.
 */
async function fetchRenewalQuote(
  name: RegistrarName,
  domain: string,
  accountId: string,
  opts?: RequestOptions,
  onError?: (error: unknown) => void,
  client?: RegistrarClient,
): Promise<RenewalQuote | null> {
  try {
    const pricing = await (
      client ?? getRegistrarClient(name, accountId)
    ).getPricing(domain, opts);
    const currency = currencyInfo(pricing.currency ?? 'USD')?.code;
    return {
      renewal:
        typeof pricing.renewal === 'number' &&
        Number.isFinite(pricing.renewal) &&
        pricing.renewal >= 0 &&
        currency
          ? pricing.renewal
          : null,
      currency: currency ?? 'USD',
    };
  } catch (err) {
    onError?.(err);
    console.warn(`[pricing] ${name} getPricing(${domain}) failed`, err);
    return null;
  }
}

function stopGoDaddyReads(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    'status' in error &&
    (error.status === 401 || error.status === 403 || error.status === 429)
  );
}

async function readGoDaddyQuote(
  client: RegistrarClient,
  domain: string,
  onStop?: () => void,
): Promise<RenewalQuote | null> {
  try {
    const ascii = toAscii(domain);
    const result = await client.getRenewalQuote(ascii, {
      retries: 0,
      timeout: 15_000,
    });
    if (
      result?.domain !== ascii ||
      result.period !== 1 ||
      !Number.isFinite(result.renewal) ||
      result.renewal < 0 ||
      result.renewal > 1e12 ||
      !currencyInfo(result.currency)
    )
      return null;
    return { renewal: result.renewal, currency: result.currency };
  } catch (error) {
    if (stopGoDaddyReads(error)) onStop?.();
    return null;
  }
}

/**
 * The account's own renewal rate for one TLD, from GoDaddy's v3 availability
 * price. Quotes a random unregistered name rather than an owned one: a taken
 * name usually comes back with no prices at all, which would leave the TLD on
 * the bundled list rate. Two dummies (in case one happens to be registered),
 * then an owned name as a last resort.
 */
async function fetchGodaddyTldRenewal(
  tld: string,
  ownedSample: string | undefined,
  accountId: string,
  publication: RegistrarObservation,
): Promise<number | null> {
  const names = [dummyNameForTld(tld), dummyNameForTld(tld), ownedSample];
  for (const domain of names) {
    if (!(await publication.isCurrent())) return null;
    if (!domain) continue;
    try {
      const pricing = await getRegistrarClient('godaddy', accountId).getPricing(
        domain,
        { retries: 0 },
      );
      const renewal = renewalFromGodaddyPricing(pricing);
      if (renewal != null) return renewal;
    } catch (err) {
      if (stopGoDaddyReads(err)) throw err;
    }
  }
  return null;
}

/** Bind reads, writebacks, and history to the same live registrar connection. */
function registrarObservation(
  accountId: string,
  generation: () => number,
  connection: Pick<DomainControlConnection, 'condition' | 'isCurrent'>,
) {
  const { condition } = connection;
  let discarded = false;
  const enabled = registrarEnablementCheck(accountId);
  const active = () =>
    !discarded && (generations.get(accountId) ?? 0) === generation();
  const isCurrent = async () => {
    if (!active()) return false;
    if (!(await connection.isCurrent())) discarded = true;
    return active();
  };
  const publish = async (
    changes: readonly NamespacePut[],
    write?: (changes: readonly NamespacePut[]) => Promise<void>,
  ) => {
    if (!active()) return false;
    if (condition) {
      const committed = await commitNamespaceChangesIf(changes, (documents) =>
        condition.commit(documents, enabled),
      );
      if (!committed) discarded = true;
      return committed;
    }
    if (!(await isCurrent())) return false;
    if (write) await write(changes);
    else await Promise.all(changes.map((change) => change.write()));
    return true;
  };
  return {
    active,
    isCurrent,
    publish,
    mergeOptions: { condition, collection: enabled },
    async write(prepare: () => NamespacePut | null) {
      if (!active()) return;
      const change = prepare();
      if (change) await publish([change]);
    },
  };
}

type RegistrarObservation = ReturnType<typeof registrarObservation>;

/**
 * During a sync, refresh renewal quotes. Gandi/Dynadot/Name.com quote per-name
 * on premium-capable TLDs. GoDaddy takes the v3 availability price, which is
 * quoted for the authenticated shopper (so any account discount is included):
 * one call per TLD to fill that account's TLD rate, plus a per-name call only
 * for names availability marked premium. Namecheap prices per TLD for the
 * authenticated user and reads premium renewals off its availability check
 * (see syncNamecheapRenewalQuotes).
 *
 * Missing flags leave an estimate. Individual checks use the owned endpoint
 * even when availability could not identify a premium name.
 */
async function syncRenewalQuotes(
  name: RegistrarName,
  domains: CachedDomain[],
  accountId: string,
  publication: RegistrarObservation,
): Promise<void> {
  if (name === 'godaddy') {
    await syncGoDaddyRenewalQuotes(domains, accountId, publication);
    return;
  }
  if (name === 'namecheap') {
    await syncNamecheapRenewalQuotes(domains, accountId, publication);
    return;
  }

  const todo = domains.filter((d) =>
    usesPerNameQuote(name, tldOf(d.domainName)),
  );
  if (todo.length === 0) return;

  const CONCURRENCY = 4;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (publication.active() && next < todo.length) {
      const d = todo[next++];
      if (!(await publication.isCurrent())) return;
      const quote = await fetchRenewalQuote(name, d.domainName, accountId);
      if (quote)
        await writeRenewalQuote(accountId, d.domainName, quote, publication);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, todo.length) }, worker),
  );
}

const AVAILABILITY_BATCH = 50;

async function syncGoDaddyRenewalQuotes(
  domains: CachedDomain[],
  accountId: string,
  publication: RegistrarObservation,
): Promise<void> {
  domains = domains.filter((row) => !row.deleted);
  if (domains.length === 0) return;

  const client = getRegistrarClient('godaddy', accountId);
  const premiumByDomain = new Map<string, boolean | undefined>();
  const needFlags = new Set(tldsNeedingPremiumFlags(domains));
  if (needFlags.size > 0) {
    const names = domains
      .filter((d) => needFlags.has(tldOf(d.domainName)))
      .map((d) => d.domainName);
    for (let i = 0; i < names.length; i += AVAILABILITY_BATCH) {
      if (!(await publication.isCurrent())) return;
      const chunk = names.slice(i, i + AVAILABILITY_BATCH);
      try {
        const results = await client.checkAvailability(chunk, { retries: 0 });
        for (const r of results) {
          premiumByDomain.set(r.domainName.toLowerCase(), r.premium);
        }
      } catch (error) {
        if (stopGoDaddyReads(error)) return;
        // Flags stay unknown — we fall back to one TLD sample.
      }
    }
  }

  const plan = planGoDaddyRenewalFetches(domains, premiumByDomain);
  for (const sample of plan.tldSamples) {
    if (!publication.active()) return;
    let renewal;
    try {
      renewal = await fetchGodaddyTldRenewal(
        sample.tld,
        !needFlags.has(sample.tld) ||
          premiumByDomain.get(sample.domain.toLowerCase()) === false
          ? sample.domain
          : undefined,
        accountId,
        publication,
      );
    } catch (error) {
      if (stopGoDaddyReads(error)) return;
      throw error;
    }
    if (!publication.active()) return;
    if (renewal != null) {
      await publication.write(() =>
        prepareTldRate('godaddy', sample.tld, renewal, accountId),
      );
    } else {
      // Leave any existing rate alone and let .base fill in; a failed quote is
      // not evidence the old rate is wrong.
      console.warn(`[pricing] GoDaddy .${sample.tld} renewal quote failed`);
    }
  }

  const CONCURRENCY = 4;
  let next = 0;
  let stopped = false;
  const worker = async (): Promise<void> => {
    while (!stopped && publication.active() && next < plan.premiums.length) {
      const domain = plan.premiums[next++];
      if (!(await publication.isCurrent())) return;
      if (stopped) return;
      const quote = await readGoDaddyQuote(client, domain, () => {
        stopped = true;
      });
      // A priceless quote is no better than nothing: storing it would only
      // pin an empty entry over the TLD rate on the next read.
      if (quote?.renewal != null)
        await writeRenewalQuote(accountId, domain, quote, publication);
    }
  };
  if (plan.premiums.length > 0) {
    await Promise.all(
      Array.from(
        { length: Math.min(CONCURRENCY, plan.premiums.length) },
        worker,
      ),
    );
  }
}

/**
 * Namecheap's renewal quotes: the account's TLD rates, then a per-name quote
 * for each premium name. A failed TLD pass skips the premium check, since it
 * most likely hit the rate limit.
 */
async function syncNamecheapRenewalQuotes(
  domains: CachedDomain[],
  accountId: string,
  publication: RegistrarObservation,
): Promise<void> {
  if (await syncNamecheapTldRates(domains, accountId, publication)) {
    await syncNamecheapPremiumQuotes(domains, accountId, publication);
  }
}

/**
 * Fill the account's TLD rates from Namecheap's users.getPricing, one call per
 * distinct TLD. That table is priced for the authenticated user: `Price` is
 * what the account pays (any discount included) and `RegularPrice` the list
 * price the base table already holds. The ICANN fee (`AdditionalCost`) is left
 * out, matching the base table. Calls run one at a time to stay well inside
 * Namecheap's per-minute limit, and the first failure ends the pass — it is
 * most likely that limit or a credential problem, and every later call would
 * fail the same way. A TLD that isn't priced keeps whatever rate it had.
 * Resolves true when every TLD was asked.
 */
async function syncNamecheapTldRates(
  domains: CachedDomain[],
  accountId: string,
  publication: RegistrarObservation,
): Promise<boolean> {
  const tlds = [
    ...new Set(domains.map((d) => tldOf(d.domainName)).filter(Boolean)),
  ];
  const client = getRegistrarClient('namecheap', accountId);
  for (const tld of tlds) {
    if (!(await publication.isCurrent())) return false;
    let pricing;
    try {
      // getPricing reads a dotted argument as a domain and keeps what follows
      // its first dot, so a bare multi-part TLD ("br.com") would be priced as
      // "com". Hand it a name instead.
      pricing = await client.getPricing(`example.${tld}`);
    } catch (err) {
      console.warn(`[pricing] Namecheap getPricing(${tld}) failed`, err);
      return false;
    }
    // TLD rates are USD; a quote in anything else would be misread.
    const currency = (pricing.currency ?? 'USD').toUpperCase();
    const renewal = pricing.renewal;
    if (typeof renewal === 'number' && currency === 'USD') {
      await publication.write(() =>
        prepareTldRate('namecheap', tld, renewal, accountId),
      );
    }
  }
  return publication.active();
}

/**
 * Per-name quotes for premium Namecheap names. domains.check flags premium
 * names and reports their own renewal price (`PremiumRenewalPrice`, USD,
 * without the ICANN fee), 50 names a call. Only TLDs that can carry premium
 * names are checked. A name the check calls standard drops any premium quote
 * it held, so it falls back to the TLD rate; a failed check leaves the rest
 * as they were, as does a result with no premium flag.
 */
async function syncNamecheapPremiumQuotes(
  domains: CachedDomain[],
  accountId: string,
  publication: RegistrarObservation,
): Promise<void> {
  const needFlags = new Set(tldsNeedingPremiumFlags(domains));
  const names = domains
    .filter((d) => needFlags.has(tldOf(d.domainName)))
    .map((d) => d.domainName);
  const client = getRegistrarClient('namecheap', accountId);
  for (let i = 0; i < names.length; i += AVAILABILITY_BATCH) {
    if (!(await publication.isCurrent())) return;
    const chunk = names.slice(i, i + AVAILABILITY_BATCH);
    let results;
    try {
      results = await client.checkAvailability(chunk);
    } catch (err) {
      console.warn('[pricing] Namecheap premium check failed', err);
      return;
    }
    if (!publication.active()) return;
    const byName = new Map(results.map((r) => [r.domainName.toLowerCase(), r]));
    for (const domain of chunk) {
      const result = byName.get(domain.toLowerCase());
      if (!result) continue;
      if (result.premium && typeof result.renewalPrice === 'number') {
        await writeRenewalQuote(
          accountId,
          domain,
          {
            renewal: result.renewalPrice,
            currency: 'USD',
          },
          publication,
        );
      } else if (result.premium === false) {
        await clearRenewalQuote(accountId, domain, publication);
      }
    }
  }
}

// Patched into an existing entry, so the detail keeps its fetchedAt: a quote
// is not a fresh detail read, and stamping one kept old detail from ever going
// stale. A new entry holds only the quote, which `hasDetail` doesn't count, so
// the name's detail still gets read.
function prepareRenewalQuote(
  accountId: string,
  domain: string,
  quote: RenewalQuote,
) {
  const key = detailKey(accountId, domain);
  const previous = readEntry<DetailRecord>('detail', key);
  const data: DetailRecord = {
    ...previous?.data,
    ...(previous?.data.renewalQuote?.renewal != null &&
    (previous.data.renewalQuote.renewal !== quote.renewal ||
      previous.data.renewalQuote.currency !== quote.currency)
      ? {
          previousRenewalQuote: {
            amount: previous.data.renewalQuote.renewal,
            currency: previous.data.renewalQuote.currency,
            at: previous.data.renewalQuoteFetchedAt,
          },
        }
      : {}),
    renewalQuote: quote,
    renewalQuoteFetchedAt: Date.now(),
  };
  return prepareCachePut('detail', key, data, previous?.fetchedAt);
}

function writeRenewalQuote(
  accountId: string,
  domain: string,
  quote: RenewalQuote,
  publication: RegistrarObservation,
): Promise<void> {
  return publication.write(() => prepareRenewalQuote(accountId, domain, quote));
}

// Preserve the age of the cached detail when the premium quote is removed.
async function clearRenewalQuote(
  accountId: string,
  domain: string,
  publication: RegistrarObservation,
): Promise<void> {
  const key = detailKey(accountId, domain);
  const previous = readEntry<DetailRecord>('detail', key);
  if (!previous?.data.renewalQuote) return;
  const data = { ...previous.data };
  delete data.renewalQuote;
  delete data.previousRenewalQuote;
  await publication.write(() =>
    prepareCachePut('detail', key, data, previous.fetchedAt),
  );
}

/** Domain names currently cached for one account. `synced` is true only after
 * a successful pull in this batch — a failure keeps the old list and is not a
 * starting point and not a diff. */
function holdingsOf(
  account: RegistrarAccount,
  synced: boolean,
): AccountHoldings {
  const entry = readRegistrarEntry(account.id);
  const expirations: Record<string, string> = {};
  for (const domain of entry?.domains ?? []) {
    const day = expiryDay(domain.expirationDate);
    if (day) expirations[toAscii(domain.domainName)] = day;
  }
  return {
    accountId: account.id,
    names: (entry?.domains ?? []).map((domain) => domain.domainName),
    expirations,
    known: entry != null && entry.lastSyncedAt != null,
    synced:
      synced &&
      entry != null &&
      entry.lastError == null &&
      entry.lastSyncedAt != null,
  };
}

interface CompletedInventory {
  account: RegistrarAccount;
  publication?: RegistrarObservation;
}

/** Preserve Name.com's raw account records, including DNS access and history.
 * Require a validated reply about the exact name before changing its status. */
async function reconcileNamecomRegistrations(
  inventories: CompletedInventory[],
): Promise<void> {
  const namecom = inventories.filter(
    ({ account }) => account.registrar === 'namecom',
  );
  if (!namecom.length) return;
  const otherNames = new Set(
    getActiveAccounts()
      .filter((account) => account.registrar !== 'namecom')
      .flatMap((account) =>
        (readRegistrarEntry(account.id)?.domains ?? []).map((row) =>
          toAscii(row.domainName),
        ),
      ),
  );
  for (const { account, publication } of namecom) {
    const entry = readRegistrarEntry(account.id);
    if (!entry || entry.lastError || entry.lastSyncedAt == null) continue;
    const external = new Set(entry.externalRegistrations);
    const names = [
      ...new Set(entry.domains.map((row) => toAscii(row.domainName))),
    ];
    const candidates = names.filter(
      (name) => otherNames.has(name) || external.has(name),
    );
    if (!candidates.length || !publication || !(await publication.isCurrent()))
      continue;
    const provider = getRegistrarClient(account.registrar, account.id).provider;
    if (!(provider instanceof NamecomRegistrationCheck)) continue;
    // Rotate the starting point for large overlapping inventories so each
    // refresh makes progress while provider traffic remains bounded.
    const offset =
      (Math.floor(entry.lastSyncedAt / 86_400_000) * 24) % candidates.length;
    const batch = [
      ...candidates.slice(offset),
      ...candidates.slice(0, offset),
    ].slice(0, 24);
    for (
      let start = 0;
      publication.active() && start < batch.length;
      start += 4
    ) {
      if (!(await publication.isCurrent())) break;
      await Promise.all(
        batch.slice(start, start + 4).map(async (name) => {
          try {
            const registered = await provider.isRegisteredAtName(name);
            if (registered === false) external.add(name);
            if (registered === true) external.delete(name);
          } catch {
            // An unavailable check preserves the last confirmed ownership.
          }
        }),
      );
    }
    const current = readEntry<RegistrarPortfolioEntry>('portfolio', account.id);
    if (
      !current ||
      current.data.lastSyncedAt !== entry.lastSyncedAt ||
      current.data.lastError
    )
      continue;
    const data = {
      ...current.data,
      externalRegistrations: names.filter((name) => external.has(name)),
    };
    await publication.write(() =>
      prepareCachePut('portfolio', account.id, data, current.fetchedAt),
    );
  }
}

/** Pull these accounts, then record arrivals, departures, moves, and renewals. */
async function syncAccounts(
  accounts: RegistrarAccount[],
  trigger: SyncTrigger = 'manual',
  originalConnection?: DomainControlConnection,
): Promise<void> {
  const outcomes = await Promise.all(
    accounts.map((account) =>
      syncRegistrarInto(
        account,
        trigger,
        account.id === originalConnection?.accountId
          ? originalConnection
          : undefined,
      ),
    ),
  );
  const completed = accounts.flatMap((account, index): CompletedInventory[] => {
    const publication = outcomes[index];
    return publication === 'discarded' ? [] : [{ account, publication }];
  });
  const refresh = async () => {
    // A concurrent connection edit owns the current portfolio and credentials.
    await flushWrites();
    await hydrateStores();
  };
  if (completed.length !== accounts.length) await refresh();
  await reconcileNamecomRegistrations(completed);
  // Only a completed observation on the same connection may advance history.
  const current = await Promise.all(
    completed.map(({ publication }) => publication?.isCurrent() ?? true),
  );
  if (current.some((value) => !value)) await refresh();
  const attempted = new Set(
    completed.filter((_, i) => current[i]).map(({ account }) => account.id),
  );
  const after = getActiveAccounts().map((account) =>
    holdingsOf(account, attempted.has(account.id)),
  );
  try {
    // Compared with what the last sync saw (registrar-last-sync), not the cache.
    await recordSync(after);
  } catch (err) {
    console.error('[domain-history] recording the sync failed', err);
  }
}

/**
 * The aggregated portfolio across every configured registrar, cache-backed.
 *
 * With `refresh` false we return the assembled cache verbatim (instant, no
 * network) — the launch/hydration path. With `refresh` true (the default, e.g.
 * the "Sync domains" button) we re-sync every configured registrar in parallel,
 * then return the assembled result.
 */
export async function getPortfolio(
  refresh = true,
  trigger: SyncTrigger = 'manual',
): Promise<Portfolio> {
  if (refresh) {
    await refreshParkioProjection(trigger === 'manual');
    // Only sync enabled registrars — a disabled one keeps its credentials but is
    // deliberately skipped.
    await syncAccounts(
      getActiveAccounts().filter((account) => {
        const auth = credentialRecovery(readRegistrarEntry(account.id));
        return trigger === 'scheduled'
          ? !automaticSyncHeld(auth, Date.now())
          : auth?.state !== 'paused';
      }),
      trigger,
    );
  }
  return withParkioProjection(assemblePortfolio());
}

/**
 * Syncs a single registrar (e.g. right after its credentials are saved) and
 * returns the updated aggregate portfolio, merged with every other registrar's
 * cached slice.
 */
export async function syncRegistrar(
  name: RegistrarName,
  accountId?: string,
  trigger: SyncTrigger = 'manual',
): Promise<Portfolio> {
  const account = resolveAccount(name, accountId);
  if (isConfigured(name, account.id)) {
    // A configured account keeps its cached slice even while disabled — the
    // portfolio just hides it (see setRegistrarEnabledCached, which never
    // clears). Only sync when it's actually enabled.
    if (isRegistrarEnabled(account.id)) await syncAccounts([account], trigger);
  } else {
    // Credentials are gone — drop the stale slice so it can't reappear.
    await clearRegistrarData(account.id);
  }
  return withParkioProjection(assemblePortfolio());
}

export async function setRegistrarEnabledCached(
  name: RegistrarName,
  enabled: boolean,
  accountId?: string,
): Promise<Portfolio> {
  const account = resolveAccount(name, accountId);
  await setRegistrarEnabled(account.id, enabled);
  invalidateAccount(account.id);
  if (enabled && isConfigured(name, account.id)) await syncAccounts([account]);
  return assemblePortfolio();
}

export async function removeRegistrarAccount(accountId: string): Promise<void> {
  await retireAccountConnection(accountId);
  invalidateAccount(accountId);
  // A market account on this account's key (Dynadot's) goes with it.
  await removeMarketAccountsOf(accountId);
  await clearDynadotPricingCapabilities(accountId, 'durable');
  await clearRegistrarData(accountId, 'durable');
}

/** Drop rebuildable observations for this registrar connection. */
async function clearRegistrarData(
  accountId: string,
  scope: NamespaceDeleteScope = 'hydrated',
): Promise<void> {
  await Promise.all(
    prepareRegistrarDataRemoval(accountId, scope).map((change) =>
      change.write(),
    ),
  );
}

function prepareRegistrarDataRemoval(
  accountId: string,
  scope: NamespaceDeleteScope,
) {
  return [
    ...prepareRegistrarPriceRemoval(accountId, scope),
    renewalJobs.prepareDelete(accountId, scope),
    ...prepareRegistrarAccountCacheRemoval(accountId, scope),
  ];
}

/** The cached portfolio (revived), or null when nothing has ever synced. */
export function getCachedPortfolio(): Portfolio | null {
  const anySynced = getActiveAccounts().some((account) =>
    readEntry('portfolio', account.id),
  );
  return anySynced ? assemblePortfolio() : null;
}

/**
 * Distinct registrars that hold `domainName` in the cached portfolio
 * (case-insensitive). Backs the MCP tools' automatic registrar resolution, so a
 * caller can act on a domain it owns without knowing which registrar holds it.
 * Normally one; empty when the domain isn't cached (never synced, or added
 * since the last sync), and more than one only if a stale cache still lists a
 * transferred-away domain at its old registrar too.
 */
export function findRegistrarsForDomain(domainName: string): RegistrarName[] {
  const target = domainName.trim().toLowerCase();
  const found = new Set<RegistrarName>();
  for (const d of getCachedPortfolio()?.domains ?? []) {
    if (d.domainName.toLowerCase() === target) {
      found.add(d.registrar as RegistrarName);
    }
  }
  return [...found];
}

// Only project fields that the newer successful list actually reports.
// In particular, empty nameserver placeholders, NameSilo list defaults
// and missing dates must not erase a detail reading. Never restamp a quote.
function preferInventory(
  view: Partial<Domain>,
  row: CachedDomain,
  registrar: RegistrarName,
  syncAt: number,
  dnsAt = 0,
) {
  if (row.nameservers?.length && syncAt > dnsAt)
    view.nameservers = normalizeNameservers(row.nameservers);
  if (registrar !== 'namesilo') {
    if (typeof row.autoRenew === 'boolean' && registrar !== 'namecheap')
      view.autoRenew = row.autoRenew;
    if (reportsLock(registrar) && typeof row.locked === 'boolean')
      view.locked = row.locked;
    if (reportsPrivacy(registrar) && typeof row.privacy === 'boolean')
      view.privacy = row.privacy;
    if (registrar !== 'namecheap' && row.status) view.status = row.status;
  }
  if (row.expirationDate != null)
    view.expirationDate = new Date(row.expirationDate);
  const { renewalDate } = qualifyRenewalDate(row, registrar);
  if (renewalDate != null) view.renewalDate = new Date(renewalDate);
}

function currentDetail(
  view: Partial<Domain>,
  accountId: string,
  name: string,
  registrar: RegistrarName,
  entry: CacheEntry<DetailRecord>,
) {
  const slice = readEntry<RegistrarPortfolioEntry>(
    'portfolio',
    accountId,
  )?.data;
  if (slice?.lastSyncedAt != null && slice.lastSyncedAt > entry.fetchedAt) {
    const listed = slice.domains.find(
      (d) =>
        hasDomainName(d) && d.domainName.toLowerCase() === name.toLowerCase(),
    );
    if (listed)
      preferInventory(
        view,
        listed,
        registrar,
        slice.lastSyncedAt,
        entry.data.nameserversFetchedAt,
      );
  }
  return view;
}

/** All cached per-domain detail partials, keyed `registrar:domain` (revived).
 *  The stored renewal quote is dropped — it feeds pricing, not the detail
 *  overlay — and an entry holding only a quote isn't detail, so it's left out
 *  and its row still gets read. */
export function getCachedDetail(): Record<string, Partial<Domain>> {
  const all = readAll<DetailRecord>('detail');
  const registrarOf = registrarByAccount();
  const out: Record<string, Partial<Domain>> = {};
  for (const [key, entry] of Object.entries(all)) {
    const accountId = key.slice(0, key.indexOf(':'));
    const view = detailView(registrarOf.get(accountId), entry.data);
    if (view) out[key] = qualifiedDomainDates(view, registrarOf.get(accountId));
  }
  // Walk the lists once, rather than searching the account for every key.
  for (const [id, { data }] of Object.entries(
    readAll<RegistrarPortfolioEntry>('portfolio'),
  )) {
    const registrar = registrarOf.get(id);
    if (!registrar || data.lastSyncedAt == null) continue;
    for (const row of data.domains) {
      const key = detailKey(id, row.domainName);
      if (out[key] && data.lastSyncedAt > all[key].fetchedAt)
        preferInventory(
          out[key],
          row,
          registrar,
          data.lastSyncedAt,
          all[key].data.nameserversFetchedAt,
        );
    }
  }
  return out;
}

/** One domain's cached detail (revived), or null when it was never fetched. */
export function getCachedDomainDetail(
  accountId: string,
  domainName: string,
): Partial<Domain> | null {
  const entry = readEntry<DetailRecord>(
    'detail',
    detailKey(accountId, domainName),
  );
  const view = entry
    ? detailView(registrarByAccount().get(accountId), entry.data)
    : null;
  if (!view || !entry) return null;
  const registrar = accountById(accountId).registrar;
  return currentDetail(
    qualifiedDomainDates(view, registrar),
    accountId,
    domainName,
    registrar,
    entry,
  );
}

/**
 * Renewal pricing for every cached portfolio domain, computed from local data
 * only (manual override → the quote captured at Sync → shopper TLD rate → the
 * bundled base rate). No network — backs the launch snapshot and the store's
 * post-sync refresh.
 */
export function getPortfolioPricing(): Record<string, RenewalPricing> {
  const cached = getCachedPortfolio();
  const portfolio = cached
    ? withParkioProjection(cached)
    : parkioProjection().length
      ? withParkioProjection({
          domains: [],
          fetchedAt: null,
          registrars: [],
          registrarLabels: {},
          errors: [],
        })
      : null;
  const out: Record<string, RenewalPricing> = {};
  // Imported names: your price, else the base rate when the registrar is one
  // DomBot knows. Keyed like their rows (`domainKey`).
  for (const d of importedRows(
    getImportedDomains(),
    portfolio?.domains ?? [],
  )) {
    out[domainKey(d)] = withEvidence(
      resolvePricing(d.registrar as RegistrarName, d.domainName),
    );
  }
  if (!portfolio) return out;
  const quotes = readAll<DetailRecord>('detail');
  for (const d of portfolio.domains) {
    const registrar = d.registrar as RegistrarName;
    const key = domainKey(d);
    const info = withEvidence(
      observedPricing(
        {
          ...resolvePricing(
            registrar,
            d.domainName,
            quotes[key]?.data.renewalQuote,
            d.accountId,
          ),
          accountId: d.accountId,
          ...(quotes[key]?.data.previousRenewalQuote
            ? { previousQuote: quotes[key].data.previousRenewalQuote }
            : {}),
        },
        quotes[key]?.data.renewalQuoteFetchedAt,
        readEntry<RegistrarPortfolioEntry>(
          'portfolio',
          d.accountId ?? d.registrar,
        )?.data.lastSyncedAt,
      ),
    );
    out[key] =
      (registrar === 'godaddy' ||
        info.source === 'tld' ||
        info.source === 'base') &&
      d.source === 'registrar' &&
      d.accountId &&
      !d.deleted &&
      supportsOwnedRenewalQuote(registrar, tldOf(d.domainName))
        ? { ...info, canCheckQuote: true }
        : info;
  }
  return out;
}

/** Qualify live quote results against the same connection used to send them. */
async function readDirectRenewalQuote(
  { registrar, id: accountId }: RegistrarAccount,
  domain: string,
  kind: 'held-name' | 'estimate',
): Promise<RenewalQuote | null | 'discarded'> {
  const exactPremium = kind === 'held-name' && registrar === 'namecheap';
  let binding: RegistrarClientBinding;
  try {
    binding = connectedRegistrar(registrar, accountId);
  } catch (error) {
    if (exactPremium) throw error;
    console.warn(`[pricing] ${registrar} getPricing(${domain}) failed`, error);
    return null;
  }

  const generation = generations.get(accountId) ?? 0;
  const { client, route } = binding;
  const authority = await captureRoutedRegistrarAuthority(accountId, route);
  if (!authority) return 'discarded';
  const observation = registrarObservation(
    accountId,
    () => generation,
    authority,
  );
  if (!(await observation.isCurrent())) return 'discarded';

  const options =
    kind === 'held-name' ? { retries: 0, timeout: 15_000 } : undefined;
  let quote: RenewalQuote | null;
  try {
    if (registrar === 'godaddy') {
      quote = await readGoDaddyQuote(client, domain);
    } else if (exactPremium) {
      const rows = await client.checkAvailability([domain], options);
      const match = rows.find((row) => toAscii(row.domainName) === domain);
      quote = match?.premium
        ? { renewal: match.renewalPrice ?? null, currency: 'USD' }
        : null;
    } else {
      quote = await fetchRenewalQuote(
        registrar,
        domain,
        accountId,
        options,
        undefined,
        client,
      );
    }
  } catch (error) {
    if (!(await observation.isCurrent())) return 'discarded';
    throw error;
  }
  return (await observation.isCurrent()) ? quote : 'discarded';
}

/** Current registrar quote for a held name, with no fallback or cache write. */
export async function getRegistrarRenewalQuote(
  target: DomainTarget,
): Promise<RenewalPricing | null> {
  const domain = assertDomainName(target.domainName);
  const account = resolveDomainAccount(
    target.registrar,
    domain,
    target.accountId,
  );
  const { id: accountId, registrar } = account;
  if (!supportsOwnedRenewalQuote(registrar, tldOf(domain))) return null;

  const entry = readRegistrarEntry(accountId);
  if (
    !entry ||
    !ownedRegistrarRows(entry, account).some(
      (row) => !row.deleted && toAscii(row.domainName) === domain,
    )
  ) {
    throw new Error(
      'Sync the selected registrar account before checking this domain.',
    );
  }

  const quote = await readDirectRenewalQuote(account, domain, 'held-name');
  if (
    quote === 'discarded' ||
    quote?.renewal == null ||
    !Number.isFinite(quote.renewal) ||
    quote.renewal < 0 ||
    quote.renewal > 1e12
  ) {
    return null;
  }
  return observedPricing(
    { ...quote, domain, registrar, accountId, source: 'api' },
    Date.now(),
    entry.lastSyncedAt,
  );
}

/**
 * A single domain's renewal price with a fresh per-name quote when the registrar
 * supports one, with the cached pricing fallbacks used by the MCP tool.
 */
export async function getRenewalPriceLive(
  name: RegistrarName,
  domain: string,
  accountId?: string,
): Promise<RenewalPricing> {
  const account = resolveDomainAccount(name, domain, accountId);
  accountId = account.id;
  const entry = name === 'godaddy' ? readRegistrarEntry(accountId) : null;
  const held =
    entry &&
    ownedRegistrarRows(entry, account).some(
      (row) => !row.deleted && toAscii(row.domainName) === toAscii(domain),
    );
  const live = (
    name === 'godaddy' ? held : usesPerNameQuote(name, tldOf(domain))
  )
    ? await readDirectRenewalQuote(account, domain, 'estimate')
    : null;
  // A concurrent edit can retire persisted estimates as well as the in-flight quote.
  const discarded = live === 'discarded';
  const read = discarded ? readPersistedCacheEntry : readEntry;
  const [cached, inventory] = await Promise.all([
    read<DetailRecord>('detail', detailKey(accountId, domain)),
    read<RegistrarPortfolioEntry>('portfolio', accountId),
  ]);
  const validLive = !discarded && live?.renewal != null ? live : null;
  const quote = validLive ?? cached?.data.renewalQuote;
  const estimate = discarded
    ? await resolvePersistedPricing(name, domain, quote, accountId)
    : resolvePricing(name, domain, quote, accountId);
  const resolved = observedPricing(
    {
      ...estimate,
      accountId,
      ...(name === 'godaddy' && estimate.source === 'api'
        ? { quoteSource: validLive ? ('live' as const) : ('saved' as const) }
        : {}),
    },
    validLive ? Date.now() : cached?.data.renewalQuoteFetchedAt,
    inventory?.data.lastSyncedAt,
  );
  return discarded ? resolved : withEvidence(resolved);
}

// The registrar-client library lists its config fields in an order that puts a
// couple of registrars' account/ID field after the secret it identifies, which
// reads backwards in the form. Override the display order so the identifier
// comes first; registrars not listed keep the library's order. Any field names
// not mentioned here are appended in their original order, so this stays correct
// if the library adds fields later.
//
// GoDaddy is absent: the library exposes a single credential, the PAT
// (`apiToken`), and the app's Optional fields follow it (OPTIONAL_CONFIG_FIELDS).
const FIELD_ORDER: Partial<Record<RegistrarName, string[]>> = {
  cloudflare: ['accountId', 'apiToken'],
};

function orderConfigFields<T extends { name: string }>(
  name: RegistrarName,
  fields: T[],
): T[] {
  const order = FIELD_ORDER[name];
  if (!order) return fields;
  return fields
    .slice()
    .sort(
      (a, b) =>
        (order.indexOf(a.name) + 1 || Infinity) -
        (order.indexOf(b.name) + 1 || Infinity),
    );
}

/** The fields an account's form collects: the library's, then the app's
 *  Optional ones. */
function configFieldsFor(name: RegistrarName): RegistrarConfigField[] {
  return [
    ...orderConfigFields(name, registrars[name].configFields).map((f) => ({
      name: f.name,
      label: f.label,
      type: f.type,
      required: f.required,
      options: f.options,
    })),
    ...(OPTIONAL_CONFIG_FIELDS[name] ?? []),
  ];
}

/** Provider catalog stays available even after its last account is removed. */
export function getRegistrarCatalog(): RegistrarDefinition[] {
  return registrarNames.map((name) => {
    const R = registrars[name];
    return {
      name,
      displayName: R.displayName,
      managedProxyEgressIp: managedProxyFor(name)?.ip,
      supportsSandbox: R.supportsSandbox,
      configFields: configFieldsFor(name),
      features: [...getRegistrarFeatures(name)],
    };
  });
}

/** Metadata for stored accounts and backward-compatible default placeholders. */
export function getRegistrarMetadata(): RegistrarMeta[] {
  const catalog = getRegistrarCatalog();
  return listAccounts().map((account) => {
    const sync = readEntry<RegistrarPortfolioEntry>(
      'portfolio',
      account.id,
    )?.data;
    return {
      ...catalog.find((r) => r.name === account.registrar)!,
      accountId: account.id,
      accountLabel: account.label,
      features: [...getRegistrarFeatures(account.registrar, account.id)],
      saved: isSavedAccount(account.id),
      proxy: Boolean(account.proxyId || managedProxyFor(account.registrar)),
      proxyManaged:
        !account.proxyId && Boolean(managedProxyFor(account.registrar)),
      proxyEgressIp: account.proxyId
        ? getProxyProfile(account.proxyId)?.egressIp
        : managedProxyFor(account.registrar)?.ip,
      configured: isConfigured(account.registrar, account.id),
      enabled: isRegistrarEnabled(account.id),
      sync: {
        lastSyncedAt: sync?.lastSyncedAt ?? null,
        lastError: sync?.lastError
          ? registrarErrorMessage(sync.lastError)
          : null,
        lastErrorAt: sync?.lastError ? (sync.lastErrorAt ?? null) : null,
        domainCount: sync ? ownedRegistrarRows(sync, account).length : 0,
        trackedSince: account.trackedSince ?? null,
        ...(sync?.recovery ? { recovery: sync.recovery } : {}),
        ...(credentialRecovery(sync)
          ? { authentication: credentialRecovery(sync) }
          : {}),
      },
    };
  });
}

const publishConnection = serialByKey();

/** Check draft credentials without saving them, then publish a complete
 *  account. A failed connection test resolves with the registrar's answer. */
export async function connectRegistrarAccount(
  name: RegistrarName,
  credentials: RegistrarCredentials,
  label?: string,
  useProxy = false,
  publishChecked?: (
    publish: () => Promise<RegistrarAccount>,
  ) => Promise<RegistrarAccount>,
): Promise<ConnectRegistrarResult> {
  const provider = getRegistrarCatalog().find((r) => r.name === name);
  if (!provider) throw new Error('Unknown registrar.');
  const clean: RegistrarCredentials = {};
  const route = proxyRouteSnapshot({
    registrar: name,
    proxyId: useProxy ? requireDefaultProxyId() : null,
  });
  const { proxy } = route;
  // Through the proxy, its outgoing address is the Client IP Namecheap sees, so
  // a proxy-only account needs no direct one. It is supplied when the client is
  // built, never stored as if it were the user's own address.
  const proxySupplies = (field: string) =>
    Boolean(proxy) && name === 'namecheap' && field === 'clientIp';
  for (const field of provider.configFields) {
    const value = credentials[field.name]?.trim();
    if (value) clean[field.name] = value;
    else if (field.required && !proxySupplies(field.name))
      throw new Error(`${field.label} is required.`);
  }
  assertOptionalComplete(provider.configFields, clean);
  if (!Object.keys(clean).length)
    throw new Error('Enter your account credentials.');
  if ((label?.trim().length ?? 0) > 100)
    throw new Error('Account name must contain at most 100 characters.');
  // Fail on a taken nickname before spending a network round trip.
  if (label?.trim()) assertUniqueAccountLabel(name, label);
  // The Optional settings add to an account; they don't tell one apart.
  const identity = provider.configFields.filter(
    (f) => !f.section && (name !== 'namecheap' || f.name !== 'clientIp'),
  );
  const assertNotDuplicate = () => {
    const duplicate = getRegistrarMetadata().find(
      (account) =>
        account.name === name &&
        account.saved &&
        identity.every(
          (field) =>
            (getStoredCredentials(account.accountId ?? name)[
              field.name
            ]?.trim() ?? '') === (clean[field.name] ?? ''),
        ),
    );
    if (duplicate)
      throw new Error(
        `These credentials are already connected as "${duplicate.accountLabel}". Edit that account instead.`,
      );
  };
  assertNotDuplicate();
  // Validate through the proxy when one is configured, so a fixed-IP account is
  // tested over the connection it will actually use.
  const secrets: Record<string, string | undefined> = { ...clean };
  proxySecrets(proxy?.url).forEach((v, i) => (secrets[`proxy:${i}`] = v));
  // (The account doesn't exist yet, so the id here is a placeholder.)
  const binding = buildProvider(name, clean, name, proxy);
  const registrar = protectRegistrar(binding.provider, secrets);
  const client = new RegistrarClient(registrar);
  const { result, optionalFailure } = await readRegistrarCandidate(
    binding.scopedFetch,
    route,
    async (options) => {
      const result = await client.testConnection(options);
      return {
        result,
        optionalFailure: result.success
          ? await checkOptionalSettings(name, registrar, clean, options)
          : null,
      };
    },
  );
  if (!result.success)
    return {
      success: false,
      message: connectFailureMessage(
        name,
        result.message ||
          'Connection failed. Check your credentials and try again.',
        result.status,
      ),
      ...(result.status ? { status: result.status } : {}),
    };
  if (optionalFailure) return { success: false, message: optionalFailure };
  // Concurrent tests may both pass before either account exists. Recheck and
  // publish serially, while keeping network tests outside this short queue.
  const publish = () => {
    assertNotDuplicate();
    return createAccount(
      name,
      label?.trim() || nextAccountLabel(name),
      clean,
      route,
    );
  };
  const account = await publishConnection(name, () =>
    publishChecked ? publishChecked(publish) : publish(),
  );
  return { success: true, account };
}

/** Rejects an Optional section that's only part filled in: its settings only
 *  work together. */
function assertOptionalComplete(
  fields: readonly RegistrarConfigField[],
  values: RegistrarCredentials,
): void {
  const missing = missingOptionalField(fields, values);
  if (missing)
    throw new Error(
      `${missing.label} is required when any Optional setting is filled in.`,
    );
}

/** The configured proxy, for an account that is about to start using it. */
function requireDefaultProxyId(): string {
  if (!getProxyProfile())
    throw new Error('Set up the fixed IP proxy in Settings → Proxy first.');
  return DEFAULT_PROXY_ID;
}

/** The saved credential values for a registrar (for pre-filling the form). */
export function getRegistrarCredentialValues(
  name: RegistrarName,
  accountId?: string,
): RegistrarCredentials {
  return getStoredCredentials(resolveAccount(name, accountId).id);
}

/** Drops every cached client (credentials were replaced wholesale, e.g. by
 *  a data import) so the next call rebuilds from what's stored now. */
export function resetRegistrarClients(): void {
  for (const id of clients.keys()) invalidateAccount(id);
}

/** Saves credentials and invalidates the cached client so the next call rebuilds. */
export async function saveRegistrarCredentials(
  name: RegistrarName,
  creds: RegistrarCredentials,
  accountId?: string,
  useProxy?: boolean,
): Promise<void> {
  const account = resolveAccount(name, accountId);
  // Trimmed, as setStoredCredentials keeps them, so the lookup below tries the
  // values that will be stored.
  creds = Object.fromEntries(
    Object.entries(creds)
      .filter(([, v]) => typeof v === 'string' && v.trim())
      .map(([k, v]) => [k, (v as string).trim()]),
  );
  const proxyId =
    useProxy === undefined
      ? undefined
      : useProxy
        ? (account.proxyId ?? requireDefaultProxyId())
        : null;
  const route = registrarRouteSnapshot(account, { proxyId });
  assertOptionalComplete(configFieldsFor(name), creds);
  // New or changed Optional settings are tried before they're kept, over the
  // route the account will use.
  const stored = getStoredCredentials(account.id);
  const optional = OPTIONAL_CONFIG_FIELDS[name] ?? [];
  const validating =
    optional.some((field) => creds[field.name]) &&
    optional.some(
      (field) => (creds[field.name] ?? '') !== (stored[field.name] ?? ''),
    );
  const reconnecting = !!credentialRecovery(readRegistrarEntry(account.id));
  if (validating || reconnecting) {
    const { proxy } = route;
    const secrets: Record<string, string | undefined> = { ...stored, ...creds };
    proxySecrets(proxy?.url).forEach((v, i) => (secrets[`proxy:${i}`] = v));
    const binding = buildProvider(name, creds, account.id, proxy);
    const provider = protectRegistrar(binding.provider, secrets);
    const failure = await readRegistrarCandidate(
      binding.scopedFetch,
      route,
      async (options) => {
        if (reconnecting) {
          const result = await new RegistrarClient(provider).testConnection(
            options,
          );
          if (!result.success)
            return 'Connection check failed. Check your credentials and access. Your saved connection has not changed.';
        }
        return validating
          ? checkOptionalSettings(name, provider, creds, options)
          : null;
      },
    );
    if (failure) throw new Error(failure);
  }
  invalidateAccount(account.id);
  // The proxy no longer lives in the credentials; never let it back in.
  const clean = { ...creds };
  delete clean.proxyUrl;
  delete clean.proxyIp;
  await saveAccountCredentials(
    account.id,
    clean,
    proxyId,
    (previous) => {
      const sameNamecheapAccount =
        name === 'namecheap' &&
        Boolean(previous.username && previous.apiKey) &&
        ['username', 'apiKey'].every(
          (field) => previous[field]?.trim() === clean[field],
        );
      if (sameNamecheapAccount && !reconnecting) return [];
      const changes = prepareRegistrarDataRemoval(account.id, 'durable');
      if (
        name === 'dynadot' &&
        (!clean.apiKey || previous.apiKey?.trim() !== clean.apiKey)
      ) {
        const capabilities = prepareDynadotPricingReset(account.id, 'durable');
        if (capabilities) changes.push(capabilities);
      }
      return changes;
    },
    validating || reconnecting ? route : undefined,
  );
}

/**
 * Best-available detail for a single domain, for lazy per-row UI enrichment.
 * Returns a partial that the caller merges over the list summary:
 *  - `getDomain` for the full record (privacy/lock/dates/nameservers), then
 *  - a `getNameservers` fallback for providers whose detail omits them, then
 *  - a live DNS `NS` query for the rest — the source of truth for domains whose
 *    registrar can't report nameservers (a Cloudflare domain not added as a zone,
 *    or one on the registrar's own DNS, e.g. Dynadot's `ns*.dyna-ns.net`). It
 *    runs even when `getDomain` fails (e.g. Dynadot's detail API rejects some
 *    TLDs its list still returns).
 * Impossible registrar creation dates are recovered from verified registry RDAP.
 * Healthy/missing dates do not trigger an additional lookup.
 * Returns null only when nothing could be resolved. `cacheOnly` serves the
 * fresh cached partial or null, never calling out: the renderer asks that
 * first so a cache hit doesn't wait its turn behind a registrar's pacing.
 */
export async function getDomainDetail(
  name: RegistrarName,
  domainName: string,
  refresh = false,
  requestedAccountId?: string,
  cacheOnly = false,
  originalConnection?: DomainControlConnection,
): Promise<Partial<Domain> | null> {
  const accountId = resolveDomainAccount(
    name,
    domainName,
    requestedAccountId,
  ).id;
  const key = detailKey(accountId, domainName);
  const requireCurrent = (admitted: boolean) => {
    if (!admitted)
      throw new Error(
        'Account changed while loading detail; refresh the portfolio.',
      );
  };
  const checkRead = async (observation: RegistrarObservation) => {
    requireCurrent(await observation.isCurrent());
  };
  const beginRead = async () => {
    const binding = originalConnection ?? connectedRegistrar(name, accountId);
    const generation = generations.get(accountId) ?? 0;
    const authority =
      'route' in binding
        ? await captureRoutedRegistrarAuthority(accountId, binding.route)
        : binding;
    if (!authority)
      throw new Error(
        'Account changed while loading detail; refresh the portfolio.',
      );
    const observation = registrarObservation(
      accountId,
      () => generation,
      authority,
    );
    await checkRead(observation);
    return { client: binding.client, observation };
  };
  const mergeDetail = async (
    observation: RegistrarObservation,
    transform: (
      current: CacheEntry<DetailRecord> | undefined,
    ) => CacheEntry<DetailRecord> | undefined,
  ) => {
    requireCurrent(observation.active());
    const saved = await mergeCacheEntry<DetailRecord>(
      'detail',
      key,
      (current) => {
        requireCurrent(observation.active());
        return transform(current);
      },
      observation.mergeOptions,
    );
    requireCurrent(saved !== null);
    await checkRead(observation);
    return saved?.value;
  };
  const withQuote = (
    record: Partial<Domain>,
    prior?: DetailRecord,
  ): DetailRecord =>
    prior?.renewalQuote
      ? {
          ...record,
          ...(prior.previousRenewalQuote
            ? { previousRenewalQuote: prior.previousRenewalQuote }
            : {}),
          renewalQuote: prior.renewalQuote,
          renewalQuoteFetchedAt: prior.renewalQuoteFetchedAt,
        }
      : record;
  if (!refresh) {
    const cached = readEntry<DetailRecord>('detail', key);
    // Serve a fresh-enough cached partial without any network calls. An entry
    // holding only Sync's renewal quote isn't a read, whatever its age.
    const view =
      cached && !isStale(cached) ? detailView(name, cached.data) : null;
    if (view && cached) {
      const summary = getCachedPortfolio()?.domains.find(
        (d) =>
          d.accountId === accountId &&
          d.domainName.toLowerCase() === domainName.toLowerCase(),
      );
      let qualified = currentDetail(
        qualifiedDomainDates(view, name),
        accountId,
        domainName,
        name,
        cached,
      );
      if (summary?.createdDateIssue || summary?.createdDateSource)
        qualified = mergeDomainDetail(
          {
            createdDate: summary.createdDate,
            createdDateSource: summary.createdDateSource,
            createdDateIssue: summary.createdDateIssue,
          },
          qualified,
        );
      if (!cacheOnly && qualified.createdDateIssue) {
        const { observation } = await beginRead();
        [qualified] = await recoverCreationDates([
          { ...qualified, domainName },
        ]);
        const { createdDate, createdDateSource } = qualified;
        if (createdDateSource) {
          await mergeDetail(
            observation,
            (prior) =>
              prior && {
                ...prior,
                data: {
                  ...prior.data,
                  domainName,
                  createdDate,
                  createdDateSource,
                  createdDateIssue: undefined,
                },
              },
          );
        } else {
          await checkRead(observation);
        }
      }
      return {
        ...qualified,

        registrar: name,
        accountId,
        accountLabel: accountById(accountId).label,
      };
    }
  }
  if (cacheOnly) return null;
  const { client, observation } = await beginRead();

  let domain: CachedDomain | null = null;
  try {
    domain = await client.getDomain(domainName);
  } catch (err) {
    // Out of quota: the other lookups would fail the same way, and saving
    // what DNS alone can tell would replace the lock and privacy an earlier
    // read found. Leave the cache as it is so the caller can try later.
    if (isRateLimited(err)) {
      await checkRead(observation);
      throw new RateLimitError(
        `${registrars[name].displayName} rate limit reached. Try again in a few minutes.`,
      );
    }
    // Detail unavailable for this TLD — fall through to registry-only lookups.
  }

  await checkRead(observation);
  let nameservers = domain?.nameservers ?? [];
  if (nameservers.length === 0) {
    try {
      const fromRegistrar = await client.getNameservers(domainName);
      if (fromRegistrar.length > 0) nameservers = fromRegistrar;
    } catch {
      // registrar can't supply them via this endpoint either
    }
    await checkRead(observation);
  }

  // Fall back to a live DNS query only for nameservers the registrar can't
  // report (a Cloudflare domain not added as a zone, or one on the registrar's
  // own DNS). Creation date is left to the registrar — providers that omit it
  // (e.g. NameBright) stay blank rather than triggering an extra lookup.
  if (nameservers.length === 0) {
    nameservers = await lookupNameservers(domainName);
    await checkRead(observation);
  }

  if (domain) {
    [domain] = await recoverCreationDates([domain], refresh);
    requireCurrent(observation.active());
    const listed = getCachedPortfolio()?.domains.find(
      (d) =>
        d.accountId === accountId &&
        d.domainName.toLowerCase() === domainName.toLowerCase(),
    );
    const identity = { accountId, accountLabel: accountById(accountId).label };
    const fetched = withoutListOnly(name, {
      ...domain,
      registrar: name,
      ...identity,
      nameservers,
    });
    const saved = await mergeDetail(observation, (current) => {
      const prior = current?.data;
      const known = mergeDomainDetail(
        listed ?? {},
        prior ? withoutQuote(prior) : {},
      );
      const data = mergeDomainDetail(
        {
          createdDate: known.createdDate,
          createdDateSource: known.createdDateSource,
          createdDateIssue: known.createdDateIssue,
        },
        fetched,
      );
      return { data: withQuote(data, prior), fetchedAt: Date.now() };
    });
    return saved
      ? { ...reviveCachedDomain(withoutQuote(saved.data)), ...identity }
      : fetched;
  }
  // A DNS answer can update delegation while keeping the last known registrar
  // detail and quote. An empty answer leaves that cache available for retry.
  const saved = await mergeDetail(observation, (current) => {
    if (!nameservers.length) return undefined;
    const prior = current?.data;
    const known = prior ? detailView(name, prior) : null;
    const now = Date.now();
    return {
      data: {
        ...withQuote({ ...(known ?? {}), nameservers }, prior),
        nameserversFetchedAt: now,
      },
      // Only delegation was observed. Do not refresh the age of flags
      // or dates carried over from a previous registrar response.
      fetchedAt: known && current ? current.fetchedAt : now,
    };
  });
  const view = saved && detailView(name, saved.data);
  if (!view || !saved) return nameservers.length ? { nameservers } : null;
  return currentDetail(
    qualifiedDomainDates(view, name),
    accountId,
    domainName,
    name,
    saved,
  );
}

/**
 * Portfolio domains merged with any cached per-domain detail (nameservers,
 * privacy, lock, creation date), plus sync health: the headline `fetchedAt`, the
 * registrars that have synced, and any per-registrar sync `errors` (so a caller
 * knows the result is incomplete). A pure cache read — no network — mirroring
 * the renderer's `enriched` overlay so filters on detail-only fields work when a
 * domain has been enriched. Backs the MCP `portfolio_query` tool.
 */
export function getMergedPortfolio(): {
  domains: Domain[];
  fetchedAt: number | null;
  registrars: string[];
  errors: PortfolioErrorInfo[];
} {
  const portfolio = withParkioProjection(
    getCachedPortfolio() ?? {
      domains: [],
      fetchedAt: null,
      registrars: [],
      registrarLabels: {},
      errors: [],
    },
  );
  if (!portfolio)
    return { domains: [], fetchedAt: null, registrars: [], errors: [] };
  const detail = getCachedDetail();
  const domains = portfolio.domains.map((d) => {
    const extra = detail[domainKey(d)];
    return extra
      ? {
          ...mergeDomainDetail(d, extra),
          registrar: d.registrar,
          accountId: d.accountId,
          accountLabel: d.accountLabel,
        }
      : d;
  });
  return {
    domains,
    fetchedAt: portfolio.fetchedAt,
    registrars: portfolio.registrars,
    errors: portfolio.errors,
  };
}

export interface DomainControlAdmission {
  credentialVersion: string;
  claim: DispatchClaim;
}

export interface DomainControlConnection {
  accountId: string;
  client: RegistrarClient;
  condition?: DocWriteCondition;
  isCurrent(): Promise<boolean>;
  forDispatch(): Promise<RegistrarClient>;
  scopedFetch?: FetchScope;
}

/** Keep one client through dispatch and readback, with authorization at each send. */
export async function prepareDomainControlConnection(
  registrar: RegistrarName,
  accountId: string,
  admission?: DomainControlAdmission,
): Promise<DomainControlConnection> {
  return authorizeRegistrarClient(
    accountId,
    connectedRegistrar(registrar, accountId),
    admission,
  );
}

/** Version pinned by queued commands. Older credential-only jobs cannot prove their route. */
export async function getRegistrarConnectionVersion(
  accountId: string,
): Promise<string> {
  const route = registrarRouteSnapshot(accountById(accountId));
  const authority = await captureRoutedRegistrarAuthority(accountId, route);
  const version = await authority?.version();
  if (!version || !(await authority?.isCurrent()))
    throw new Error(
      'Could not verify the registrar connection. Check its credentials and routing before queuing this job.',
    );
  return version;
}

async function authorizeRegistrarClient(
  accountId: string,
  { client, scopedFetch, route }: RegistrarClientBinding,
  admission?: DomainControlAdmission,
): Promise<DomainControlConnection> {
  const authority = await captureRoutedRegistrarAuthority(accountId, route);
  const changed = () =>
    new Error(
      'The registrar connection changed. No operation was sent. Refresh the portfolio.',
    );
  if (
    !authority ||
    (admission && (await authority.version()) !== admission.credentialVersion)
  )
    throw changed();
  return {
    accountId,
    condition: authority.condition,
    client,
    scopedFetch,
    isCurrent: authority.isCurrent,
    async forDispatch() {
      const claim = admission?.claim;
      if (!(await checkDispatchAuthority(authority.isCurrent, claim))) {
        if (
          claim &&
          !(await checkDispatchAuthority(matchPersistedDocuments, claim))
        )
          throw new AbortError(
            'The bulk job no longer owns this target. No operation was sent.',
          );
        if (!(await authority.routeIsCurrent())) throw changed();
        throw new Error(
          'The registrar account is disabled or its status could not be verified. No operation was sent.',
        );
      }
      return client;
    },
  };
}

function registrarReadInterrupted(): Error {
  return new Error(
    'The registrar connection changed while reading. Refresh the portfolio.',
  );
}

async function requireRegistrarReadCurrent(
  connection: DomainControlConnection,
) {
  if (!(await connection.isCurrent())) throw registrarReadInterrupted();
}

/** Read on the selected connection and reject a response after it loses authority. */
export async function readOnRegistrarConnection<T>(
  connection: DomainControlConnection,
  read: (client: RegistrarClient, options?: RequestOptions) => Promise<T>,
  options?: RequestOptions,
): Promise<T> {
  const client = await connection.forDispatch();
  const scope = scopeRegistrarRequest(connection, options);
  const check = async () => {
    if (scope.interrupted()) throw registrarReadInterrupted();
    await requireRegistrarReadCurrent(connection);
  };
  let result: T;
  try {
    result = await read(client, scope.options);
  } catch (error) {
    await check();
    throw error;
  }
  await check();
  return result;
}

/** Overlay a confirmed field change on the current cached rows and keep their age. */
export async function patchCachedDomain(
  connection: DomainControlConnection,
  domainName: string,
  patch: Partial<Domain>,
): Promise<void> {
  const { accountId, condition } = connection;
  if (!condition && !(await connection.isCurrent())) return;
  const reportFailure = (error: unknown) =>
    console.warn(
      '[registrars] confirmed control cache projection failed:',
      errorSummary(error),
    );
  const portfolio = await mergeCacheEntry<RegistrarPortfolioEntry>(
    'portfolio',
    accountId,
    (current) => {
      if (
        !current ||
        !current.data.domains.some((domain) => domain.domainName === domainName)
      )
        return undefined;
      return {
        ...current,
        data: {
          ...current.data,
          domains: current.data.domains.map((domain) =>
            domain.domainName === domainName ? { ...domain, ...patch } : domain,
          ),
        },
      };
    },
    { condition, onFailure: reportFailure },
  );
  if (portfolio === null || (!condition && !(await connection.isCurrent())))
    return;
  await mergeCacheEntry<DetailRecord>(
    'detail',
    detailKey(accountId, domainName),
    (current) => current && { ...current, data: { ...current.data, ...patch } },
    { condition, onFailure: reportFailure },
  );
}

/**
 * Sets auto-renew and, on success, writes the new value into the portfolio and
 * detail caches. Returns the raw `OperationResult` (some providers report a soft
 * failure via `success: false` rather than throwing) without throwing, so an MCP
 * caller sees the provider's own message. The UI-facing `setDomainAutoRenew`
 * wraps this and normalizes a soft failure to a throw for its optimistic toggle.
 */
export async function setAutoRenewCached(
  name: RegistrarName,
  domainName: string,
  enabled: boolean,
  opts?: RequestOptions,
  accountId?: string,
  connection?: DomainControlConnection,
): Promise<OperationResult> {
  accountId = resolveDomainAccount(name, domainName, accountId).id;
  connection ??= await prepareDomainControlConnection(name, accountId);
  const result = await sendRegistrarMutation(
    connection,
    (client, options) => client.setAutoRenew(domainName, enabled, options),
    opts,
  );
  if (result.success)
    await patchCachedDomain(connection, domainName, { autoRenew: enabled });
  return result;
}

/** Sets the transfer lock and, on success, patches the caches. Returns the raw
 * result (no throw). */
export async function setLockCached(
  name: RegistrarName,
  domainName: string,
  locked: boolean,
  opts?: RequestOptions,
  accountId?: string,
  connection?: DomainControlConnection,
): Promise<OperationResult> {
  accountId = resolveDomainAccount(name, domainName, accountId).id;
  connection ??= await prepareDomainControlConnection(name, accountId);
  const result = await sendRegistrarMutation(
    connection,
    (client, options) =>
      locked
        ? client.lockDomain(domainName, options)
        : client.unlockDomain(domainName, options),
    opts,
  );
  if (result.success)
    await patchCachedDomain(connection, domainName, { locked });
  return result;
}

/** Sets WHOIS privacy and, on success, patches the caches. Returns the raw
 * result (no throw). */
export async function setPrivacyCached(
  name: RegistrarName,
  domainName: string,
  enabled: boolean,
  opts?: RequestOptions,
  accountId?: string,
  connection?: DomainControlConnection,
): Promise<OperationResult> {
  accountId = resolveDomainAccount(name, domainName, accountId).id;
  connection ??= await prepareDomainControlConnection(name, accountId);
  let request: SetPrivacyOptions | undefined = opts;
  // Turning privacy off is the user's agreement to show their contact details,
  // which some registrars record with their IP address.
  if (!enabled && recordsPrivacyConsent(name)) {
    try {
      request = { ...opts, consent: { agreedBy: await consentIp() } };
    } catch {
      return {
        success: false,
        message: `Couldn’t find your public IP address, which ${registrars[name].displayName} records when contact details go public. Check your connection and try again.`,
      };
    }
  }
  const result = await sendRegistrarMutation(
    connection,
    (client, options) => client.setPrivacy(domainName, enabled, options),
    request,
  );
  if (result.success)
    await patchCachedDomain(connection, domainName, { privacy: enabled });
  return result;
}

/** Replaces the nameservers and, on success, patches the caches. Returns the raw
 * result (no throw). */
export async function setNameserversCached(
  name: RegistrarName,
  domainName: string,
  nameservers: string[],
  opts?: RequestOptions,
  accountId?: string,
  connection?: DomainControlConnection,
): Promise<OperationResult> {
  accountId = resolveDomainAccount(name, domainName, accountId).id;
  connection ??= await prepareDomainControlConnection(name, accountId);
  const result = await sendRegistrarMutation(
    connection,
    (client, options) =>
      client.updateNameservers(domainName, nameservers, options),
    opts,
  );
  if (result.success && !result.pending)
    await patchCachedDomain(connection, domainName, { nameservers });
  return result;
}

/**
 * Puts a domain back on its registrar's own default nameservers. Their hosts
 * vary (Gandi's LiveDNS hands out a set per domain), so on success the domain's
 * nameservers are read back and patched into the caches; a read-back that fails
 * or comes back empty leaves the caches for the next sync. Returns the raw
 * result and the hosts read back (no throw for a registrar-side outcome).
 */
export async function resetNameserversCached(
  name: RegistrarName,
  domainName: string,
  opts?: RequestOptions,
  accountId?: string,
  connection?: DomainControlConnection,
): Promise<{ result: OperationResult; nameservers: string[] | null }> {
  accountId = resolveDomainAccount(name, domainName, accountId).id;
  connection ??= await prepareDomainControlConnection(name, accountId);
  const result = await sendRegistrarMutation(
    connection,
    (client, options) => client.resetNameservers(domainName, options),
    opts,
  );
  if (!result.success || result.pending) return { result, nameservers: null };
  let nameservers: string[] | null = null;
  try {
    const read = normalizeNameservers(
      await readOnRegistrarConnection(
        connection,
        (client, options) => client.getNameservers(domainName, options),
        opts,
      ),
    );
    if (read.length > 0) nameservers = read;
  } catch {
    // The reset went through; the next sync picks up the hosts.
  }
  if (nameservers)
    await patchCachedDomain(connection, domainName, { nameservers });
  return { result, nameservers };
}

/**
 * Renews a domain. The registrar's `OperationResult` doesn't carry the new
 * expiry, so on success we re-fetch the domain's detail (which writes through the
 * detail cache) and patch the fresh expiration/renewal/status into the portfolio
 * slice too — that patch is returned so the caller can overlay it on its row. A
 * re-fetch failure is swallowed — the renewal still succeeded and the next Sync
 * corrects the date. Returns the raw result (no throw).
 *
 * No retry override is needed: registrar-client never re-sends a renewal whose
 * outcome is unknown, so a timed-out one can't be charged twice.
 */
export async function renewDomainCached(
  name: RegistrarName,
  domainName: string,
  years?: number,
  opts?: RequestOptions,
  accountId?: string,
  connection?: DomainControlConnection,
  maxPriceMinor?: number,
): Promise<{ result: OperationResult; patch: Partial<Domain> }> {
  accountId = resolveDomainAccount(name, domainName, accountId).id;
  connection ??= await prepareDomainControlConnection(name, accountId);
  const result = await sendRegistrarMutation(
    connection,
    (client, options) => {
      if (maxPriceMinor === undefined)
        return client.renewDomain(domainName, years, options);
      if (name !== 'porkbun' || years !== 1 || !domainName.endsWith('.com'))
        throw new Error('Unsupported capped renewal');
      return client.renewDomain(domainName, years, {
        ...options,
        retries: 0,
        fetch: cappedRenewalFetch(options?.fetch, domainName, maxPriceMinor),
      });
    },
    opts,
  );
  const patch: Partial<Domain> = {};
  if (result.success) {
    try {
      const detail = await getDomainDetail(
        name,
        domainName,
        true,
        accountId,
        false,
        connection,
      );
      if (detail?.expirationDate != null)
        patch.expirationDate = detail.expirationDate;
      if (detail?.renewalDate != null) patch.renewalDate = detail.renewalDate;
      if (detail?.status != null) patch.status = detail.status;
      if (Object.keys(patch).length > 0)
        await patchCachedDomain(connection, domainName, patch);
    } catch {
      // Renewal succeeded; leave the cached expiry for the next Sync to correct.
    }
  }
  return { result, patch };
}

/** Keep the captured candidate route through the SDK's connection tests and retries. */
async function readRegistrarCandidate<T>(
  scopedFetch: FetchScope | undefined,
  route: RegistrarRouteSnapshot,
  read: (options?: RequestOptions) => Promise<T>,
): Promise<T> {
  const requireCurrent = async () => {
    if (!(await isProxyRouteCurrent(route))) throw candidateRouteChanged();
  };
  await requireCurrent();
  const scope = scopeRegistrarFetch(
    scopedFetch,
    requireCurrent,
    candidateRouteChanged,
  );
  let result: T;
  try {
    result = await read(scope.options);
  } catch (error) {
    throw scope.interrupted() ?? error;
  }
  const interruption = scope.interrupted();
  if (interruption) throw interruption;
  await requireCurrent();
  return result;
}

// Bind each SDK request to its authority after provider pacing.
function scopeRegistrarRequest(
  connection: DomainControlConnection,
  options?: RequestOptions,
) {
  return scopeRegistrarFetch(
    connection.scopedFetch,
    () => connection.forDispatch(),
    () =>
      new Error(
        'The registrar connection changed. No further registrar request was sent. Check the registrar state before retrying.',
      ),
    options,
  );
}

function scopeRegistrarFetch(
  scopedFetch: FetchScope | undefined,
  admit: () => Promise<unknown>,
  interrupted: () => Error,
  options?: RequestOptions,
) {
  if (!scopedFetch) return { options, interrupted: () => undefined };

  const controller = new AbortController();
  let interruption: Error | undefined;
  const fetch = scopedFetch(async () => {
    if (!interruption) {
      try {
        await admit();
        return;
      } catch {
        interruption = interrupted();
        controller.abort();
      }
    }
    throw controller.signal.reason;
  });
  const signal = options?.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal;
  return {
    options: { ...options, fetch, signal },
    interrupted: () => interruption,
  };
}

/** Authorize the SDK invocation and every request it issues after preflight. */
export async function sendRegistrarMutation(
  connection: DomainControlConnection,
  send: (
    client: RegistrarClient,
    options?: RequestOptions,
  ) => Promise<OperationResult>,
  options?: RequestOptions,
): Promise<OperationResult> {
  const client = await connection.forDispatch();
  const scope = scopeRegistrarRequest(connection, options);
  let result: OperationResult;
  try {
    result = await send(client, scope.options);
  } catch (error) {
    if (error instanceof OutcomeUnknownError) throw error;
    throw scope.interrupted() ?? error;
  }
  const interruption = scope.interrupted();
  if (interruption && !result.success && result.outcome !== 'unknown')
    throw interruption;
  return result;
}

/** Preserve the registrar receipt even when the optional inventory refresh fails. */
export async function registerDomainCached(
  name: RegistrarName,
  domainName: string,
  input: RegisterDomainInput,
  accountId?: string,
): Promise<OperationResult> {
  const account = resolveAccount(name, accountId);
  const connection = await prepareDomainControlConnection(name, account.id);
  const result = await sendRegistrarMutation(connection, (client, options) =>
    client.registerDomain(domainName, input, options),
  );
  if (result.success) {
    try {
      if (await connection.isCurrent()) {
        try {
          await syncAccounts([account], 'manual', connection);
        } finally {
          await flushWrites();
        }
      }
    } catch (error) {
      console.warn(
        '[registrars] confirmed registration inventory refresh failed:',
        errorSummary(error),
      );
    }
  }
  return result;
}

/** Submit a transfer-in and return the original registrar result. */
export async function transferDomainIn(
  name: RegistrarName,
  domainName: string,
  input: TransferDomainInput,
  accountId?: string,
): Promise<OperationResult> {
  const account = resolveAccount(name, accountId);
  const connection = await prepareDomainControlConnection(name, account.id);
  return sendRegistrarMutation(connection, (client, options) =>
    client.transferIn(domainName, input, options),
  );
}

/**
 * Reads a domain's live nameservers via a DNS `NS` query — the delegation the
 * domain actually uses, and the only way to see nameservers a registrar won't
 * report (a Cloudflare domain not added as a zone, or one on the registrar's own
 * DNS, e.g. Dynadot's `ns*.dyna-ns.net`). Goes over DNS-over-HTTPS so it works
 * on every host (see core/dns.ts); empty on any failure, timeout, or undelegated
 * domain.
 */
async function lookupNameservers(domainName: string): Promise<string[]> {
  try {
    return await resolveNameservers(domainName);
  } catch {
    // resolveNameservers already swallows failures; this is belt-and-braces.
    return [];
  }
}

// ── internals ────────────────────────────────────────────────────────────────

// Resolve a field to the value the user saved in Settings (encrypted at rest
// by the host). Credentials come only from the GUI store now — no .env or
// process.env fallback, so ambient vars from other tools can't shadow creds.
// `accountId` is the storage key (a UUID, or the registrar id for the legacy
// default account); `registrar` tells us which provider it is so the Namecheap
// proxy override works for every account, not just the default-keyed one.
function resolveField(
  registrar: RegistrarName,
  accountId: string,
  field: string,
): string | undefined {
  if (registrar === 'namecheap' && field === 'clientIp') {
    // Through the proxy, its outgoing address is the ClientIp Namecheap sees.
    const account = listAccounts().find((a) => a.id === accountId);
    const proxy = account ? accountProxyRoute(account) : null;
    if (proxy) return proxy.ip;
  }
  return getStoredCredentials(accountId)[field];
}

function isConfigured(name: RegistrarName, accountId: string): boolean {
  // A malformed stored proxy makes parseNamecheapProxy throw; treat that account
  // as unconfigured rather than crashing callers that only ask "is it set up?".
  try {
    const fields = registrars[name].configFields;
    // Every required field must resolve to a value.
    const requiredOk = fields.every(
      (field) =>
        !field.required || Boolean(resolveField(name, accountId, field.name)),
    );
    if (!requiredOk) return false;
    // Some registrars mark every credential field optional because they accept
    // one of several auth shapes. There "all required fields present" is vacuously
    // true even with nothing entered, which would make the registrar look
    // configured on a fresh install and then 401 on the first query. So when
    // nothing is required, also demand at least one credential value before
    // treating the registrar as configured.
    if (fields.some((field) => field.required)) return true;
    return fields.some((field) =>
      Boolean(resolveField(name, accountId, field.name)),
    );
  } catch {
    return false;
  }
}

function resolveCredentials(
  name: RegistrarName,
  accountId: string,
): RegistrarCredentials {
  const creds: RegistrarCredentials = {};
  const missing: string[] = [];
  for (const field of configFieldsFor(name)) {
    const value = resolveField(name, accountId, field.name);
    if (value) creds[field.name] = value;
    else if (field.required) missing.push(field.name);
  }
  if (missing.length > 0) {
    throw new Error(
      `Missing credentials for "${name}": ${missing.join(', ')} (configure in Settings).`,
    );
  }
  return creds;
}
