import { reviewExpiries } from '../core/services/expiry-review';
import { transactionPolicy } from '../shared/transaction-policy';
import {
  startBulk,
  startMarketBulk,
  approvedBulkContinuation,
  retireUnapprovedMarketJob,
  isBulkRunning,
  resetBulkMemory,
} from '../core/services/bulk-jobs';
import { tianhuLookup } from './tianhu';
import {
  configureTianhu,
  refreshComparisons,
} from '../core/services/renewal-evidence';
import { publishSelfHostedRegistrar } from './registrar-publication';
import { acquireRenewalPricingLease } from './renewal-pricing-lease';
import { configureNamecomTransferEvidence } from '../core/services/namecom-transfer-evidence';
import { hasParkio } from './parkio-backup';
import { parkioFetch } from './parkio-routes';
import { ParkioSync } from './parkio-sync';
import { configureParkioProjection } from '../core/services/parkio-projection';
import { parkioRows, parkioCacheStatus } from '../shared/parkio';
import { parkioStore } from './parkio-runtime';
import { connectionResponse } from './connection-response';
import { CONNECTION_RESULT_HEADER } from '../shared/connection-contract';
import type { ApiMethodName, ConnectRegistrarResult } from '../shared/ipc';
import { getAdminInventory } from '../core/services/admin-inventory';
import { adminInventoryQuerySchema } from '../shared/admin-inventory';
import {
  clearLoginAttempts,
  loginSource,
  reserveLoginAttempt,
} from './login-rate-limit';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import {
  managesMcpAuthority,
  replacesMcpAuthority,
  MCP_GENERATION_RECEIPT,
} from '../shared/mcp-lifecycle';
import { configureMcpGeneration } from '../core/mcp/oauth';
import {
  delegatedMcpAuth,
  verifyGatewayRequest,
} from '../shared/gateway-proof';
import {
  ApiValidationError,
  deleteDomainsMethod,
  invoke,
  type ApiMethod,
} from '../core/api';
import {
  DOMAIN_DELETION_RECEIPT_HEADER,
  DOMAIN_DELETION_RECEIPT_VERSION,
  domainDeletionReceipt,
} from '../shared/domain-deletion';
import { MCP_PUBLIC_PATHS, createMcpRoutes } from '../core/mcp/routes';
import { setAppIdentity } from '../core/app-info';
import { stepRenewalPricing, syncAll } from '../core/services/auto-sync';
import { enableRateFetch } from '../core/services/exchange-rates';
import { configureSyncDiagnostics } from '../core/services/sync-diagnostics';
import {
  configureIncrementalRenewalPricing,
  enrolledDynadotPricing,
  connectRegistrarAccount,
  getPortfolioPricing,
  getRenewalPricingStatus,
  getCachedPortfolio,
  getRegistrarMetadata,
} from '../core/services/registrars';
import { getSettings } from '../core/services/settings';
import { BundleError } from '../core/storage/bundle';
import {
  Namespace,
  configureStore,
  flushWrites,
  hydrateStores,
} from '../core/storage/namespace';
import {
  registrarCredentialsMethod,
  marketCredentialsMethod,
} from '../core/api';
import { sealForExport, validExportKey } from '../shared/bundle-seal.mjs';
import { APP_VERSION, webApi } from './api';
import {
  buildAuthConfig,
  checkPassword,
  clearSessionCookie,
  createSession,
  isAuthenticated,
  readCookie,
  revokeSession,
  sameOrigin,
  SESSION_COOKIE,
  sessionCookie,
  type AuthConfig,
} from './auth';
import { tenantDataCipher, parseRootSecret } from './keys';
import { withRequestLock } from './lock';
import { openTenantDocuments } from './storage/d1-doc-store';
import { runMigrations } from '../core/storage/migrations';
import { configureProxyTransport } from '../core/services/proxy-transport';
import { configureConsentIp } from '../core/services/consent-ip';
import { migrateLegacyProxies } from '../core/services/proxies';
import { createWorkerProxyFetch, workerProxyPolicy } from './proxy-transport';
import { configureManagedProxy } from '../core/services/managed-proxy';
import { createPublicPortfolioRoutes } from './public-portfolio';
import { createPublicationRoutes } from './publication-routes';
import { PublicationReadCache } from './publication-inputs';
import { PublicationStore } from './publication-store';
import { publicationBackupMethods } from './publication-backup';
import { createPublicSalesRoutes } from './public-sales';
import { createSalesInternalRoutes } from './sales-internal';
import { createSalesRoutes } from './sales-routes';
import { createLanderRoutes } from './lander-routes';
import { createNotificationRoutes } from './notification-routes';
import {
  NotificationStore,
  notificationSchemaReady,
} from './notification-store';
import { wakePortfolioNotifications } from './notification-wake';
import { SalesStore } from './sales-store';
import { hasSales } from './sales-backup';
import {
  createVerifiedSaleObserver,
  salesControlState,
  changedSalesDomains,
  reconcileScheduledSales,
} from './sales-observation';
import { SalesInquiryStore } from './sales-inquiry-store';
import { reconcileSalesOutcomes } from './sales-reconciliation';
import { retireRootRequest, withRootLease } from './root-retirement';
import {
  marketListings,
  configureExplicitPublication,
} from '../core/services/markets/sync';
import { toAscii } from '../shared/domain-name';
import type { ListingTrafficHistory } from '../shared/markets';
import {
  dynadotLanderTrafficConfig,
  readDynadotLanderTraffic,
} from './dynadot-lander-traffic';

