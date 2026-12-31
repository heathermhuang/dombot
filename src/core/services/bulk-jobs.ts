import {
  getRegistrarConnectionVersion,
  resolveDomainAccount,
} from './registrars';
import type {
  BulkJob,
  BulkStep,
  DomainOp,
  DomainOpKind,
  DomainOpResult,
  DomainOpStatus,
  DomainTarget,
  RegistrarName,
} from '../../shared/ipc';
import {
  broadcastBulkFinished,
  broadcastBulkProgress,
  broadcastPortfolioChanged,
} from '../events';
import { Namespace } from '../storage/namespace';
import type { DispatchClaim } from './request-admission';
import { applyDomainOp } from './domain-ops';
import { recordRenewals, type ConfirmedRenewal } from './domain-history';
import { putEvents } from './domain-events';
import type {
  MarketBulkJob,
  MarketBulkOp,
  MarketBulkResult,
  MarketBulkStatus,
  MarketBulkStep,
  MarketBulkTarget,
  MarketWriteResult,
} from '../../shared/markets';
import { toAscii } from '../../shared/domain-name';
import {
  DomainEventSource,
  type DomainEvent,
} from '../../shared/domain-events';
import {
  getMarketConnectionVersion,
  marketAccount,
  MarketConnectionChangedError,
} from './markets/accounts';
import { marketInfo } from './markets/registry';
import {
  deleteMarketListings,
  MarketWriteNotSentError,
  listVerifiedListings,
  pushAskingPrices,
  writeMarketListings,
} from './markets/writes';

// The bulk-job runner: one `DomainOp` over many targets, respecting each
// registrar's rate limits (one lane per registrar, with a concurrency and a
// minimum spacing between request starts). One job at a time.
//
// The job is a persisted document, advanced in *steps*: `stepBulk()` runs one
// slice — for every registrar whose lane is ready, up to its concurrency of
// pending targets — records the results, and reports when the next slice may
// start. Who calls `stepBulk` repeatedly depends on the host: the desktop
// host drives itself in-process (`setBulkAutoDrive(true)`), while the web host
// has the renderer call it, since a Worker can't hold a loop across requests.
// Either way a job survives a process restart: its pending list and lane
// timers are in the store, not in a closure. See docs/web-deployment.md.
//
// Auth codes (`result.data`) are never persisted: the in-memory job keeps
// them for the session; the stored copy is redacted.

interface LanePolicy {
  /** Concurrent requests to this registrar. */
  lanes: number;
  /** Minimum gap between request *starts* across the registrar's lanes. */
  spacingMs: number;
}

const DEFAULT_POLICY: LanePolicy = { lanes: 2, spacingMs: 500 };

// Starting points from the library's registrar notes (docs/registrars/*.md);
// tune against real accounts.
const LANE_POLICY: Partial<Record<RegistrarName, LanePolicy>> = {
  '101domain': { lanes: 1, spacingMs: 1000 }, // per-account RPS/RPH quotas
  dynadot: { lanes: 1, spacingMs: 1000 }, // Regular tier: 1 thread / 60 req-min
  porkbun: { lanes: 1, spacingMs: 1000 },
  namebright: { lanes: 1, spacingMs: 1000 }, // ~30 req / 30 s
  spaceship: { lanes: 1, spacingMs: 2000 }, // some endpoints 5 req / window
  namecheap: { lanes: 2, spacingMs: 1200 }, // ~50 req / min
  godaddy: { lanes: 2, spacingMs: 2500 }, // ~600 req / 23 min
};

/** Money ops serialize; Porkbun allows one renew attempt per 10 s. */
function policyFor(registrar: RegistrarName, kind: DomainOpKind): LanePolicy {
  const base = LANE_POLICY[registrar] ?? DEFAULT_POLICY;
  if (kind !== 'renew') return base;
  return {
    lanes: 1,
    spacingMs: Math.max(
      base.spacingMs,
      registrar === 'porkbun' ? 10_000 : 2_000,
    ),
  };
}

/** How long a lane pauses after an item still comes back rate-limited. */
const RATE_LIMIT_PAUSE_MS = 30_000;

const STATUSES: DomainOpStatus[] = [
  'ok',
  'failed',
  'unsupported',
  'skipped',
  'rate-limited',
  'cancelled',
  'unknown',
];

/** The persisted job: the public snapshot plus the runner's own state. */
interface StoredJob extends Omit<BulkJob, 'outstandingTargets'> {
  /** Targets not yet attempted, in selection order. */
  pending: DomainTarget[];
  /**
   * Targets claimed by the slice in flight. Only ever non-empty in the store
   * while a slice owns the request. Recovery needs the durable claim.
   */
  inFlight: DomainTarget[];
  claim?: BulkClaim;
  /** Set by cancelBulk; the next step records the rest as cancelled. */
  cancelRequested: boolean;
  /** Per-registrar lane: the earliest time its next request may start. */
  notBefore: Partial<Record<RegistrarName, number>>;
  /** The authorized credential version for each account. Older jobs lack this. */
  connections?: Record<string, string>;
  ownerApproved?: true;
}

const sameTarget = (a: DomainTarget, b: DomainTarget): boolean =>
  a.registrar === b.registrar &&
  (a.accountId ?? a.registrar) === (b.accountId ?? b.registrar) &&
  a.domainName === b.domainName;