// The Cloudflare Worker host: the same core (services, API table, storage
// façade) as the desktop app behind an HTTP transport. See
// docs/web-deployment.md.
//
// Per-isolate: the DocStore and derived keys are built once from env (bindings
// are stable for an isolate's life). Per-request: every namespace is
// re-hydrated from D1 — one query — so two isolates (or a cron and a request)
// never serve each other stale memory, and writes are flushed before the
// response goes out. Requests that touch state run one at a time within the
// isolate (src/worker/lock.ts), so that cycle can't interleave with another
// request's.

// A small set of known conflicts has actionable UI guidance. Never
// interpolate a thrown message, provider value or account label.
function publicApiFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (message.startsWith('These credentials are already connected as '))
    return 'These credentials are already connected. Edit the existing account instead.';
  if (message.startsWith('Another account is already named '))
    return 'Another account is already named that. Choose a different name.';
  if (message.startsWith('Unknown account "'))
    return 'Unknown account. Choose an account in Settings.';
  if (message.endsWith(' market account already uses that registrar account.'))
    return 'A market account already uses that registrar account.';
  switch (message) {
    case 'The registrar connection changed while reading. Refresh the portfolio.':
    case 'The registrar account is disabled or its status could not be verified. No operation was sent.':
    case 'The market account or registrar connection changed during validation. Try again.':
    case 'The connection route changed during validation. Try again.':
    case 'This account uses the fixed IP proxy, but no proxy is configured. Add one in Settings → Proxy.':
    case 'Account changed while loading detail; refresh the portfolio.':
    case 'The registrar connection changed. No operation was sent. Refresh the portfolio.':
      return message;
    default:
      return 'The request could not be completed.';
  }
}

interface Boot {
  auth: AuthConfig;
  raw: Awaited<ReturnType<typeof openTenantDocuments>>['raw'];
}

let boot: Boot | null = null;
let bootFor = '';
const publicationReads = new PublicationReadCache();
function capturePublicationInputs() {
  publicationReads.capture({
    domains: getCachedPortfolio()?.domains ?? [],
    accounts: getRegistrarMetadata(),
  });
}

/** The env values boot depends on. If they change under a live isolate
 *  (wrangler dev reloading .dev.vars; a secret rotated in place), the cached
 *  keys and auth config must not outlive them. */
function bootFingerprint(env: Env): string {
  return [
    env.DOMBOT_SECRET,
    env.DOMBOT_PARKIO_ENABLED,
    env.DOMBOT_GATEWAY_SECRET,
    env.DOMBOT_WORKSPACE_ID,
    Reflect.get(env, 'DOMBOT_NAMECOM_TRANSFER_EVIDENCE'),
    env.DOMBOT_PASSWORD,
    env.DOMBOT_AUTH,
    env.DOMBOT_MANAGED_PROXY_URL,
    env.DOMBOT_MANAGED_PROXY_IP,
    env.DOMBOT_PROXY_SCHEDULER_IP,
    env.DOMBOT_PROXY_RELAY_URL,
    Reflect.get(env, 'DOMBOT_PROXY_ALTERNATE_HOST'),
    Reflect.get(env, 'DOMBOT_PROXY_ALTERNATE_IP'),
    env.CF_ACCESS_TEAM_DOMAIN,
    env.CF_ACCESS_AUD,
  ].join('\u0000');
}

/** Called under the request lock. Cache only completed initialization: an
 * in-flight migration belongs to its incoming Worker request. */
async function bootOnce(env: Env): Promise<Boot> {
  const fp = bootFingerprint(env);
  if (boot && bootFor === fp) return boot;
  boot = null;
  publicationReads.clear();
  const initialized = await (async () => {
    setAppIdentity({ version: APP_VERSION, platform: 'web' });
    enableRateFetch();
    const root = parseRootSecret(env.DOMBOT_SECRET);
    const { raw, store } = await openTenantDocuments(env.DB, root);
    configureStore(store);
    // Once per isolate, before any request hydrates. Renames copy raw rows,
    // so values move still sealed.
    await runMigrations(raw, store);
    const scheduler = {
      ip:
        env.DOMBOT_AUTH === 'gateway'
          ? env.DOMBOT_PROXY_SCHEDULER_IP
          : undefined,
      tenant: env.DOMBOT_WORKSPACE_ID,
      service: env.DOMBOT_PROXY_SCHEDULER,
      relayUrl: env.DOMBOT_PROXY_RELAY_URL,
      managedUrl: env.DOMBOT_MANAGED_PROXY_URL,
      ...(env.DOMBOT_AUTH === 'gateway' &&
      typeof Reflect.get(env, 'DOMBOT_PROXY_ALTERNATE_HOST') === 'string' &&
      typeof Reflect.get(env, 'DOMBOT_PROXY_ALTERNATE_IP') === 'string'
        ? {
            alternateHost: Reflect.get(
              env,
              'DOMBOT_PROXY_ALTERNATE_HOST',
            ) as string,
            alternateIp: Reflect.get(
              env,
              'DOMBOT_PROXY_ALTERNATE_IP',
            ) as string,
          }
        : {}),
    };
    configureProxyTransport(
      createWorkerProxyFetch(scheduler),
      workerProxyPolicy(scheduler),
    );
    configureManagedProxy(
      env.DOMBOT_AUTH === 'gateway' ? env.DOMBOT_MANAGED_PROXY_URL : undefined,
      env.DOMBOT_AUTH === 'gateway' ? env.DOMBOT_MANAGED_PROXY_IP : undefined,
    );
    configureNamecomTransferEvidence(
      env.DOMBOT_AUTH === 'gateway' ? env.DOMBOT_WORKSPACE_ID : undefined,
      Reflect.get(env, 'DOMBOT_NAMECOM_TRANSFER_EVIDENCE'),
    );
    configureTianhu(tianhuLookup(env));
    configureIncrementalRenewalPricing(true);
    configureSyncDiagnostics(env.DOMBOT_AUTH === 'gateway');
    configureExplicitPublication(env.DOMBOT_AUTH === 'gateway');
    configureConsentIp(async () => {
      if (!requestIp) throw new Error('This request has no client IP address.');
      return requestIp;
    });
    return { auth: await buildAuthConfig(env, root), raw };
  })();
  bootFor = fp;
  boot = initialized;
  return boot;
}

/** Enter after local request admission. Hosted pricing already uses its coordinator. */
async function runRenewalPricing<T>(env: Env, run: () => Promise<T>) {
  if (env.DOMBOT_AUTH === 'gateway') return run();
  const { raw } = await bootOnce(env);
  // Cron can have pending inventory writes before entering the quote step.
  await flushWrites();
  const lease = await acquireRenewalPricingLease(env.DB);
  if (!lease) return getRenewalPricingStatus();
  try {
    return await raw.withWriteGuard(lease.guard, async () => {
      // The outside hydrate may precede another isolate's completed step.
      await hydrateStores();
      try {
        return await run();
      } finally {
        await flushWrites();
      }
    });
  } finally {
    await lease
      .release()
      .catch(() => console.warn('renewal-pricing-lease release failed'));
  }
}

// This lower bound is local to the tenant and cannot travel in backups.
// Persist before credential writes so a delayed, previously signed request
// cannot use the replacement credentials even after coordinator restart.
const mcpGeneration = new Namespace<number>('mcp-generation', { local: true });

/** Fresh view of the store for this request. */
async function hydrate(env: Env, oauthOnly = false): Promise<void> {
  // OAuth emits approval revisions in meta so existing browser tabs can
  // discover a new pairing request without reloading.
  await hydrateStores(
    oauthOnly
      ? new Set(['settings', 'mcp', 'meta', 'mcp-generation'])
      : undefined,
  );
  configureParkioProjection([]);
  if (!oauthOnly && (await hasParkio(env.DB))) {
    const install = async (refresher?: (manual: boolean) => Promise<void>) => {
      const observations = await (await parkioStore(env)).observations();
      configureParkioProjection(
        parkioRows(observations, []),
        refresher,
        observations.map((o) => parkioCacheStatus(o.source)),
      );
    };
    const refresh = async (manual: boolean) => {
      await new ParkioSync(await parkioStore(env)).due(manual);
      await install(refresh);
    };
    await install(env.DOMBOT_PARKIO_ENABLED === 'true' ? refresh : undefined);
  }
  // Idempotent and a no-op once done; its writes flush with the request's.
  if (!oauthOnly) await migrateLegacyProxies();
  if (!oauthOnly) capturePublicationInputs();
  resetBulkMemory();
}

type Vars = {
  auth: AuthConfig;
  dynadotTrafficNames?: ReadonlySet<string>;
};
const app = new Hono<{ Bindings: Env; Variables: Vars }>();

// Hydration and middleware may fail before the method-level catch runs.
// Avoid Hono's default logging of arbitrary exception objects.
app.onError((_error, c) => {
  console.error('[worker] request failed');
  return c.json({ error: 'The request could not be completed.' }, 500);
});

function retainRequestWork(c: Context, work: Promise<unknown>): void {
  let context: Pick<ExecutionContext, 'waitUntil'>;
  try {
    context = c.executionCtx;
  } catch {
    // The same Hono app is exercised without a Worker context in Node tests.
    // Those callers still await the foreground work.
    return;
  }
  context.waitUntil(work.catch(() => {}));
}