const JOB_KEY = 'job';
// One namespace holds both jobs: the registrar job under `job`, the market
// job under `market-job` (see "Market jobs" below).
const store = new Namespace<StoredJob | StoredMarketJob>('bulk-jobs');

interface BulkClaim {
  id: string;
  expiresAt: number;
}

// Wait for calls and readbacks to settle, then recover a stalled slice as
// unknown. An expired target is never requeued.
const BULK_CLAIM_MS = 5 * 60_000;
const BULK_CLAIM_RECHECK_MS = 5_000;

async function captureBulkConnections(
  accountIds: readonly string[],
  getVersion: (accountId: string) => Promise<string>,
): Promise<Record<string, string>> {
  return Object.fromEntries(
    await Promise.all(
      [...new Set(accountIds)].map(async (id) => [id, await getVersion(id)]),
    ),
  );
}

function claimRecheckAt(claim: BulkClaim | undefined): number | undefined {
  // Reattaching clients can observe progress before the owner's window ends.
  return claim && Math.min(claim.expiresAt, Date.now() + BULK_CLAIM_RECHECK_MS);
}

async function updateBulkCheckpoint<T extends StoredJob | StoredMarketJob>(
  key: string,
  id: string,
  update: (draft: T) => boolean,
  normalize: (stored: T) => T = (stored) => stored,
): Promise<{ job: T; changed: boolean }> {
  let changed = false;
  const merged = await store.merge(key, (current) => {
    changed = false;
    if (!current || current.id !== id) return undefined;
    const draft = normalize(structuredClone(current) as T);
    changed = update(draft);
    return changed ? draft : undefined;
  });
  const persisted = merged?.value as T | undefined;
  if (!persisted) throw new Error('No such bulk job.');
  return { job: normalize(persisted), changed };
}

function hasLiveClaim(j: { claim?: BulkClaim }, now: number): boolean {
  return Boolean(j.claim && j.claim.expiresAt > now);
}

function installClaim<T>(
  j: { claim?: BulkClaim; inFlight: T[] },
  owner: string,
  now: number,
  slice: T[],
): void {
  j.inFlight = slice;
  j.claim = { id: owner, expiresAt: now + BULK_CLAIM_MS };
}

function clearClaim<T>(j: { claim?: BulkClaim; inFlight: T[] }): T[] {
  const targets = j.inFlight;
  j.inFlight = [];
  delete j.claim;
  return targets;
}

function bulkDispatchClaim<T extends StoredJob | StoredMarketJob>(
  key: string,
  jobId: string,
  { id: owner, expiresAt }: BulkClaim,
  ownsTarget: (job: T) => boolean,
  signal?: AbortSignal,
): DispatchClaim {
  const isLive = () => !signal?.aborted && expiresAt > Date.now();
  return {
    isLive,
    check: store.writeCheck(key, (value) => {
      const job = value as T | null | undefined;
      return Boolean(
        job?.id === jobId &&
        job.status === 'running' &&
        job.claim?.id === owner &&
        job.claim.expiresAt === expiresAt &&
        !job.cancelRequested &&
        Array.isArray(job.inFlight) &&
        isLive() &&
        ownsTarget(job),
      );
    }),
  };
}

// A hydrated job snapshot and its session-only result data. The abort
// controller belongs to the process currently sending the slice.
let job: StoredJob | null = null;
let registrarStarting = false;
let sessionResultJobId: string | undefined;
const sessionResultData = new Map<
  number,
  NonNullable<DomainOpResult['data']>
>();
let inFlight: Promise<BulkStep> | null = null;
let stepController: AbortController | null = null;
let wakeDriver: (() => void) | null = null;
let autoDrive = false;

/** Desktop host: drive every started job in-process. Off for the web host. */
export function setBulkAutoDrive(enabled: boolean): void {
  autoDrive = enabled;
}

function normalizeRegistrarJob(stored: StoredJob): StoredJob {
  // Pre-account jobs belong to the provider's legacy default account.
  const target = (value: DomainTarget): DomainTarget => ({
    ...value,
    accountId: value.accountId ?? value.registrar,
  });
  return {
    ...stored,
    pending: stored.pending.map(target),
    inFlight: (stored.inFlight ?? []).map(target),
    results: stored.results.map((result) => ({
      ...result,
      target: target(result.target),
    })),
  };
}

function loadJob(): StoredJob | null {
  if (!job) {
    const stored = store.get(JOB_KEY) as StoredJob | undefined;
    job = stored ? normalizeRegistrarJob(stored) : null;
  }
  return job;
}

async function updateRegistrarJob(
  id: string,
  update: (draft: StoredJob) => boolean,
) {
  const checkpoint = await updateBulkCheckpoint(
    JOB_KEY,
    id,
    update,
    normalizeRegistrarJob,
  );
  job = checkpoint.job;
  return checkpoint;
}

/** A structured-clone-safe copy of the public fields. */
function snapshot(j: StoredJob | null): BulkJob | null {
  if (!j) return null;
  return {
    id: j.id,
    op: j.op,
    status: j.status,
    total: j.total,
    results: j.results.map((_, index) => registrarResult(j, index)),
    outstandingTargets: [...j.inFlight, ...j.pending].map((target) => ({
      ...target,
    })),
    counts: { ...j.counts },
    startedAt: j.startedAt,
    finishedAt: j.finishedAt,
  };
}