// Anonymous access is limited to the published projection. Never hydrate the
// private store or decrypt credentials to serve these pages.
app.route('/', createPublicPortfolioRoutes());
app.route('/', createPublicSalesRoutes());
// The user's IP address for the stateful request being handled, which
// Cloudflare sets as CF-Connecting-IP at the edge. Registrar agreements that
// record it read it through configureConsentIp (see bootOnce). Stateful
// requests run one at a time (withRequestLock), so one variable is enough.
let requestIp: string | null = null;

// ── boot on every request ───────────────────────────────────────────────────
app.use('*', async (c, next) => {
  let b: Boot;
  try {
    if (boot && bootFor === bootFingerprint(c.env)) b = boot;
    else {
      const initialize = withRequestLock(() => bootOnce(c.env));
      // A client disconnect must not discard initialization while another
      // request is waiting for its coordination gate to be released.
      retainRequestWork(c, initialize);
      b = await initialize;
    }
  } catch {
    console.error('[worker] boot failed');
    return c.text("Domains.Domains isn't configured yet.", 503);
  }
  c.set('auth', b.auth);
  await next();
});

// ── hydrate → handle → flush, serialized, for handlers that have state ─────
// Applied per route, *after* the checks that need no portfolio store (session cookie,
// origin, auth mode), so an unauthenticated request never costs a full
// decrypt of D1 or a turn on the lock. Under the lock a bulk step can't be
// re-hydrated out from under by a poll, and a burst of logins counts every
// attempt.
const stateful: MiddlewareHandler<{ Bindings: Env; Variables: Vars }> = (
  c,
  next,
) => {
  const work = withRequestLock(async () => {
    requestIp = c.req.header('cf-connecting-ip') ?? null;
    try {
      const oauthOnly =
        c.req.path !== '/mcp' &&
        MCP_PUBLIC_PATHS.some((path) =>
          path.endsWith('*')
            ? c.req.path.startsWith(path.slice(0, -1))
            : path === c.req.path,
        );
      let generation: number | undefined;
      const method = c.req.param('method') ?? '';
      if (
        c.env.DOMBOT_AUTH === 'gateway' &&
        c.req.method !== 'OPTIONS' &&
        (oauthOnly ||
          c.req.path === '/mcp' ||
          managesMcpAuthority(method) ||
          replacesMcpAuthority(method))
      ) {
        const proof = await verifyGatewayRequest(
          c.env.DOMBOT_GATEWAY_SECRET ?? '',
          c.env.DOMBOT_WORKSPACE_ID ?? '',
          c.req.raw,
        );
        generation = proof?.mcp?.generation ?? proof?.mcpGeneration;
        if (!generation) {
          c.res = c.json({ error: 'Missing current MCP authority' }, 401);
          return;
        }
      }
      await hydrate(c.env, oauthOnly);
      if (generation !== undefined) {
        const current = mcpGeneration.get('minimum') ?? 0;
        if (!Number.isSafeInteger(current) || generation < current) {
          c.res = c.json({ error: 'Expired MCP authority' }, 401);
          return;
        }
        if (generation > current) {
          await mcpGeneration.set('minimum', generation);
          await flushWrites();
        }
        if (replacesMcpAuthority(method))
          c.header(MCP_GENERATION_RECEIPT, String(generation));
        configureMcpGeneration(generation);
      }
      const beforeNotificationSync =
        Reflect.get(c.env, 'DOMBOT_NOTIFICATION_V1') === 'true' && !oauthOnly
          ? JSON.stringify(
              getRegistrarMetadata().map((a) => [
                a.accountId,
                a.sync.lastSyncedAt,
                a.sync.lastError,
              ]),
            )
          : '';
      const salesReady = !oauthOnly && (await hasSales(c.env.DB));
      const beforeSales = salesReady
        ? salesControlState(c.env)
        : new Map<string, string>();
      await next();
      try {
        if (salesReady)
          await reconcileSalesOutcomes(await SalesStore.from(c.env));
        await flushWrites();
        if (!oauthOnly) capturePublicationInputs();
        if (
          Reflect.get(c.env, 'DOMBOT_NOTIFICATION_V1') === 'true' &&
          !oauthOnly &&
          beforeNotificationSync !==
            JSON.stringify(
              getRegistrarMetadata().map((a) => [
                a.accountId,
                a.sync.lastSyncedAt,
                a.sync.lastError,
              ]),
            )
        ) {
          try {
            await wakePortfolioNotifications(c.env);
          } catch {
            console.warn('notification-wake-unavailable');
          }
        }
        if (c.req.method !== 'GET' && salesReady)
          await (
            await SalesStore.from(c.env)
          ).reconcile(
            createVerifiedSaleObserver(c.env),
            changedSalesDomains(beforeSales, salesControlState(c.env)),
          );
      } catch {
        // The handler already answered, but its data didn't land; the next
        // hydrate will show the pre-request state. Say so instead of 200.
        console.error('[worker] persist failed');
        c.res = c.json({ error: 'Could not save changes.' }, 500);
      }
    } finally {
      configureMcpGeneration(undefined);
      requestIp = null;
    }
  });
  // Finish the already-authorized work and release the queue even when the
  // browser aborts a timed-out read. Keep failures on the foreground promise.
  retainRequestWork(c, work);
  return work;
};
// The MCP surface is bearer-authenticated by its own routes, and the gate
// (Settings → MCP) and OAuth state live in the store, so those paths hydrate
// before their handlers run.
for (const path of MCP_PUBLIC_PATHS) app.use(path, stateful);