/** The running job, else the most recent finished one, else null. */
export function getBulkJob(): BulkJob | null {
  return snapshot(loadJob());
}

export function isBulkRunning(): boolean {
  return loadJob()?.status === 'running';
}

/**
 * Starts a job. Throws if one is already running. Returns the initial
 * snapshot; on an auto-driving host the work then continues in the
 * background and reports via the bulk events, otherwise the caller steps it.
 */
export async function startBulk(
  targets: DomainTarget[],
  op: DomainOp,
  ownerApproved = false,
): Promise<BulkJob> {
  if (registrarStarting || isBulkRunning())
    throw new Error('A bulk job is already running.');
  if (targets.length === 0) throw new Error('No domains selected.');
  const pending = targets.map((t) => ({
    ...t,
    accountId: resolveDomainAccount(t.registrar, t.domainName, t.accountId).id,
  }));

  registrarStarting = true;
  try {
    const queued: StoredJob = {
      id: crypto.randomUUID(),
      ...(ownerApproved ? { ownerApproved: true as const } : {}),
      op,
      status: 'running',
      total: targets.length,
      results: [],
      counts: Object.fromEntries(
        STATUSES.map((s) => [s, 0]),
      ) as BulkJob['counts'],
      startedAt: Date.now(),
      finishedAt: null,
      pending,
      inFlight: [],
      cancelRequested: false,
      notBefore: {},
      connections: await captureBulkConnections(
        pending.map((target) => target.accountId),
        getRegistrarConnectionVersion,
      ),
    };
    await store.update(JOB_KEY, (current) => {
      if (current?.status === 'running')
        throw new Error('A bulk job is already running.');
      return queued;
    });
    job = queued;
    sessionResultJobId = queued.id;
    sessionResultData.clear();
    if (autoDrive) void driveBulk(queued.id);
    return snapshot(queued)!;
  } finally {
    registrarStarting = false;
  }
}

/** Requests cancellation of the running job (any id, or the given one). The
 *  step in flight is aborted; the remainder is recorded as cancelled. */
export async function cancelBulk(jobId?: string): Promise<void> {
  const current = loadJob();
  if (
    !current ||
    current.status !== 'running' ||
    (jobId && current.id !== jobId)
  )
    return;
  const saved = updateRegistrarJob(current.id, (draft) => {
    if (draft.status !== 'running' || draft.cancelRequested) return false;
    draft.cancelRequested = true;
    return true;
  });
  stepController?.abort();
  wakeDriver?.();
  await saved;
}

function appendResults(j: StoredJob, results: readonly DomainOpResult[]): void {
  for (const result of results) {
    j.results.push(result);
    // Older persisted jobs can omit slots for newer statuses.
    j.counts[result.status] = (j.counts[result.status] ?? 0) + 1;
  }
}

function broadcastRegistrarResults(j: StoredJob, from: number): void {
  for (let index = from; index < j.results.length; index++) {
    broadcastBulkProgress({
      jobId: j.id,
      result: registrarResult(j, index),
      done: index + 1,
      total: j.total,
    });
  }
}

function registrarResult(j: StoredJob, index: number): DomainOpResult {
  const result = j.results[index];
  const data =
    sessionResultJobId === j.id ? sessionResultData.get(index) : undefined;
  return data ? { ...result, data } : result;
}

function cancelledTargets(
  targets: readonly DomainTarget[],
  message: string,
): DomainOpResult[] {
  return targets.map((target) => ({ target, message, status: 'cancelled' }));
}

function takeCancelledPending(j: StoredJob, message: string): DomainOpResult[] {
  const pending = j.pending;
  j.pending = [];
  return cancelledTargets(pending, message);
}

function finishRegistrarJob(j: StoredJob, now: number): void {
  j.status = j.cancelRequested ? 'cancelled' : 'done';
  j.finishedAt = now;
}

function notifyRegistrarFinished(j: StoredJob): void {
  // Items were applied with `silent`, so reconcile any open window once.
  if (j.counts.ok > 0) broadcastPortfolioChanged();
  broadcastBulkFinished(snapshot(j)!);
  // New TXT records: a market that lists a name only once it has verified
  // it (Dynadot) checks the pending ones now.
  if (j.op.kind === 'txtRecords') {
    const written = j.results
      .filter((r) => r.status === 'ok')
      .map((r) => r.target.domainName);
    if (written.length) {
      void listVerifiedListings(written).catch((err) =>
        console.error('[markets] listing verified names failed', err),
      );
    }
  }
}

/** Earliest time any registrar with pending work may start, or null. */
function nextStartAt(j: StoredJob): number | null {
  let earliest: number | null = null;
  for (const registrar of new Set(j.pending.map((t) => t.registrar))) {
    const at = j.notBefore[registrar] ?? 0;
    earliest = earliest === null ? at : Math.min(earliest, at);
  }
  return earliest;
}

/**
 * Advances the job one slice: for each registrar whose lane is ready, runs up
 * to its concurrency of pending targets (in parallel across registrars),
 * records the results, and finishes the job when nothing is pending. Returns
 * the snapshot plus `nextAt`, the earliest time another slice can do work
 * (null once finished). Safe to call while a slice is in flight — it returns
 * that slice's result rather than starting another.
 */
export function stepBulk(jobId?: string): Promise<BulkStep> {
  const j = loadJob();
  if (!j || (jobId && j.id !== jobId)) {
    throw new Error('No such bulk job.');
  }
  if (inFlight) return inFlight;
  inFlight = runStep(j.id).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

const ORPHAN_MESSAGE =
  'Interrupted mid-request — outcome unknown; check the domain at the registrar';
const UNRUN_MESSAGE = 'Interrupted — the app was closed before this item ran';

function claimRegistrarSlice(
  j: StoredJob,
  owner: string,
  now: number,
): boolean {
  if (j.status !== 'running' || hasLiveClaim(j, now)) return false;
  const recovered = Boolean(j.claim || j.inFlight.length);
  appendResults(j, cancelledTargets(clearClaim(j), ORPHAN_MESSAGE));
  if (j.cancelRequested) appendResults(j, takeCancelledPending(j, 'Cancelled'));
  if (!j.pending.length) {
    finishRegistrarJob(j, now);
    return true;
  }
  const slice: DomainTarget[] = [];
  const pending: DomainTarget[] = [];
  const perRegistrar = new Map<RegistrarName, number>();
  for (const target of j.pending) {
    const taken = perRegistrar.get(target.registrar) ?? 0;
    if (
      (j.notBefore[target.registrar] ?? 0) > now ||
      taken >= policyFor(target.registrar, j.op.kind).lanes
    ) {
      pending.push(target);
    } else {
      perRegistrar.set(target.registrar, taken + 1);
      slice.push(target);
    }
  }
  if (!slice.length) return recovered;

  j.pending = pending;
  installClaim(j, owner, now, slice);
  for (const registrar of perRegistrar.keys())
    j.notBefore[registrar] = now + policyFor(registrar, j.op.kind).spacingMs;
  return true;
}

function registrarStepSnapshot(j: StoredJob): BulkStep {
  return {
    job: snapshot(j)!,
    nextAt:
      j.status === 'running'
        ? (claimRecheckAt(j.claim) ?? nextStartAt(j))
        : null,
  };
}

async function runStep(id: string): Promise<BulkStep> {
  const owner = crypto.randomUUID();
  let previousCount = 0;
  const claimed = await updateRegistrarJob(id, (draft) => {
    previousCount = draft.results.length;
    return claimRegistrarSlice(draft, owner, Date.now());
  });
  const j = claimed.job;
  if (claimed.changed) {
    broadcastRegistrarResults(j, previousCount);
    if (j.status !== 'running') notifyRegistrarFinished(j);
  }
  if (j.id !== id || j.claim?.id !== owner) return registrarStepSnapshot(j);

  const claim = j.claim;
  const controller = new AbortController();
  stepController = controller;
  const renewals: ConfirmedRenewal[] = [];
  const changes: DomainEvent[] = [];
  try {
    const dispatched = await Promise.allSettled(
      j.inFlight.map(async (target) => {
        const credentialVersion =
          j.connections?.[target.accountId ?? target.registrar];
        const dispatch = bulkDispatchClaim<StoredJob>(
          JOB_KEY,
          id,
          claim,
          (job) => job.inFlight.some((entry) => sameTarget(entry, target)),
          controller.signal,
        );
        const result: DomainOpResult = controller.signal.aborted
          ? {
              target,
              status: 'cancelled',
              message: 'Cancelled before sending',
            }
          : credentialVersion
            ? await applyDomainOp(target, j.op, {
                signal: controller.signal,
                admission: { credentialVersion, claim: dispatch },
                silent: true,
                renewals,
                changes,
                source: DomainEventSource.Bulk,
              })
            : {
                target,
                status: 'failed',
                message:
                  'The queued registrar connection could not be verified. No request was sent.',
              };
        const { data, ...persisted } = result;
        const recorded = await updateRegistrarJob(id, (draft) => {
          if (draft.status !== 'running' || draft.claim?.id !== owner)
            return false;
          const index = draft.inFlight.findIndex((claimed) =>
            sameTarget(claimed, target),
          );
          if (index < 0) return false;
          draft.inFlight.splice(index, 1);
          if (result.status === 'rate-limited')
            draft.notBefore[target.registrar] =
              Date.now() + RATE_LIMIT_PAUSE_MS;
          appendResults(draft, [persisted]);
          return true;
        });
        if (!recorded.changed) return;
        const index = recorded.job.results.length - 1;
        if (data && sessionResultJobId === id)
          sessionResultData.set(index, data);
        broadcastRegistrarResults(recorded.job, index);
      }),
    );
    // Keep an incomplete claim available for conservative expiry recovery.
    const failed = dispatched.find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  } finally {
    stepController = null;
    try {
      recordRenewals(renewals, DomainEventSource.Bulk);
    } catch (err) {
      console.error('[domain-history] recording renewals failed', err);
    }
    try {
      if (changes.length > 0) putEvents(changes);
    } catch (err) {
      console.error('[domain-history] recording changes failed', err);
    }
  }

  const settled = await updateRegistrarJob(id, (draft) => {
    previousCount = draft.results.length;
    if (
      draft.status !== 'running' ||
      draft.claim?.id !== owner ||
      draft.inFlight.length
    )
      return false;
    clearClaim(draft);
    if (draft.cancelRequested)
      appendResults(draft, takeCancelledPending(draft, 'Cancelled'));
    if (!draft.pending.length) finishRegistrarJob(draft, Date.now());
    return true;
  });
  if (settled.changed) {
    broadcastRegistrarResults(settled.job, previousCount);
    if (settled.job.status !== 'running') notifyRegistrarFinished(settled.job);
  }
  return registrarStepSnapshot(settled.job);
}

/**
 * Steps the job to completion, sleeping until each next start. The desktop
 * host's driver; also usable by any host that can hold a loop. Cancellation
 * wakes the sleep so the job closes out promptly.
 */
export async function driveBulk(jobId: string): Promise<void> {
  for (;;) {
    const { job: j, nextAt } = await stepBulk(jobId);
    if (j.id !== jobId || j.status !== 'running') return;
    const wait = nextAt === null ? 0 : nextAt - Date.now();
    if (wait > 0) await sleepUntilWoken(wait);
  }
}

function sleepUntilWoken(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      wakeDriver = null;
      resolve();
    }
    wakeDriver = done;
  });
}