// ── security headers ────────────────────────────────────────────────────────
// Mirrors the desktop renderer's CSP (src/electron/index.ts): same-origin
// only. The renderer talks to /api on its own origin and nothing else.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function secure(c: Context): boolean {
  return new URL(c.req.url).protocol === 'https:';
}

// ── auth endpoints (password mode) ──────────────────────────────────────────

app.get('/auth/status', async (c) => {
  const auth = c.get('auth');
  return c.json({
    mode: auth.mode,
    rootRetirement: auth.mode !== 'gateway',
    authenticated: await isAuthenticated(auth, c.req.raw, c.env.DB),
    version: APP_VERSION,
    sales: c.env.DOMBOT_SALES_V1 === 'true',
    notifications:
      Reflect.get(c.env, 'DOMBOT_NOTIFICATION_V1') === 'true' &&
      (await notificationSchemaReady(c.env.DB)),
  });
});

app.post(
  '/auth/login',
  async (c, next) => {
    const auth = c.get('auth');
    if (auth.mode !== 'password')
      return c.json({ error: 'No login in this mode' }, 404);
    if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
    await next();
  },
  async (c) => {
    const auth = c.get('auth');
    const source = await loginSource(c.req.raw, auth.sessionKey!);
    if (!source) return c.json({ error: 'Cannot identify login source' }, 503);
    const wait = await reserveLoginAttempt(c.env.DB, source);
    if (wait > 0) {
      c.header('Retry-After', String(Math.ceil(wait / 1000)));
      return c.json(
        {
          error: `Too many attempts. Try again in ${Math.ceil(wait / 1000)}s.`,
        },
        429,
      );
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      password?: string;
    };
    if (
      typeof body.password !== 'string' ||
      !(await checkPassword(auth, body.password))
    ) {
      return c.json({ error: 'Wrong password' }, 401);
    }
    await clearLoginAttempts(c.env.DB, source);
    c.header(
      'Set-Cookie',
      sessionCookie(await createSession(auth.sessionKey!), secure(c)),
    );
    return c.json({ ok: true });
  },
);

app.post('/auth/logout', async (c) => {
  if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
  const auth = c.get('auth');
  if (auth.mode === 'password') {
    await revokeSession(
      c.env.DB,
      auth.sessionKey!,
      readCookie(c.req.header('cookie'), SESSION_COOKIE),
    );
  }
  c.header('Set-Cookie', clearSessionCookie(secure(c)));
  return c.json({ ok: true });
});

// ── the API: one route over the method table ────────────────────────────────

app.route(
  '/publishing',
  createPublicationRoutes(stateful, publicationReads.read),
);
app.route('/sales', createSalesRoutes(stateful));
app.route('/sales-internal/lander', createLanderRoutes(stateful));
app.route('/sales-internal', createSalesInternalRoutes());
app.route('/notifications', createNotificationRoutes(stateful));

app.post(
  '/api/:method',
  async (c, next) => {
    // Gate first — session checks read no private portfolio documents — so an
    // unauthenticated call never hydrates.
    if (!(await isAuthenticated(c.get('auth'), c.req.raw, c.env.DB))) {
      return c.json({ error: 'Not signed in' }, 401);
    }
    if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
    await next();
  },
  async (c, next) => {
    await next();
    // The owner-only handler resolves the eligible names under the state lock.
    // Fetch the external report after that lock is released.
    const names = c.get('dynadotTrafficNames');
    if (!c.res.ok || !names?.size) return;
    const config = dynadotLanderTrafficConfig(c.env.DOMBOT_DYNADOT_LANDER_GA4);
    if (!config) return;
    const payload = await c.res
      .clone()
      .json<{ result: ListingTrafficHistory }>();
    const dynadotLanderTraffic = await readDynadotLanderTraffic(
      config,
      names,
      payload.result.through,
    );
    if (dynadotLanderTraffic) {
      c.res = c.json({ result: { ...payload.result, dynadotLanderTraffic } });
    }
  },
  stateful,
  async (c) => {
    const route = c.req.param('method');
    const wrapped = route === 'owner-transaction';
    const body = (await c.req.json().catch(() => null)) as {
      method?: unknown;
      args?: unknown;
    } | null;
    // Fixed owner read for the phone gateway. The public method grammar
    // excludes hyphens. Keep all six reads inside this one stateful turn.
    if (route === 'registry-expiries') {
      if (
        c.env.DOMBOT_AUTH !== 'gateway' ||
        new URL(c.req.url).pathname !== '/api/registry-expiries'
      )
        return c.json({ error: 'Unknown method' }, 404);
      const result = reviewExpiries(body);
      c.header('Cache-Control', 'private, no-store');
      return result
        ? c.json(result)
        : c.json({ error: 'Review the current selection again.' }, 409);
    }
    if (route === 'mobile-portfolio') {
      if (
        c.env.DOMBOT_AUTH !== 'gateway' ||
        new URL(c.req.url).pathname !== '/api/mobile-portfolio'
      )
        return c.json({ error: 'Unknown method' }, 404);
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).length !== 0
      )
        return c.json({ error: 'Unexpected arguments' }, 400);
      const { portfolio, pricing } = await invoke(
        'hydrateFromCache',
        webApi.hydrateFromCache,
        [],
      );
      c.header('Cache-Control', 'private, no-store');
      return c.json({
        salesEnabled: c.env.DOMBOT_SALES_V1 === 'true',
        snapshot: { portfolio, pricing, detail: {} },
        imports: await invoke(
          'getImportedDomains',
          webApi.getImportedDomains,
          [],
        ),
        accounts: await invoke(
          'getRegistrarMetadata',
          webApi.getRegistrarMetadata,
          [],
        ),
        events: await invoke('getDomainEvents', webApi.getDomainEvents, []),
        sales: await invoke('getMarketSales', webApi.getMarketSales, []),
        listings: await invoke(
          'getMarketListings',
          webApi.getMarketListings,
          [],
        ),
      });
    }
    const args = Array.isArray(body?.args) ? (body!.args as unknown[]) : [];
    const name = (wrapped ? body?.method : route) as ApiMethodName;
    if (typeof name !== 'string' || !Object.hasOwn(webApi, name))
      return c.json({ error: 'Unknown method' }, 404);
    let entry = webApi[name];
    if (
      wrapped &&
      (c.env.DOMBOT_AUTH !== 'gateway' ||
        c.req.header('x-dombot-owner-transaction') !== '1' ||
        new URL(c.req.url).pathname !== '/api/owner-transaction')
    )
      return c.json({ error: 'Trusted gateway required' }, 403);
    if (c.env.DOMBOT_AUTH === 'gateway') {
      // This path is excluded by the gateway's public method grammar. Only a
      // signed owner request, rewritten after admission, can reach it.
      const policy = transactionPolicy(name, args);
      if (
        (wrapped &&
          (name === 'startMarketBulk' || name === 'advanceMarketBulk')) ||
        name === 'cancelMarketBulk'
      )
        await retireUnapprovedMarketJob();
      if (
        policy === 'deny' ||
        wrapped !== (policy !== 'routine') ||
        (policy === 'continue' && !approvedBulkContinuation(name))
      )
        return c.json({ error: 'Review and approve this action again.' }, 403);
      if (wrapped && name === 'startBulk') {
        const checked: ApiMethod<'startBulk'> = {
          ...webApi.startBulk,
          handler: (targets, op) => startBulk(targets, op, true),
        };
        entry = checked;
      }
      if (wrapped && name === 'startMarketBulk') {
        const checked: ApiMethod<'startMarketBulk'> = {
          ...webApi.startMarketBulk,
          handler: (targets, op) => startMarketBulk(targets, op, true),
        };
        entry = checked;
      }
    }
    try {
      if (c.env.DOMBOT_AUTH === 'gateway') {
        if (name === 'getRegistrarCredentials')
          entry = registrarCredentialsMethod(true);
        if (name === 'getMarketCredentials')
          entry = marketCredentialsMethod(true);
      }
      if (name === 'deleteDomains') {
        const sendReceipt =
          c.env.DOMBOT_AUTH === 'gateway' &&
          c.req.header(DOMAIN_DELETION_RECEIPT_HEADER) ===
            DOMAIN_DELETION_RECEIPT_VERSION;
        let receipt: string | undefined;
        const result = await invoke(
          name,
          deleteDomainsMethod(async (removed, requested) => {
            if (await hasSales(c.env.DB))
              await (await SalesStore.from(c.env)).removeNames(removed);
            if (
              await c.env.DB.prepare(
                "SELECT 1 FROM sqlite_master WHERE name='notification_outbox'",
              ).first()
            )
              await (await NotificationStore.from(c.env)).forgetNames(removed);
            if (sendReceipt)
              receipt = domainDeletionReceipt(requested, removed);
          }),
          args,
        );
        return c.json(
          { result },
          200,
          receipt ? { [DOMAIN_DELETION_RECEIPT_HEADER]: receipt } : undefined,
        );
      }
      if (
        name === 'connectRegistrarAccount' &&
        c.env.DOMBOT_AUTH !== 'gateway'
      ) {
        const { raw } = await bootOnce(c.env);
        const checked: ApiMethod<'connectRegistrarAccount'> = {
          ...webApi.connectRegistrarAccount,
          handler: (...args) =>
            connectRegistrarAccount(...args, (publish) =>
              publishSelfHostedRegistrar(raw, publish),
            ),
        };
        entry = checked;
      }
      if (
        name === 'getListingTrafficHistory' &&
        c.env.DOMBOT_DYNADOT_LANDER_GA4
      ) {
        const historyMethod = webApi.getListingTrafficHistory;
        const checked: ApiMethod<'getListingTrafficHistory'> = {
          ...historyMethod,
          handler: (names) => {
            const requested = new Set(names.map(toAscii));
            c.set(
              'dynadotTrafficNames',
              new Set(
                marketListings()
                  .filter(
                    (listing) =>
                      listing.market === 'dynadot' &&
                      listing.forSale &&
                      requested.has(listing.name),
                  )
                  .map((listing) => listing.name),
              ),
            );
            return historyMethod.handler(names);
          },
        };
        entry = checked;
      }
      if (name === 'exportData' || name === 'importData') {
        const cipher = await tenantDataCipher(
          parseRootSecret(c.env.DOMBOT_SECRET),
        );
        entry = publicationBackupMethods(
          new PublicationStore(c.env.DB, cipher),
          c.env.DOMBOT_OWNER_SITE_V2 === 'true',
          (await hasSales(c.env.DB)) ? await SalesStore.from(c.env) : undefined,
          (await hasParkio(c.env.DB)) ? await parkioStore(c.env) : undefined,
          await NotificationStore.from(c.env),
          c.env.DOMBOT_AUTH === 'gateway',
        )[name];
      }
      // The signed gateway service appends notification data and seals
      // the final result itself. Standalone responses are sealed here.
      if (name === 'exportData' && c.env.DOMBOT_AUTH !== 'gateway') {
        if (args.length !== 1 || !validExportKey(args[0]))
          return c.json({ error: 'Backup protection is required.' }, 400);
        const plain = await invoke(name, entry as ApiMethod<'exportData'>, []);
        return c.json({ result: await sealForExport(plain, args[0]) });
      }
      const method = entry;
      const run = () => invoke(name, method, args);
      let result: unknown;
      if (name === 'stepRenewalPricing') {
        result = await runRenewalPricing(c.env, run);
      } else if (
        c.env.DOMBOT_AUTH !== 'gateway' &&
        (name === 'createRegistrarAccount' || name === 'renameRegistrarAccount')
      ) {
        const { raw } = await bootOnce(c.env);
        result = await publishSelfHostedRegistrar(raw, run);
      } else {
        result = await run();
      }
      if (name === 'connectRegistrarAccount')
        return connectionResponse(
          result as ConnectRegistrarResult,
          c.req.header(CONNECTION_RESULT_HEADER),
        );
      return c.json({ result: result === undefined ? null : result });
    } catch (err) {
      if (err instanceof ApiValidationError || err instanceof BundleError) {
        return c.json({ error: err.message }, 400);
      }
      // Only the method name has passed the fixed API table lookup.
      // Exceptions may contain provider URLs or credential material.
      console.error(`[api] ${name} failed`);
      return c.json({ error: publicApiFailure(err) }, 500);
    }
  },
);