/**
 * Startup reconciliation, which also resumes an interrupted market job (see
 * "Market jobs"): a registrar job still marked running was interrupted by a
 * crash or quit. Nothing resumes on its own — a renew is money — so the
 * remaining targets are recorded as cancelled: unrun ones with a message
 * that says so, and any that were mid-request with one that says the outcome
 * is unknown. The report then accounts for every selected domain.
 */
export async function abandonInterruptedBulk(): Promise<void> {
  resumeInterruptedMarketBulk();
  const j = loadJob();
  if (!j || j.status !== 'running') return;
  const closed = await updateRegistrarJob(j.id, (draft) => {
    if (draft.status !== 'running') return false;
    appendResults(draft, cancelledTargets(clearClaim(draft), ORPHAN_MESSAGE));
    appendResults(draft, takeCancelledPending(draft, UNRUN_MESSAGE));
    draft.cancelRequested = true;
    finishRegistrarJob(draft, Date.now());
    return true;
  });
  if (closed.changed)
    console.warn(
      `[bulk] closed out interrupted job ${j.id}: ${closed.job.counts.cancelled} item(s) not run`,
    );
}

// A managed restore can change every provider account. Expire queued work
// before restoring credentials, including jobs cached by the active isolate.
// Private single-renewal receipts use independent storage and must survive.
export async function retireBulkForRestore(): Promise<void> {
  await store.clear();
  resetBulkMemory();
}

/** Forgets the in-memory job so the next read comes from the store: tests,
 *  and the web host at the start of each request (another isolate may have
 *  advanced the job). */
export function resetBulkMemory(): void {
  job = null;
  sessionResultJobId = undefined;
  sessionResultData.clear();
  inFlight = null;
  stepController = null;
  wakeDriver = null;
  marketJob = null;
  marketInFlight = null;
  wakeMarketDriver = null;
}

// ── Market jobs ─────────────────────────────────────────────────────────────
//
// Bulk writes to market accounts (docs/markets.md, "Bulk writes"), for
// markets that write one name per call (Atom), where a large push takes
// hours. The same model as registrar jobs: a persisted document advanced in
// steps, a lane per market account with a minimum spacing, and claimed
// targets kept in `inFlight` so a crash can't lose or repeat one. It's a job
// of its own, separate from the registrar job, so an hours-long push doesn't
// hold up registrar bulk operations.
//
// Each name goes through the market write service with `skipUnchanged`, so a
// name already at the asked values costs no call. A rate-limited name goes
// back in the queue, since the market didn't apply it; every other outcome
// is final: a write is never retried, since the market may have applied it.

interface StoredMarketJob extends MarketBulkJob {
  pending: MarketBulkTarget[];
  inFlight: MarketBulkTarget[];
  /** One durable owner for this slice; older interrupted jobs have no claim. */
  claim?: BulkClaim;
  cancelRequested: boolean;
  /** Per market account: the earliest time its next request may start. */
  notBefore: Record<string, number>;
  /** How often each rate-limited name went back in the queue. */
  requeued: Record<string, number>;
  /** The authorized credential version for each account. Older jobs lack this. */
  connections?: Record<string, string>;
  ownerApproved?: true;
}

const MARKET_JOB_KEY = 'market-job';
/** A name rate-limited more often than this is recorded as rate-limited. */
const MARKET_REQUEUES = 3;
/** Tell open windows after this many saved names, and at the end. */
const MARKET_BROADCAST_EVERY = 25;
const MARKET_STATUSES: MarketBulkStatus[] = [
  'ok',
  'skipped',
  'failed',
  'unsupported',
  'rate-limited',
  'cancelled',
];
/** Result codes that mean the market can't do it, not that it failed. */
const UNSUPPORTED_CODES = new Set([
  'UNSUPPORTED',
  'NO_PRICE',
  'CURRENCY',
  'PREMIUM',
  'SOLD',
]);

let marketJob: StoredMarketJob | null = null;
let marketStarting = false;
let marketInFlight: Promise<MarketBulkStep> | null = null;
let wakeMarketDriver: (() => void) | null = null;
let savedSinceBroadcast = 0;

const marketKey = (t: { accountId: string; name: string }) =>
  `${t.accountId}:${t.name}`;

/** A lane's spacing: the market's published rate, else one a second. */
function marketSpacing(accountId: string): number {
  try {
    const rate = marketInfo(marketAccount(accountId).market).capabilities
      .rateLimit;
    return Math.ceil(60_000 / (rate ?? 60));
  } catch {
    return 1000;
  }
}

function loadMarketJob(): StoredMarketJob | null {
  if (!marketJob) {
    marketJob =
      (store.get(MARKET_JOB_KEY) as StoredMarketJob | undefined) ?? null;
  }
  return marketJob;
}

async function updateMarketJob(
  id: string,
  update: (draft: StoredMarketJob) => boolean,
): Promise<{ job: StoredMarketJob; changed: boolean }> {
  const checkpoint = await updateBulkCheckpoint(MARKET_JOB_KEY, id, update);
  marketJob = checkpoint.job;
  return checkpoint;
}

function marketSnapshot(j: StoredMarketJob | null): MarketBulkJob | null {
  if (!j) return null;
  return {
    id: j.id,
    op: j.op,
    status: j.status,
    total: j.total,
    results: [...j.results],
    counts: { ...j.counts },
    startedAt: j.startedAt,
    finishedAt: j.finishedAt,
  };
}

/** The running market job, else the most recent finished one, else null. */
export function getMarketBulkJob(): MarketBulkJob | null {
  return marketSnapshot(loadMarketJob());
}

export function isMarketBulkRunning(): boolean {
  return loadMarketJob()?.status === 'running';
}

/**
 * Starts a market job. Throws if one is already running, or a target names
 * an unknown account or (for `write`) has no change. A name given twice for
 * the same account runs once.
 */
export async function startMarketBulk(
  targets: readonly MarketBulkTarget[],
  op: MarketBulkOp,
  ownerApproved = false,
): Promise<MarketBulkJob> {
  if (marketStarting || isMarketBulkRunning()) {
    throw new Error('A market bulk job is already running.');
  }
  if (targets.length === 0) throw new Error('No domains selected.');
  const unique = new Map<string, MarketBulkTarget>();
  for (const t of targets) {
    marketAccount(t.accountId); // throws for an unknown account
    if (op.kind === 'write' && !t.change) {
      throw new Error(`No change given for ${t.name}.`);
    }
    const name = toAscii(t.name);
    const target: MarketBulkTarget = {
      accountId: t.accountId,
      name,
      ...(t.change ? { change: { ...t.change, name } } : {}),
    };
    unique.set(marketKey(target), target);
  }
  marketStarting = true;
  try {
    const pending = [...unique.values()];
    const connections = await captureBulkConnections(
      pending.map((target) => target.accountId),
      getMarketConnectionVersion,
    );
    const queued: StoredMarketJob = {
      id: crypto.randomUUID(),
      ...(ownerApproved ? { ownerApproved: true as const } : {}),
      op,
      status: 'running',
      total: unique.size,
      results: [],
      counts: Object.fromEntries(
        MARKET_STATUSES.map((s) => [s, 0]),
      ) as MarketBulkJob['counts'],
      startedAt: Date.now(),
      finishedAt: null,
      pending,
      inFlight: [],
      cancelRequested: false,
      notBefore: {},
      requeued: {},
      connections,
    };
    await store.update(MARKET_JOB_KEY, (current) => {
      if (current?.status === 'running')
        throw new Error('A market bulk job is already running.');
      return queued;
    });
    marketJob = queued;
    savedSinceBroadcast = 0;
    if (autoDrive) void driveMarketBulk(queued.id);
    return marketSnapshot(queued)!;
  } finally {
    marketStarting = false;
  }
}

// Managed readers cannot dispatch pre-approval queues. Retire pending rows
// under the same conditional checkpoint as a normal step. Never take a live
// claim away from another worker, or requeue an ambiguous result.
export async function retireUnapprovedMarketJob() {
  const job = loadMarketJob();
  if (!job || job.status !== 'running' || job.ownerApproved) return;
  await updateMarketJob(job.id, (draft) => {
    const now = Date.now();
    if (
      draft.status !== 'running' ||
      draft.ownerApproved ||
      hasLiveClaim(draft, now)
    )
      return false;
    draft.cancelRequested = true;
    recoverMarketClaim(draft);
    cancelPendingMarket(draft);
    finishMarket(draft, now);
    return true;
  });
}

/** Requests cancellation; names not yet sent are recorded as cancelled. */
export async function cancelMarketBulk(jobId?: string): Promise<void> {
  const j = loadMarketJob();
  if (!j || j.status !== 'running' || (jobId && j.id !== jobId)) return;
  await updateMarketJob(j.id, (draft) => {
    if (draft.status !== 'running' || draft.cancelRequested) return false;
    draft.cancelRequested = true;
    return true;
  });
  wakeMarketDriver?.();
}