app.all('/api/*', (c) => c.json({ error: 'Method not allowed' }, 405));

// ── MCP + its OAuth server ──────────────────────────────────────────────────
// Shared with the desktop (src/core/mcp/routes.ts). Bearer-authenticated on
// its own, so it sits outside the session gate above; it answers 404 until
// the user turns it on in Settings → MCP. Behind Cloudflare Access these
// paths must be excluded from the Access policy (docs/self-hosting.md).
for (const path of MCP_PUBLIC_PATHS) {
  app.all(path, async (c) =>
    createMcpRoutes({
      managedTools:
        c.env.DOMBOT_AUTH === 'gateway'
          ? ((
              await verifyGatewayRequest(
                c.env.DOMBOT_GATEWAY_SECRET ?? '',
                c.env.DOMBOT_WORKSPACE_ID ?? '',
                c.req.raw,
              )
            )?.mcpTools ?? [])
          : undefined,
      version: APP_VERSION,
      basePath: c.env.DOMBOT_PUBLIC_BASE_PATH,
      enforceScopes: true,
      verifyStaticToken: (_token, request) => delegatedMcpAuth(request, c.env),
    }).fetch(c.req.raw),
  );
}

// ── the SPA ─────────────────────────────────────────────────────────────────
// Everything else is the renderer, served from the assets binding. In
// password mode the HTML itself is public (it has to be — it holds the login
// form) but carries no data; every data call is gated above. In the other
// modes the gate sits in front of the whole origin anyway.
app.get('*', async (c) => {
  const res = await c.env.ASSETS.fetch(c.req.raw);
  const headers = new Headers(res.headers);
  if ((headers.get('content-type') ?? '').includes('text/html')) {
    headers.set('Content-Security-Policy', CSP);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('Cache-Control', 'no-store');
  }
  return new Response(res.body, { status: res.status, headers });
});

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx?: Parameters<typeof app.fetch>[2],
  ) {
    const work = (async () => {
      if (new URL(request.url).pathname === '/auth/retire-root') {
        const body = await request
          .clone()
          .json<{ protection?: unknown }>()
          .catch(() => null);
        if (!validExportKey(body?.protection))
          return Response.json(
            { error: 'Backup protection is required.' },
            { status: 400 },
          );
        return retireRootRequest(request, env, async () => {
          const url = new URL('/api/exportData', request.url);
          return app.fetch(
            new Request(url, {
              method: 'POST',
              headers: request.headers,
              body: JSON.stringify({ args: [body!.protection] }),
            }),
            env,
            ctx,
          );
        });
      }
      return withRootLease(
        env,
        async () =>
          /^\/(?:internal\/parkio|connectors\/parkio)(?:\/|$)/.test(
            new URL(request.url).pathname,
          )
            ? parkioFetch(request, env, ctx)
            : app.fetch(request, env, ctx),
        request,
      );
    })().catch(() => {
      console.error('[worker] root admission failed');
      return Response.json(
        {
          error:
            'Encryption-root admission is unavailable. Check migrations and rotation state.',
        },
        { status: 503 },
      );
    });
    ctx?.waitUntil(work.then(() => {}).catch(() => {}));
    return work;
  },

  // Hourly cron (wrangler.jsonc). syncAll() runs only when the cache is older
  // than the configured interval, so the setting decides the real cadence.
  async scheduled(_controller, env) {
    await withRootLease(env, async () => {
      await withRequestLock(async () => {
        await bootOnce(env);
        await hydrate(env);
        if (await hasSales(env.DB))
          await reconcileSalesOutcomes(await SalesStore.from(env));
        if (await hasSales(env.DB))
          await new SalesInquiryStore(
            await SalesStore.from(env),
            env.DOMBOT_SALES_ORIGIN ?? 'https://unconfigured.invalid',
          ).cleanup();
        if (await hasParkio(env.DB)) {
          await new ParkioSync(await parkioStore(env)).due(
            false,
            env.DOMBOT_PARKIO_ENABLED === 'true' &&
              getSettings().autoSyncIntervalMinutes > 0,
          );
          const observations = await (await parkioStore(env)).observations();
          configureParkioProjection(
            parkioRows(observations, []),
            undefined,
            observations.map((o) => parkioCacheStatus(o.source)),
          );
        }
        const beforeSales = salesControlState(env);
        const minutes = getSettings().autoSyncIntervalMinutes;
        const ran = minutes > 0 && (await syncAll(minutes * 60_000));
        if (minutes > 0)
          await refreshComparisons(getPortfolioPricing, ran).catch(() =>
            console.warn('Comparison refresh deferred'),
          );
        if (await hasSales(env.DB))
          await reconcileScheduledSales(
            await SalesStore.from(env),
            env,
            beforeSales,
          );
        if (
          minutes > 0 &&
          Reflect.get(env, 'DOMBOT_CENTRAL_PRICING') !== 'true'
        )
          await runRenewalPricing(env, stepRenewalPricing);
        await flushWrites();
        capturePublicationInputs();
        if (ran) {
          try {
            await wakePortfolioNotifications(env);
          } catch {
            console.warn('notification-wake-unavailable');
          }
        }
      });
      return new Response(null, { status: 204 });
    });
  },
} satisfies ExportedHandler<Env>;