function marketResult(
  target: MarketBulkTarget,
  status: MarketBulkStatus,
  message: string,
  extra: Partial<MarketBulkResult> = {},
): MarketBulkResult {
  return {
    accountId: target.accountId,
    name: target.name,
    status,
    message,
    code: null,
    pending: false,
    adjusted: [],
    ...extra,
  };
}

function fromWrite(
  target: MarketBulkTarget,
  r: MarketWriteResult | undefined,
): MarketBulkResult {
  if (!r) {
    return marketResult(target, 'failed', 'The market returned no result.', {
      code: 'NO_RESULT',
    });
  }
  if (r.ok) {
    return marketResult(target, r.unchanged ? 'skipped' : 'ok', '', {
      pending: r.pending,
      adjusted: r.adjusted,
    });
  }
  const code = r.error?.code ?? 'UNKNOWN';
  const status: MarketBulkStatus =
    code === 'RATE_LIMITED'
      ? 'rate-limited'
      : UNSUPPORTED_CODES.has(code)
        ? 'unsupported'
        : 'failed';
  return marketResult(target, status, r.error?.message ?? '', { code });
}

async function applyMarket(
  target: MarketBulkTarget,
  op: MarketBulkOp,
  connectionVersion: string | undefined,
  claim: DispatchClaim,
): Promise<MarketBulkResult> {
  if (!connectionVersion)
    return marketResult(
      target,
      'failed',
      'The queued market connection could not be verified. No request was sent.',
      { code: 'CONNECTION_UNVERIFIED' },
    );
  const options = {
    silent: true,
    skipUnchanged: true,
    connectionVersion,
    claim,
  };
  try {
    switch (op.kind) {
      case 'write': {
        const [r] = await writeMarketListings(
          target.accountId,
          [{ ...target.change!, name: target.name }],
          options,
        );
        return fromWrite(target, r);
      }
      case 'pushAskingPrices': {
        const [r] = await pushAskingPrices(
          target.accountId,
          [target.name],
          options,
        );
        return fromWrite(target, r);
      }
      case 'delete': {
        const [r] = await deleteMarketListings(
          target.accountId,
          [target.name],
          { silent: true, connectionVersion, claim },
        );
        return fromWrite(target, r);
      }
    }
  } catch (error) {
    if (error instanceof MarketWriteNotSentError)
      return marketResult(target, 'cancelled', error.message);
    // The account was disabled or removed mid-job, or the market threw.
    return marketResult(
      target,
      'failed',
      error instanceof Error ? error.message : String(error),
      {
        code:
          error instanceof MarketConnectionChangedError
            ? 'CONNECTION_CHANGED'
            : 'ERROR',
      },
    );
  }
}

function recordMarket(j: StoredMarketJob, result: MarketBulkResult): void {
  j.results.push(result);
  j.counts[result.status] = (j.counts[result.status] ?? 0) + 1;
}

function finishMarket(j: StoredMarketJob, now: number): void {
  j.status = j.cancelRequested ? 'cancelled' : 'done';
  j.finishedAt = now;
  j.pending = [];
}

const MARKET_ORPHAN_MESSAGE =
  'Interrupted mid-request — outcome unknown; check the listing on the market';

/** Recover an expired or legacy in-flight slice without repeating a write. */
function recoverMarketClaim(j: StoredMarketJob): boolean {
  const changed = Boolean(j.claim || j.inFlight.length);
  for (const target of clearClaim(j))
    recordMarket(j, marketResult(target, 'cancelled', MARKET_ORPHAN_MESSAGE));
  return changed;
}

function nextMarketStartAt(j: StoredMarketJob): number | null {
  let earliest: number | null = null;
  for (const accountId of new Set(j.pending.map((t) => t.accountId))) {
    const at = j.notBefore[accountId] ?? 0;
    earliest = earliest === null ? at : Math.min(earliest, at);
  }
  return earliest;
}

function cancelPendingMarket(j: StoredMarketJob): void {
  for (const target of j.pending) {
    recordMarket(j, marketResult(target, 'cancelled', 'Cancelled'));
  }
  j.pending = [];
}

/**
 * Advances the market job one slice: one name for each account whose lane
 * is ready, run in parallel across accounts. Safe to call while a slice is
 * in flight: it returns that slice's result.
 */
export function stepMarketBulk(jobId?: string): Promise<MarketBulkStep> {
  const j = loadMarketJob();
  if (!j || (jobId && j.id !== jobId)) {
    throw new Error('No such market bulk job.');
  }
  if (marketInFlight) return marketInFlight;
  marketInFlight = runMarketStep(j.id).finally(() => {
    marketInFlight = null;
  });
  return marketInFlight;
}

function claimMarketSlice(
  j: StoredMarketJob,
  owner: string,
  now: number,
): boolean {
  if (j.status !== 'running' || hasLiveClaim(j, now)) return false;
  const recovered = recoverMarketClaim(j);
  if (j.cancelRequested) cancelPendingMarket(j);
  if (!j.pending.length) {
    finishMarket(j, now);
    return true;
  }

  const slice: MarketBulkTarget[] = [];
  const taken = new Set<string>();
  for (const target of j.pending) {
    if (
      taken.has(target.accountId) ||
      (j.notBefore[target.accountId] ?? 0) > now
    )
      continue;
    taken.add(target.accountId);
    slice.push(target);
  }
  if (!slice.length) return recovered;

  const keys = new Set(slice.map(marketKey));
  j.pending = j.pending.filter((target) => !keys.has(marketKey(target)));
  installClaim(j, owner, now, slice);
  for (const accountId of taken)
    j.notBefore[accountId] = now + marketSpacing(accountId);
  return true;
}