export async function enrolledPrices(
  env: Env,
  step: boolean,
): Promise<unknown> {
  const scope = Reflect.get(env, 'DYNADOT_PORTAL_SCOPE');
  const workspace = env.DOMBOT_WORKSPACE_ID;
  if (
    env.DOMBOT_AUTH !== 'gateway' ||
    !workspace ||
    !env.DOMBOT_PROXY_SCHEDULER ||
    typeof scope !== 'string' ||
    !scope ||
    Reflect.get(env, 'DOMBOT_CENTRAL_PRICING') !== 'true'
  )
    throw Error('Enrolled pricing unavailable');
  return withRequestLock(async () => {
    await bootOnce(env);
    await hydrateStores();
    try {
      if (getSettings().autoSyncIntervalMinutes <= 0 || isBulkRunning())
        return { handled: false };
      const result = await enrolledDynadotPricing(workspace, scope, step);
      return { ...result, progress: getRenewalPricingStatus() };
    } finally {
      await flushWrites();
    }
  });
}

/** Host-only cached inventory read. It shares the engine lock so holdings,
 * ownership and renewal prices belong to one hydrated state. */
export async function readAdminInventory(
  env: Env,
  input: unknown,
): Promise<unknown> {
  if (env.DOMBOT_AUTH !== 'gateway')
    throw Error('Hosted inventory admission required');
  const query = adminInventoryQuerySchema.parse(input);
  return withRequestLock(async () => {
    await bootOnce(env);
    await hydrateStores();
    try {
      return getAdminInventory(query);
    } finally {
      await flushWrites();
    }
  });
}