function marketStepSnapshot(j: StoredMarketJob): MarketBulkStep {
  return {
    job: marketSnapshot(j)!,
    nextAt:
      j.status === 'running'
        ? (claimRecheckAt(j.claim) ?? nextMarketStartAt(j))
        : null,
  };
}

async function runMarketStep(id: string): Promise<MarketBulkStep> {
  const owner = crypto.randomUUID();
  const claimed = await updateMarketJob(id, (draft) =>
    claimMarketSlice(draft, owner, Date.now()),
  );
  const j = claimed.job;
  if (j.id !== id || j.claim?.id !== owner) {
    if (claimed.changed && j.status !== 'running' && j.counts.ok > 0)
      broadcastPortfolioChanged();
    return marketStepSnapshot(j);
  }

  const claim = j.claim;
  const results = await Promise.all(
    j.inFlight.map(async (target) => ({
      target,
      outcome: await applyMarket(
        target,
        j.op,
        j.connections?.[target.accountId],
        bulkDispatchClaim<StoredMarketJob>(MARKET_JOB_KEY, id, claim, (job) =>
          job.inFlight.some((entry) => marketKey(entry) === marketKey(target)),
        ),
      ),
    })),
  );

  const settled = await updateMarketJob(id, (draft) => {
    if (draft.status !== 'running' || draft.claim?.id !== owner) return false;
    const now = Date.now();
    for (const { target, outcome } of results) {
      const key = marketKey(target);
      if (
        outcome.status === 'rate-limited' &&
        (draft.requeued[key] ?? 0) < MARKET_REQUEUES
      ) {
        draft.requeued[key] = (draft.requeued[key] ?? 0) + 1;
        draft.pending.push(target);
        draft.notBefore[target.accountId] = now + RATE_LIMIT_PAUSE_MS;
      } else {
        recordMarket(draft, outcome);
      }
    }
    clearClaim(draft);
    if (draft.cancelRequested) cancelPendingMarket(draft);
    if (!draft.pending.length) finishMarket(draft, now);
    return true;
  });

  if (settled.changed) {
    savedSinceBroadcast += results.filter(
      ({ outcome }) => outcome.status === 'ok',
    ).length;
    if (
      savedSinceBroadcast >= MARKET_BROADCAST_EVERY ||
      (settled.job.status !== 'running' && settled.job.counts.ok > 0)
    ) {
      savedSinceBroadcast = 0;
      broadcastPortfolioChanged();
    }
  }
  return marketStepSnapshot(settled.job);
}

/** Steps the market job to completion, sleeping until each next start. */
export async function driveMarketBulk(jobId: string): Promise<void> {
  for (;;) {
    const { job: j, nextAt } = await stepMarketBulk(jobId);
    if (j.id !== jobId || j.status !== 'running') return;
    const wait = nextAt === null ? 0 : nextAt - Date.now();
    if (wait > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, wait);
        function done() {
          clearTimeout(timer);
          wakeMarketDriver = null;
          resolve();
        }
        wakeMarketDriver = done;
      });
    }
  }
}

/**
 * For a host that doesn't drive jobs itself (the web host's Worker): step
 * the market job for up to `budgetMs`, so each status read moves it along.
 * On an auto-driving host this only reads.
 */
export async function advanceMarketBulk(
  budgetMs: number,
): Promise<MarketBulkJob | null> {
  const j = loadMarketJob();
  if (!j || j.status !== 'running' || autoDrive) return marketSnapshot(j);
  const until = Date.now() + budgetMs;
  for (;;) {
    const { job: after, nextAt } = await stepMarketBulk(j.id);
    if (after.id !== j.id || after.status !== 'running') return after;
    const wait = nextAt === null ? 0 : nextAt - Date.now();
    if (Date.now() + Math.max(wait, 0) >= until) return after;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
}

/**
 * Startup: pick up a market job a crash or quit interrupted. Unlike a
 * registrar job (a renew is money), market writes cost nothing, so the
 * names not yet sent carry on; a name that was mid-request is recorded as
 * unknown, never re-sent.
 */
function resumeInterruptedMarketBulk(): void {
  const j = loadMarketJob();
  if (!j || j.status !== 'running') return;
  if (autoDrive) void driveMarketBulk(j.id);
}

// A legacy or restored job has no approval receipt. Never let a browser poll
// start its provider writes or recover previously displayed transfer codes.
export function approvedBulkContinuation(method: string): boolean {
  if (method === 'advanceMarketBulk') {
    const market = loadMarketJob();
    return (
      !market || market.status !== 'running' || market.ownerApproved === true
    );
  }
  const job = loadJob();
  if (!job) return true;
  if (job.op.kind === 'renew' || job.op.kind === 'authCode') return false;
  return (
    job.ownerApproved === true ||
    job.op.kind === 'autoRenew' ||
    job.op.kind === 'privacy' ||
    (job.op.kind === 'lock' && job.op.locked === true)
  );
}
