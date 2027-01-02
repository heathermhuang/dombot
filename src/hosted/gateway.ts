import { expiryReview } from './expiry-review';
import { admitTransaction, transactionRoutes } from './owner-transactions';
import { tianhuInternal } from './tianhu';
import { checkPortfolioSignals } from './portfolio-signals';
import { healthPage, readHealth } from './portfolio-health';
import { activityAction, observeActivity, retainWork } from './activity';
import { legacyAsset } from './legacy-asset';
import {
  workspaceThemeIntegrity,
  workspaceThemePath,
  workspaceThemeScript,
} from './workspace-theme';
import {
  invalidateReadinessListing,
  refreshReadinessMonitors,
  trackDnsResponse,
} from './readiness-store';
import { portfolioReadinessRoutes } from './readiness-routes';
import { parseAgentReadySetup } from '../agent-readiness/setup-link';
import { mobileArtwork } from './mobile-artwork';
import { decodeBase64 } from '../shared/base64.mjs';
import { appleAvailable } from './mobile-downloads';
import { mobileNext, mobileRoutes } from './mobile';
import { drainMobilePush, wakeMobileBuyers } from './mobile-push';
import {
  finishReauthentication,
  readSessionCookie,
  sessionCookie,
  newSessionExpiresAt,
} from './account-session';
import { offMarketIntake } from './off-market-intake';
import {
  bindReferralOffer,
  pruneReferralActivity,
  recordReferral,
  saveReferralConsent,
  verifyReferral,
} from './agent-referrals';
import { agentConnectPath } from './agent-connect';
import { botKeyDirectoryPath, webBotSigner } from './web-bot-auth';
import {
  authMdPath,
  identityClaimPath,
  identityPath,
} from './agent-auth-discovery';
import {
  discoveryDocument,
  discoveryLinks,
  discoveryPaths,
  homepageMarkdown,
  prefersMarkdown,
} from './agent-discovery';
import { landingWebMcpPath, landingWebMcpScript } from './landing-webmcp';
import {
  addHelpSearchDiscovery,
  agentHelpSearch,
  agentHelpSearchPath,
} from './agent-help-search';
import {
  buyerHelpCrawlerPolicy,
  buyerHelpPage,
  buyerHelpPaths,
  buyerLookupPath,
  buyerLookupTarget,
  buyerHelpSitemap,
  buyerHelpSitemapPath,
} from './buyer-help';
import {
  agentCatalogEnabled,
  pruneAgentEvents,
  readAgentListing,
  refreshAgentCatalog,
} from './agent-catalog';
import {
  agentDiscovery,
  agentListingMarkdown,
  agentRoutes,
  trackBrowserOffer,
} from './agent-routes';
import { addAgentMetadata, agentOwnerPage } from './agent-views';
import { saleDomainSchema } from '../shared/hosted-sales';
import {
  previousSalesFormScript,
  previousSalesFormScriptPath,
} from './sales-form-previous';
import { captureInquiryRequest } from '../shared/inquiry-identity';
import { drainSecurityNotifications } from './notification-security';
import { emailBudgetExpiryStatements } from './email-campaign';
import { drainSetupReminders } from './setup-reminders';
import { setupReminderRoutes } from './setup-reminder-routes';
import {
  registrarSetupPath,
  addOneDomainPath,
  importCsvPath,
  guidedImportPath,
  portfolioSetupPath,
  setupReminderPath,
  setupReminderSchemaReady,
  signupReminderAvailable,
} from './setup-reminder-store';
import {
  notificationPreferencesSchema,
  NOTIFICATION_PREFERENCE_DRAFTS_NAMESPACE,
  NOTIFICATION_PREFERENCE_DRAFT_KEY,
} from '../shared/notification-policy';
import {
  notificationPreferenceRoutes,
  getNotificationPreferences,
  pausePortfolioMailForRestore,
} from './notification-preferences';
import {
  drainNotifications,
  wakeNotificationWorkspace,
} from './notification-dispatch';
import {
  parkioConnectorRoutes,
  cancelParkioLogin,
  parkioEnabled,
} from './parkio-connector';
import {
  PublicDomainDirectory,
  routeClaimSchema,
  DirectoryConflict,
  directoryInternal,
} from './public-domain-directory';
import { pendingWorkspace, activateWorkspace, accountLimit } from './on-demand';
import { validFirstImport } from './first-import';
import {
  addOneDomainStart,
  importStart,
  importStartScriptPath,
} from './import-start-views';
import { publicDomainRequest } from './public-domain-routes';
import {
  portfolioStart,
  onboardingScriptPath,
  onboardingScript,
  validFirstConnection,
  validFirstMarketConnection,
} from './on-demand-views';
import { summitReturn, summitRoutes } from './summit-campaign';
import { landingMcpScript, landingMcpScriptPath } from './landing-mcp';
import {
  managedDomainTotal,
  refreshManagedDomainCount,
} from './managed-domain-count';
import { landingCountScript, landingCountScriptPath } from './landing-counts';
import { landingScript, landingScriptPath } from './landing-interactions';
import { portfolioDomainRequest } from './portfolio-domain-routes';
import { portfolioDomainPublicRequest } from './portfolio-domain-public';
import { refreshPortfolioDomains } from './portfolio-domain-maintenance';
import {
  addressState,
  claimAddress,
  publicAddressRequest,
} from './portfolio-addresses';
import { consumeOps, repairOps, wakeOps } from './ops-telegram';
import { signupCountry } from './ops-telegram-signup';
import { monitorDynadotSync } from './sync-monitor';
import { receiveRelayCertificate } from './relay-certificate';
import { continueRenewalPricing, reservePricingStep } from './renewal-pricing';
import { canonicalDomain } from '../shared/publication';
import { adminRoutes, isAdmin } from './admin';
import { parkioPilotRoutes } from './parkio-pilot';
export { ParkioPilot } from './parkio-pilot';
export { ParkioLogin } from './parkio-login';
import { receiveAccountEmail, receiveCapture } from './renewal-inbox';
import {
  domainControlRequest,
  refreshDomainControls,
} from './sales-domain-control';
import {
  preOfferChoiceSalesFormScript,
  preOfferChoiceSalesFormScriptPath,
  salesFormScript,
  salesFormScriptPath,
} from '../shared/sales-form-script';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { EmailAuth, TermsAcceptanceRequired } from './email-auth';
import {
  authLimit,
  authRetrySeconds,
  AuthEmailUnavailable,
} from './auth-policy';
import { askConfirmation, askCode, pendingAsk } from './mobile-ask-views';
import { Passkeys, passkeyNameSchema } from './passkeys';
import { PARKIO_SETTINGS_PATH } from '../shared/parkio-status';
import {
  authScript,
  renewalCaptureZip,
  compareScript,
  importStartScript,
  parkioMobileScript,
  parkioNativeScript,
} from '../../hosted/generated-auth';
import {
  emailStart,
  authRetry,
  emailCode,
  emailConfirm,
  authUnavailable,
  reauthPage,
  passkeyPanel,
  withAuthScript,
} from './auth-views';
import { Accounts } from './accounts';
import { opaqueToken, tokenHash } from './crypto';
import {
  managesMcpAuthority,
  replacesMcpAuthority,
  MCP_GENERATION_RECEIPT,
} from '../shared/mcp-lifecycle';
import {
  brandFontBytes,
  brandFontHeaders,
  brandFontPath,
} from '../shared/brand-font';
import {
  productImages,
  productImageVariants,
  previousProductImages,
} from './product-images';
import { registrarLogos } from './registrar-logos';
import { sourcePage } from './source';
import { changelogPage } from './changelog';
import { loadChangelog } from './changelog-feed';
import { requestAccess, closeWorkspace } from './lifecycle';
import { legalPage, legalReady, legalVersion } from './legal';
import { supportPage } from './support';
import {
  Registration,
  registrationReady,
  registrationIds,
  emailReady,
  sendAccountEmail,
  issueRecovery,
} from './registration';
import { signupFinish, recoveryStart, checkEmail } from './registration-views';
import { sealForExport, validExportKey } from '../shared/bundle-seal.mjs';
import { mcpPolicyDenial, workspaceMcpTools } from './mcp-policy';
import {
  sharedMcpRoutes,
  sharedMcpNext,
  sharedMcpClients,
  revokeSharedMcpClient,
} from './shared-mcp';
import {
  accountForm,
  accountSecurity,
  hostedSecurity,
  home,
  page,
  workspacePage,
  recoveryForm,
} from './views';
import {
  PROOF_HEADER,
  signGatewayRequest,
  verifyGatewayRequest,
} from '../shared/gateway-proof';
import {
  canonicalRedirect,
  portfolioAlias,
  legacyPortfolioUrl,
} from './launch';
import { workspaceKey, workspaceFor, workspaceService } from './workspaces';
import { salesPublicPath } from '../shared/sales-admission';
import { drainSales, drainSalesWorkspace } from './sales-notifications';
import { recipientStatus, recordVerifiedRecipient } from './verified-recipient';
import { salesHostRequest } from './sales-host-routes';
import { salesCopyRequest } from './sales-copy-ai';
import { refreshSalesHostnames } from './sales-hostnames';
import {
  consumeDeletionReceipt,
  observeDeletionBindings,
} from './domain-deletion';
import {
  DOMAIN_DELETION_RECEIPT_HEADER,
  DOMAIN_DELETION_RECEIPT_VERSION,
} from '../shared/domain-deletion';
import { landerRequest, drainLanderConnections } from './lander-connections';
import {
  legacySalesFormScript,
  legacySalesFormScriptPath,
} from './sales-form-compat';
type GatewayVariables = {
  signupCountry?: string;
  user: Awaited<ReturnType<Accounts['session']>>;
};
type GatewayEnv = { Bindings: HostedEnv; Variables: GatewayVariables };
const app = new Hono<GatewayEnv>();
// Capture edge-owned metadata before the body limiter can replace a streamed Request.
for (const path of ['/auth/email/confirm', '/signup/verify', '/session/join']) {
  app.use(path, async (c, next) => {
    c.set('signupCountry', signupCountry(c.env, c.req.raw));
    await next();
  });
}

for (const [path, script] of [
  [salesFormScriptPath, salesFormScript],
  [preOfferChoiceSalesFormScriptPath, preOfferChoiceSalesFormScript],
  [previousSalesFormScriptPath, previousSalesFormScript],
  [legacySalesFormScriptPath, legacySalesFormScript],
])
  app.get(path, (c) =>
    c.body(script, 200, {
      'Content-Type': 'text/javascript',
      'Cache-Control': 'public,max-age=3600',
    }),
  );
const account = (env: HostedEnv) =>
  new Accounts(
    env.CONTROL_DB,
    env.AUTH_PEPPER,
    env.NOTIFICATION_SECURITY_ENABLED === 'true',
  );
const sameOrigin = (r: Request) =>
  r.headers.get('origin') === new URL(r.url).origin;
const safeNext = (value: unknown) =>
  parseAgentReadySetup(value)?.next ??
  (typeof value === 'string' &&
  /^\/w\/[a-f0-9-]{36}\//.test(value) &&
  !/[\r\n\\]/.test(value)
    ? value
    : value === '/admin' ||
        value === '/admin/analytics' ||
        value === '/connectors/parkio' ||
        value === '/admin/parkio-pilot' ||
        value === '/account' ||
        value === '/account/health' ||
        value === '/account/renewal-capture' ||
        value === '/account/close' ||
        value === '/account/agent-listings' ||
        value === '/account/mcp' ||
        value === '/account/mcp?import=1' ||
        summitReturn(value) ||
        value === registrarSetupPath ||
        value === addOneDomainPath ||
        value === importCsvPath ||
        value === guidedImportPath ||
        value === portfolioSetupPath ||
        value === setupReminderPath ||
        mobileNext(value) ||
        sharedMcpNext(value)
      ? value
      : '/app');
const mcpPath = (path: string) =>
  [
    '/mcp',
    '/authorize',
    '/token',
    '/register',
    '/revoke',
    '/oauth/status',
    '/.well-known/oauth-authorization-server',
    '/.well-known/oauth-authorization-server/mcp',
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/mcp',
  ].includes(path);

app.use(
  '*',
  bodyLimit({
    maxSize: 8 * 1024 * 1024,
    onError: (c) => c.json({ error: 'Request too large' }, 413),
  }),
);
const referralPostPath = /^\/[^/]+\/inquiries$/;
const referralBodyLimit = bodyLimit({
  maxSize: 16_384,
  onError: (c) => c.text('Message is too large.', 413),
});
app.use('*', async (c, next) => {
  if (
    c.req.method === 'POST' &&
    referralPostPath.test(c.req.path) &&
    c.req.query('referral')
  )
    return referralBodyLimit(c, next);
  await next();
});
app.use('*', async (c, next) => {
  const tianhuPath = c.req.path.match(/^\/internal\/tianhu\/([a-f0-9-]{36})$/);
  if (tianhuPath) return tianhuInternal(c.req.raw, c.env, tianhuPath[1]);
  const directoryPath = c.req.path.match(
    /^\/internal\/public-directory\/([a-f0-9-]{36})$/,
  );
  if (directoryPath)
    return directoryInternal(c.req.raw, c.env, directoryPath[1]);
  const customSiteResponse = await portfolioDomainPublicRequest(
    c.req.raw,
    c.env,
  );
  if (customSiteResponse) return customSiteResponse;
  const publicSiteResponse = await publicAddressRequest(c.req.raw, c.env);
  if (publicSiteResponse) return publicSiteResponse;
  const redirect = canonicalRedirect(c.req.raw, c.env.CANONICAL_ORIGIN);
  if (redirect) return redirect;
  let request = c.req.raw;
  const url = new URL(request.url);
  if (request.method === 'GET' || request.method === 'HEAD') {
    const asset = legacyAsset(url.pathname, request.method);
    if (asset) return asset;
  }
  const agentEnabled = agentCatalogEnabled(c.env);
  const referralTicket = url.searchParams.get('referral');
  const referralDomain =
    referralTicket && saleDomainSchema.safeParse(url.pathname.split('/')[1]);
  const referralRoute =
    referralDomain &&
    referralDomain.success &&
    (((request.method === 'GET' || request.method === 'HEAD') &&
      /^\/[^/]+$/.test(url.pathname)) ||
      (request.method === 'POST' && referralPostPath.test(url.pathname)));
  const referral = referralRoute
    ? await verifyReferral(c.env, referralTicket!, referralDomain.data)
    : null;
  if (referralRoute && !referral)
    return c.text('This referral is no longer available.', 404, {
      'Cache-Control': 'no-store',
    });
  if (referral && request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin)
      return c.text('Bad origin', 403);
    const bound = await bindReferralOffer(request, referral.grant);
    if (!bound) return c.text('Review the referred offer before sending.', 409);
    request = bound;
  }
  const handoff =
    !referral && agentEnabled && url.searchParams.get('from') === 'agent';
  const offerRequest =
    handoff &&
    request.method === 'POST' &&
    /^\/[^/]+\/inquiries$/.test(url.pathname)
      ? request.clone()
      : null;
  const negotiatesListing =
    agentEnabled &&
    !referral &&
    (request.method === 'GET' || request.method === 'HEAD') &&
    /^\/[^/]+\.[^/]+$/.test(url.pathname);
  const markdownListing =
    negotiatesListing &&
    prefersMarkdown(request.headers.get('Accept') ?? undefined);
  const publicRequest = markdownListing
    ? new Request(request, { method: 'HEAD' })
    : request;
  const domainResponse =
    url.pathname === buyerHelpSitemapPath ||
    url.pathname === authMdPath ||
    url.pathname === '/llms.txt'
      ? null
      : await publicDomainRequest(publicRequest, c.env);
  if (offerRequest && domainResponse?.status === 202) {
    const analytics = trackBrowserOffer(
      c.env,
      offerRequest,
      domainResponse.clone(),
    ).catch(() => {
      console.warn('Agent browser offer activity could not be recorded');
    });
    try {
      c.executionCtx.waitUntil(analytics);
    } catch {
      await analytics;
    }
  } else if (offerRequest) {
    void offerRequest.body?.cancel().catch(() => {});
  }
  if (domainResponse) {
    if (referral && request.method === 'POST' && domainResponse.status === 202)
      await recordReferral(c.env, referral, domainResponse.clone());
    if (!domainResponse.headers.get('Content-Type')?.startsWith('text/html'))
      return domainResponse;
    const listing = new Response(domainResponse.body, domainResponse);
    listing.headers.append('Cache-Control', 'no-transform');
    if (negotiatesListing) listing.headers.append('Vary', 'Accept');
    if (
      agentEnabled &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      listing.ok &&
      /^\/[^/]+\.[^/]+$/.test(url.pathname)
    ) {
      const domain = saleDomainSchema.safeParse(
        decodeURIComponent(url.pathname.slice(1)),
      );
      if (domain.success) {
        const live = await readAgentListing(c.env, domain.data).catch(
          () => null,
        );
        if (markdownListing) {
          const ready =
            live &&
            live.listing.revision ===
              listing.headers.get('X-Domains-Sales-Revision');
          const responseHeaders = new Headers(listing.headers);
          responseHeaders.delete('Content-Length');
          responseHeaders.set('Content-Type', 'text/markdown; charset=utf-8');
          if (ready) {
            responseHeaders.append(
              'Link',
              '<' +
                live.listing.urls.detail +
                '>; rel="alternate"; type="application/json"',
            );
            responseHeaders.append(
              'Link',
              '<' +
                live.listing.urls.discovery +
                '>; rel="llms-txt"; type="text/plain"',
            );
          }
          return new Response(
            request.method === 'HEAD'
              ? null
              : ready
                ? agentListingMarkdown(live.listing)
                : '# ' +
                  domain.data +
                  '\n\nOpen the buyer page to check current terms.\n',
            { status: ready ? 200 : 503, headers: responseHeaders },
          );
        }
        if (live)
          return addAgentMetadata(
            listing,
            live,
            handoff,
            referral
              ? { ticket: referralTicket!, partnerName: referral.partnerName }
              : undefined,
          );
      }
    }
    return listing;
  }
  // Keep gateway-rendered pages under their own script policy when the edge
  // has automatic HTML injection enabled.
  const preserveHtml =
    c.req.method === 'GET' &&
    [
      '/',
      '/signup',
      '/summit',
      '/login',
      '/recover',
      '/changelog',
      '/terms',
      '/privacy',
      '/support',
      '/support/',
      '/security',
      '/source',
    ].includes(c.req.path);
  c.header(
    'Cache-Control',
    preserveHtml ? 'no-store, no-transform' : 'no-store',
  );
  c.header('X-Content-Type-Options', 'nosniff');
  // Native POST forms may send Origin:null under no-referrer. same-origin
  // preserves their CSRF signal while suppressing cross-origin referrers.
  c.header('Referrer-Policy', 'same-origin');
  if (
    c.req.path !== '/' &&
    c.req.path !== '/domains' &&
    c.req.path !== '/changelog' &&
    c.req.path !== buyerHelpSitemapPath &&
    c.req.path !== '/sitemap.xml' &&
    c.req.path !== '/llms.txt' &&
    !buyerHelpPaths.includes(c.req.path) &&
    !/^\/w\/[a-f0-9-]+\/p\//.test(c.req.path)
  )
    c.header('X-Robots-Tag', 'noindex, nofollow');
  const pagePath = c.req.path.replace(/\/$/, '');
  const themeOnly =
    [
      '/admin',
      '/admin/analytics',
      '/admin/sync-monitor',
      '/admin/summit',
      '/connectors/parkio',
      '/oauth/consent',
    ].includes(pagePath) ||
    /^\/admin\/users\/[^/]+(?:\/domains)?$/.test(pagePath);
  c.header(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; form-action 'self'" +
      // Both consent forms can complete via the registered mobile callback.
      (c.req.path === '/mobile/v1/authorize' || c.req.path === '/oauth/consent'
        ? ' domains.domains.mobile:'
        : '') +
      "; base-uri 'none'; frame-ancestors 'none'" +
      (c.req.path === '/'
        ? "; img-src 'self'; script-src 'self'" +
          (agentEnabled && url.origin === c.env.CANONICAL_ORIGIN
            ? "; connect-src 'self'"
            : '')
        : '') +
      (c.req.path === '/support' ? "; img-src 'self'" : '') +
      (c.req.path === '/summit' ? "; img-src 'self'; script-src 'self'" : '') +
      (c.req.path.startsWith('/auth/') ||
      c.req.path.startsWith('/account') ||
      c.req.path.startsWith('/login') ||
      c.req.path === '/signup' ||
      /^\/w\/[a-f0-9-]{36}\/sales\/lander\/dns-setup$/.test(c.req.path) ||
      c.req.path === agentConnectPath
        ? "; script-src 'self'; connect-src 'self'"
        : themeOnly
          ? `; script-src '${workspaceThemeIntegrity}'`
          : ''),
  );
  await next();
});
app.onError((_error, c) =>
  c.json(
    { error: 'The request could not be completed. Please try again.' },
    500,
  ),
);
for (const [path, script] of [
  [landingMcpScriptPath, landingMcpScript],
  [landingScriptPath, landingScript],
  [landingCountScriptPath, landingCountScript],
  [landingWebMcpPath, landingWebMcpScript],
])
  app.get(path, (c) =>
    c.body(script, 200, {
      'Content-Type': 'text/javascript',
      'Cache-Control': 'public, max-age=31536000, immutable',
    }),
  );
app.get(brandFontPath, (c) => c.body(brandFontBytes, 200, brandFontHeaders));
app.get('/product/:image', async (c) => {
  const artwork = Object.values(mobileArtwork).find(
    (item) => item.path === c.req.path,
  );
  if (artwork)
    return c.body(decodeBase64(artwork.data), 200, {
      'Content-Type': artwork.type,
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
  const image = [
    ...Object.values(productImages),
    ...productImageVariants,
    ...previousProductImages,
  ].find((entry) => entry.path === c.req.path);
  if (!image) return c.notFound();
  if (!c.env.LANDING_ASSETS) return c.text('Preview unavailable', 503);
  const url = new URL(image.file, c.req.url);
  const response = await c.env.LANDING_ASSETS.fetch(new Request(url));
  if (!response.ok) return c.notFound();
  c.header('Content-Type', 'image/png');
  c.header('Cache-Control', 'public, max-age=31536000, immutable');
  return c.body(response.body);
});
app.get('/registrars/:logo', async (c) => {
  const logo = registrarLogos.find((entry) => entry.path === c.req.path);
  if (!logo) return c.notFound();
  if (!c.env.LANDING_ASSETS) return c.text('Logo unavailable', 503);
  const response = await c.env.LANDING_ASSETS.fetch(
    new Request(new URL(logo.file, c.req.url)),
  );
  if (!response.ok) return c.notFound();
  c.header('Content-Type', 'image/svg+xml');
  c.header('Cache-Control', 'public, max-age=31536000, immutable');
  return c.body(response.body);
});
app.route('/', summitRoutes());
app.get('/', async (c) => {
  const origin = new URL(c.req.url).origin;
  const catalog =
    agentCatalogEnabled(c.env) && origin === c.env.CANONICAL_ORIGIN;
  const hasPortfolio = false;
  const registrationOpen = registrationReady(c.env);
  const managed =
    origin === c.env.CANONICAL_ORIGIN
      ? await managedDomainTotal(c.env.CONTROL_DB).catch(() => null)
      : null;

  c.header('Vary', 'Accept', { append: true });
  if (catalog) c.header('Link', discoveryLinks, { append: true });
  if (prefersMarkdown(c.req.header('Accept'))) {
    return c.body(
      homepageMarkdown(
        c.env,
        origin,
        registrationOpen,
        catalog,
        hasPortfolio,
        managed,
      ),
      200,
      {
        'Content-Type': 'text/markdown; charset=utf-8',
      },
    );
  }

  const apple = await appleAvailable((work) => retainWork(c, work));
  let html = home(hasPortfolio, registrationOpen, catalog, managed, apple);
  if (catalog)
    html = html.replace(
      '</head>',
      `<script src="${landingWebMcpPath}" defer></script></head>`,
    );
  return c.html(addHelpSearchDiscovery(html, c.env, origin));
});
app.get(botKeyDirectoryPath, (c) => {
  const url = new URL(c.req.url);
  if (url.origin !== c.env.CANONICAL_ORIGIN || !c.env.WEB_BOT_AUTH_SIGNING_KEY)
    return c.notFound();
  return webBotSigner(c.env.WEB_BOT_AUTH_SIGNING_KEY).directory(url.host);
});
for (const path of discoveryPaths) {
  app.get(path, (c) => {
    const origin = new URL(c.req.url).origin;
    if (!agentCatalogEnabled(c.env) || origin !== c.env.CANONICAL_ORIGIN)
      return c.notFound();
    return discoveryDocument(path, origin);
  });
}
for (const path of buyerHelpPaths) {
  app.get(path, (c) => {
    const origin = new URL(c.req.url).origin;
    const value = path === buyerLookupPath ? c.req.query('domain') : undefined;
    if (value !== undefined) {
      const target = buyerLookupTarget(value);
      if (target) return c.redirect(target, 303);
    }
    return c.html(
      addHelpSearchDiscovery(buyerHelpPage(path, origin, value), c.env, origin),
      value === undefined ? 200 : 400,
    );
  });
}
app.all(agentHelpSearchPath, (c) => agentHelpSearch(c.req.raw, c.env));
app.route('/', agentRoutes);
app.on(
  ['GET', 'POST'],
  '/request-domain',
  bodyLimit({ maxSize: 16_384 }),
  async (c) => {
    const result = await offMarketIntake(c.req.raw, c.env);
    if (result instanceof Response) return result;
    if (c.req.method === 'POST' && result.response.status === 202) {
      try {
        c.executionCtx.waitUntil(
          drainSalesWorkspace(c.env, result.workspace).catch(() => {}),
        );
      } catch {
        /* No Worker context in route fixtures. */
      }
    }
    return result.response;
  },
);
app.get('/:domain/llms.txt', (c) =>
  agentDiscovery(c.req.raw, c.env, c.req.param('domain')),
);

app.get('/source', (c) => c.html(sourcePage(c.env.SOURCE_COMMIT)));
app.get('/changelog', async (c) => {
  const snapshot = await loadChangelog({
    cache: typeof caches === 'undefined' ? undefined : caches.default,
    archive: c.req.query('archive'),
    layer: c.req.query('layer'),
  });
  return c.html(
    changelogPage(c.req.query('layer'), snapshot),
    snapshot.unavailable ? 503 : snapshot.notFound ? 404 : 200,
  );
});
app.get('/domains', (c) => {
  // Retain the deployment's old public bookmark without promoting one seller.
  const path =
    legacyPortfolioUrl(c.env.PUBLIC_PORTFOLIO_ORIGIN) ??
    portfolioAlias(c.env.PUBLIC_PORTFOLIO_PATH);
  return path
    ? c.redirect(path + new URL(c.req.url).search, 302)
    : c.notFound();
});
app.get('/robots.txt', (c) =>
  c.text(
    'User-agent: *\nAllow: /\nDisallow: /login\nDisallow: /join\nDisallow: /account\nDisallow: /session\nDisallow: /app\n' +
      buyerHelpCrawlerPolicy(new URL(c.req.url).origin) +
      `Sitemap: ${new URL(c.req.url).origin}/sitemap.xml\n`,
  ),
);
app.get('/sitemap.xml', (c) => {
  const origin = new URL(c.req.url).origin;
  const paths = ['/', '/changelog', ...buyerHelpPaths];
  return c.body(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((path) => `<url><loc>${origin}${path}</loc></url>`).join('\n')}\n</urlset>\n`,
    200,
    { 'Content-Type': 'application/xml; charset=utf-8' },
  );
});
app.get('/llms.txt', (c) => {
  const origin = new URL(c.req.url).origin;
  return c.text(`# Domains.Domains

> Manage domain portfolios and search seller-published listings. Confirm current terms on the listing before making an inquiry.

## Public listings

- [Buyer help](${origin}/help)
- [Connect an AI assistant](${origin}/connect-agent)
- [Public catalog API](${origin}/api/agent)
- [OpenAPI definition](${origin}/api/agent/openapi.json)

## Portfolio access

- [Owner authorization](${origin}/auth.md)
- [Product updates](${origin}/changelog)
`);
});
app.get(buyerHelpSitemapPath, (c) =>
  c.body(buyerHelpSitemap(new URL(c.req.url).origin), 200, {
    'Content-Type': 'application/xml; charset=utf-8',
  }),
);
app.get('/terms', (c) =>
  c.html(legalPage('terms', c.env), legalReady(c.env) ? 200 : 503),
);
app.get('/security', (c) => c.html(hostedSecurity()));
app.get('/support', async (c) =>
  c.html(supportPage(await appleAvailable((work) => retainWork(c, work)))),
);
app.get('/support/', (c) => c.redirect('/support', 308));
app.get('/privacy', (c) =>
  c.html(legalPage('privacy', c.env), legalReady(c.env) ? 200 : 503),
);
app.get(onboardingScriptPath, (c) =>
  c.body(onboardingScript, 200, { 'Content-Type': 'text/javascript' }),
);
app.get('/auth/compare-costs.js', (c) =>
  c.body(compareScript, 200, { 'Content-Type': 'text/javascript' }),
);
app.get(importStartScriptPath, (c) =>
  c.body(importStartScript, 200, { 'Content-Type': 'text/javascript' }),
);
app.get(workspaceThemePath, (c) =>
  c.body(workspaceThemeScript, 200, {
    'Content-Type': 'application/javascript; charset=utf-8',
    'Cache-Control': 'public, max-age=3600',
  }),
);
app.get('/auth/browser.js', (c) => {
  c.header('Content-Type', 'text/javascript; charset=utf-8');
  return c.body(authScript);
});
app.get('/auth/parkio-mobile.js', (c) =>
  c.body(parkioMobileScript, 200, {
    'Content-Type': 'text/javascript; charset=utf-8',
  }),
);
app.get('/auth/parkio-native.js', (c) =>
  c.body(parkioNativeScript, 200, {
    'Content-Type': 'text/javascript; charset=utf-8',
  }),
);
// Retrying an email proof must not take a signed-in, stale session through
// /login: that route intentionally returns existing sessions to the app.
app.get('/auth/email/retry', async (c) => {
  const user = await account(c.env).session(readSessionCookie(c.req.raw));
  return c.redirect(
    (user ? '/account/reauth' : '/login') +
      '?next=' +
      encodeURIComponent(safeNext(c.req.query('next'))),
    303,
  );
});
app.post('/auth/email/request', bodyLimit({ maxSize: 4096 }), async (c) => {
  if (!sameOrigin(c.req.raw)) return c.text('Bad origin', 403);
  const form = await c.req.parseBody();
  const next = safeNext(form.next);
  if (!emailReady(c.env)) {
    c.header('Retry-After', '300');
    return c.html(
      authRetry('Email sign-in is temporarily unavailable.', 300, next),
      503,
    );
  }
  const accounts = account(c.env);
  const sessionUser =
    form.intent === 'reauth'
      ? await accounts.session(readSessionCookie(c.req.raw))
      : null;
  if (form.intent === 'reauth' && !sessionUser)
    return c.redirect(
      '/login?next=' + encodeURIComponent(safeNext(form.next)),
      303,
    );
  const email = z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((x) => x.toLowerCase())
    .safeParse(sessionUser?.email ?? form.email);
  if (!email.success) return c.text('Enter a valid email address.', 400);
  const user = sessionUser ?? undefined;

  if (user && (await new Passkeys(c.env).list(user)).length)
    return c.redirect('/account/reauth?next=' + encodeURIComponent(next), 303);
  if (
    !(await accounts.rateLimit('email-auth:email:' + email.data, 2)) ||
    !(await accounts.rateLimit(
      'email-auth:ip:' + (c.req.header('cf-connecting-ip') ?? 'local'),
      authLimit(c.env.AUTH_EMAIL_IP_LIMIT, 200, 2000),
    )) ||
    !(await accounts.rateLimit(
      'email-auth:global',
      authLimit(c.env.AUTH_EMAIL_GLOBAL_LIMIT, 400, 5000),
    ))
  ) {
    const retry = authRetrySeconds();
    c.header('Retry-After', String(retry));
    return c.html(
      authRetry(
        'Please wait before requesting another email. If you already received a link or code, use that one.',
        retry,
        next,
      ),
      429,
    );
  }
  let waitUntil: ((promise: Promise<unknown>) => void) | undefined;
  try {
    const ctx = c.executionCtx;
    waitUntil = (promise) => ctx.waitUntil(promise);
  } catch {
    /* Direct unit-test invocation has no Worker context. */
  }
  try {
    const id = await new EmailAuth(c.env).issue(
      user?.email ?? email.data,
      next,
      user ?? undefined,
      readSessionCookie(c.req.raw),
      waitUntil,
    );
    const ask = await pendingAsk(c.env, next);
    return c.html(ask ? askCode(id, next, ask) : emailCode(id, '', next), 202);
  } catch (error) {
    if (!(error instanceof AuthEmailUnavailable)) throw error;
    if (error.retryAfter > 0) c.header('Retry-After', String(error.retryAfter));
    return c.html(authRetry(error.message, error.retryAfter, next), 503);
  }
});
app.get('/auth/email/confirm', async (c) => {
  const id = c.req.query('id') ?? '',
    token = c.req.query('token') ?? '';
  const proof = await new EmailAuth(c.env).peek(id, token);
  return proof
    ? c.html(
        emailConfirm(
          id,
          token,
          proof.email,
          !proof.user_id,
          '',
          'token',
          !proof.user_id && (await signupReminderAvailable(c.env)),
          safeNext(proof.next_path),
        ),
      )
    : c.html(authUnavailable(safeNext(c.req.query('next'))), 400);
});
app.post('/auth/email/confirm', bodyLimit({ maxSize: 4096 }), async (c) => {
  if (!sameOrigin(c.req.raw)) return c.text('Bad origin', 403);
  if (
    !(await account(c.env).rateLimit(
      'email-auth:verify:' + (c.req.header('cf-connecting-ip') ?? 'local'),
      authLimit(c.env.AUTH_EMAIL_VERIFY_LIMIT, 600, 5000),
    ))
  )
    return c.text('Too many attempts. Try later.', 429);
  const form = await c.req.parseBody();
  const id = typeof form.id === 'string' ? form.id : '';
  const link = typeof form.token === 'string';
  const proof = link
    ? form.token
    : typeof form.code === 'string'
      ? form.code.normalize('NFKC').replace(/[\s-]/g, '')
      : form.code;
  let result;
  try {
    result =
      typeof proof === 'string'
        ? await new EmailAuth(c.env).consume(
            id,
            proof,
            link,
            form.accept === 'yes' && form.legalVersion === legalVersion,
            readSessionCookie(c.req.raw),
            form.setupReminder === 'yes',
            c.get('signupCountry'),
          )
        : null;
  } catch (error) {
    if (!(error instanceof TermsAcceptanceRequired)) throw error;
    return c.html(
      emailConfirm(
        id,
        String(proof),
        error.email,
        true,
        '',
        link ? 'token' : 'code',
        await signupReminderAvailable(c.env),
        safeNext(error.next),
      ),
      200,
    );
  }
  if (!result && !link) {
    const next = safeNext(form.next);
    const ask = await pendingAsk(c.env, next);
    if (ask)
      return c.html(
        askCode(
          id,
          next,
          ask,
          'Check the code and try again, or request a new one.',
        ),
        400,
      );
  }
  if (!result)
    return c.html(
      link
        ? authUnavailable(safeNext(form.next))
        : emailCode(
            id,
            'We couldn’t confirm that code. Check the six digits and try again, or request a new link if it has expired or is unavailable.',
            safeNext(form.next),
          ),
      400,
    );
  if (result.signup && c.env.OPS_TELEGRAM_QUEUE) wakeOps(c.env, c.executionCtx);
  c.header('Set-Cookie', sessionCookie(c.req.url, result.token));
  return c.redirect(safeNext(result.next), 303);
});
app.post('/internal/ops/relay-certificate', bodyLimit({ maxSize: 1024 }), (c) =>
  receiveRelayCertificate(c.req.raw, c.env),
);
app.post('/internal/notifications/:workspace/wake', async (c) => {
  if (c.env.NOTIFICATION_POLICY_ENABLED !== 'true')
    return c.json({ ok: false }, 404);
  const id = c.req.param('workspace');
  if (!/^[a-f0-9-]{36}$/.test(id)) return c.json({ ok: false }, 400);
  const proof = await verifyGatewayRequest(
    await workspaceKey(c.env, id),
    id,
    c.req.raw,
  );
  if (
    proof?.owner !== null ||
    proof.sales?.purpose !== 'portfolio-notifications'
  )
    return c.json({ ok: false }, 403);
  await wakeNotificationWorkspace(c.env, id);
  return c.json({ ok: true }, 202);
});

app.route('/mobile/v1', mobileRoutes());
app.route('/', transactionRoutes());
app.route('/', notificationPreferenceRoutes());

app.get('/account/reauth', async (c) => {
  const user = await account(c.env).session(readSessionCookie(c.req.raw));
  if (!user)
    return c.redirect(
      '/login?next=' + encodeURIComponent(safeNext(c.req.query('next'))),
      303,
    );
  const credential = await c.env.CONTROL_DB.prepare(
    'SELECT password_hash FROM users WHERE id=?1',
  )
    .bind(user.id)
    .first<{ password_hash: string }>();
  const next = safeNext(c.req.query('next'));
  const ask = await pendingAsk(c.env, next);
  if (ask)
    return c.html(
      askConfirmation(next, ask, {
        email: user.email,
        passkey: (await new Passkeys(c.env).list(user)).length > 0,
        password: !!credential?.password_hash.startsWith('scrypt-v1:'),
      }),
    );
  return c.html(
    reauthPage(
      safeNext(c.req.query('next')),
      (await new Passkeys(c.env).list(user)).length > 0,
      user.email,
      credential?.password_hash.startsWith('scrypt-v1:') ?? false,
      c.req.query('reason') === 'domain-setup' ? 'domain-setup' : undefined,
      user.workspace_id,
    ),
  );
});
app.post('/auth/password/confirm', bodyLimit({ maxSize: 4096 }), async (c) => {
  if (!sameOrigin(c.req.raw)) return c.text('Bad origin', 403);
  const accounts = account(c.env),
    old = readSessionCookie(c.req.raw),
    user = await accounts.session(old);
  const form = await c.req.parseBody();
  const resume = '/login?next=' + encodeURIComponent(safeNext(form.next));
  if (!user || !old) return c.redirect(resume, 303);
  if ((await new Passkeys(c.env).list(user)).length)
    return c.text('Confirm with an existing passkey.', 403);
  if (!(await accounts.rateLimit('stepup:' + user.id, 6)))
    return c.text('Too many attempts.', 429);
  const verified =
    typeof form.password === 'string' && form.password.length <= 256
      ? await accounts.login(user.email, form.password)
      : null;
  if (!verified && (await pendingAsk(c.env, safeNext(form.next))))
    return c.html(
      page(
        'Confirm Ask',
        '<section class="account phone-approval"><h1>Check your password</h1><p>Your phone is still connected.</p><a class="button" href="/account/reauth?next=' +
          encodeURIComponent(safeNext(form.next)) +
          '">Try again</a></section>',
      ),
      401,
    );
  if (!verified)
    return c.text(
      'Password not recognized. Try again or use a confirmation email.',
      401,
    );
  const token = opaqueToken(),
    previous = await tokenHash(old),
    replacement = await tokenHash(token),
    now = Date.now();
  const [issued] = await c.env.CONTROL_DB.batch([
    c.env.CONTROL_DB.prepare(
      `INSERT INTO sessions(token_hash,user_id,expires_at,authenticated_at,auth_method)
      SELECT ?1,u.id,?2,?3,'password' FROM sessions s JOIN users u ON u.id=s.user_id JOIN workspaces w ON w.id=u.workspace_id
      WHERE s.token_hash=?4 AND s.expires_at>?3 AND w.enabled=1 AND u.id=?5 AND u.password_hash=?6 AND NOT EXISTS(SELECT 1 FROM passkeys WHERE user_id=u.id)
      RETURNING user_id`,
    ).bind(
      replacement,
      newSessionExpiresAt(now),
      now,
      previous,
      verified.id,
      verified.credentialHash,
    ),
    ...finishReauthentication(c.env, previous, replacement, now),
  ]);
  if (issued.results.length !== 1) return c.redirect(resume, 303);
  c.header('Set-Cookie', sessionCookie(c.req.url, token));
  return c.redirect(safeNext(form.next), 303);
});
app.post('/auth/passkeys/:action', bodyLimit({ maxSize: 32768 }), async (c) => {
  if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
  const accounts = account(c.env),
    session = readSessionCookie(c.req.raw),
    user = await accounts.session(session),
    keys = new Passkeys(c.env);
  if (
    !(await accounts.rateLimit(
      'passkey:ip:' + (c.req.header('cf-connecting-ip') ?? 'local'),
      30,
    )) ||
    (user && !(await accounts.rateLimit('passkey:user:' + user.id, 20)))
  )
    return c.json({ error: 'Too many attempts. Try later.' }, 429);
  const action = c.req.param('action');
  const nameForm =
    action === 'rename' &&
    c.req
      .header('content-type')
      ?.startsWith('application/x-www-form-urlencoded');
  const form = nameForm ? await c.req.parseBody() : await c.req.json();
  if (action === 'options') {
    if (!['register', 'login', 'reauth'].includes(form.kind))
      return c.json({ error: 'Invalid request' }, 400);
    if (form.kind !== 'login' && !user)
      return c.json({ error: 'Sign in first' }, 401);
    if (form.kind === 'register' && user && !(await keys.fresh(user)))
      return c.json(
        {
          error: 'Confirm your identity before continuing.',
          reauth: '/account/reauth?next=%2Faccount',
        },
        428,
      );
    try {
      return c.json(
        await keys.options(
          form.kind,
          form.kind === 'login' ? undefined : user!,
          session,
          safeNext(form.next),
        ),
      );
    } catch {
      return c.json(
        {
          error:
            'Passkeys are unavailable or the ten-passkey limit was reached.',
        },
        400,
      );
    }
  }
  if (action === 'verify') {
    if (
      typeof form.id !== 'string' ||
      !form.response ||
      typeof form.response.id !== 'string'
    )
      return c.json({ error: 'Invalid request' }, 400);
    const token = await keys.verify(
      form.id,
      form.response,
      user ?? undefined,
      session,
    );
    if (!token)
      return c.json(
        { error: 'Passkey confirmation was not completed. Try again.' },
        400,
      );
    c.header('Set-Cookie', sessionCookie(c.req.url, token));
    const destination = await c.env.CONTROL_DB.prepare(
      'SELECT next_path FROM webauthn_challenges WHERE id=?1 AND consumed_at IS NOT NULL',
    )
      .bind(form.id)
      .first<{ next_path: string }>();
    return c.json({ next: safeNext(destination?.next_path) });
  }
  if (action === 'remove' || action === 'rename') {
    if (!user || !session) return c.json({ error: 'Sign in first' }, 401);
    if (!(await keys.fresh(user)))
      return c.json(
        {
          error: 'Confirm your identity before continuing.',
          reauth: '/account/reauth?next=%2Faccount',
        },
        428,
      );
    if (action === 'rename') {
      const name = passkeyNameSchema.safeParse(form.name);
      if (typeof form.id !== 'string' || !name.success)
        return c.json(
          {
            error:
              'Enter a passkey name of 1–80 characters without control characters.',
          },
          400,
        );
      if (!(await keys.rename(user, form.id, name.data, session)))
        return c.json(
          {
            error:
              'Passkey could not be renamed. Confirm your identity and try again.',
          },
          400,
        );
      return nameForm ? c.redirect('/account', 303) : c.json({ ok: true });
    }
    if (
      typeof form.id !== 'string' ||
      !(await keys.remove(user, form.id, session))
    )
      return c.json({ error: 'Passkey could not be removed.' }, 400);
    return c.json({ ok: true });
  }
  return c.notFound();
});
app.get('/signup', (c) =>
  c.html(
    registrationReady(c.env)
      ? emailStart('/app', '', 'signup')
      : page(
          'Request free access',
          `<form action="/signup" method="post"><span class="eyebrow">Free early access</span><h1>Request early access.</h1><p>The hosted service is free during early access, by invitation and subject to capacity. We review requests before issuing a private invitation. Registrar charges are separate.</p><label>Email<input name="email" type="email" autocomplete="email" maxlength="254" required></label><button type="submit">Request free access</button><p class="note">We use this address to review your request and arrange an invitation. Pending requests expire after 30 days. No account is created by submitting this form.</p><p><a href="/login">Already have an account? Sign in</a></p></form>`,
          undefined,
          { href: '/', label: 'Product home' },
        ),
  ),
);
app.post('/signup', bodyLimit({ maxSize: 4096 }), async (c) => {
  if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
  const accounts = account(c.env);
  if (
    !(await accounts.rateLimit('signup:global', 20)) ||
    !(await accounts.rateLimit(
      `signup:${c.req.header('cf-connecting-ip') ?? 'local'}`,
      3,
    ))
  )
    return c.text('Too many access requests. Try again later.', 429);
  const parsed = z
    .object({
      email: z
        .string()
        .trim()
        .email()
        .max(254)
        .transform((x) => x.toLowerCase()),
    })
    .safeParse(await c.req.parseBody());
  if (!parsed.success)
    return c.html(
      page(
        'Check your email address',
        '<h1>Enter a valid email address.</h1><p><a href="/signup">Return to your request</a></p>',
      ),
      400,
    );
  if (registrationReady(c.env)) {
    const registration = new Registration(
      c.env.CONTROL_DB,
      c.env.AUTH_PEPPER,
      registrationIds(c.env),
      accountLimit(c.env),
    );
    if (!(await registration.hasCapacity()))
      return c.html(
        page(
          'Early access is full',
          '<h1>Early access is full.</h1><p>All available accounts are currently in use. Please check back later. Existing customers can still sign in.</p><p><a href="/login">Sign in</a></p>',
        ),
        503,
      );
    if (!(await accounts.rateLimit(`signup:email:${parsed.data.email}`, 2)))
      return c.text('Please wait before requesting another link.', 429);
    const code = await registration.issue(parsed.data.email);
    if (
      code &&
      !(await sendAccountEmail(c.env, parsed.data.email, code, 'signup'))
    )
      return c.html(
        page(
          'Email temporarily unavailable',
          '<h1>Email is temporarily unavailable.</h1><p>No account has been created. Please try again later.</p>',
        ),
        503,
      );
    return c.html(checkEmail('signup'), 202);
  }
  if (!(await requestAccess(c.env.CONTROL_DB, parsed.data.email))) {
    c.header('Retry-After', '3600');
    return c.html(
      page(
        'Access requests at capacity',
        '<h1>Access requests are at capacity.</h1><p>Please try again later or contact domains@domains.domains. No account has been created.</p>',
      ),
      503,
    );
  }
  return c.html(
    page(
      'Access request received',
      '<h1>Request received.</h1><p>Access is by invitation and subject to capacity. If an account is available, we will arrange an invitation after review. If you already have an account, sign in or use account recovery.</p><p><a href="/login">Sign in</a> · <a href="/">Return home</a></p>',
    ),
    202,
  );
});
app.get('/signup/verify', async (c) => {
  if (!registrationReady(c.env)) return c.redirect('/signup', 303);
  const code = c.req.query('code') ?? '';
  const email = await new Registration(
    c.env.CONTROL_DB,
    c.env.AUTH_PEPPER,
    registrationIds(c.env),
    accountLimit(c.env),
  ).emailFor(code);
  return email
    ? c.html(
        signupFinish(code, email, '', await signupReminderAvailable(c.env)),
      )
    : c.html(
        page(
          'Verification link unavailable',
          '<h1>This link is unavailable.</h1><p>It may have expired or already been used.</p><p><a href="/signup">Request a new verification link</a></p>',
        ),
        400,
      );
});
app.post('/signup/verify', bodyLimit({ maxSize: 4096 }), async (c) => {
  if (!sameOrigin(c.req.raw)) return c.text('Bad origin', 403);
  if (!registrationReady(c.env))
    return c.text('Registration is temporarily unavailable.', 503);
  const accounts = account(c.env);
  if (
    !(await accounts.rateLimit(
      `signup:claim:${c.req.header('cf-connecting-ip') ?? 'local'}`,
      10,
    ))
  )
    return c.text('Too many attempts. Try again later.', 429);
  const form = z
    .object({
      code: z.string().regex(/^[a-f0-9]{64}$/),
      password: z.string().min(12).max(256),
      confirm: z.string().min(12).max(256),
      accept: z.literal('yes'),
      legalVersion: z.literal(legalVersion),
      setupReminder: z.literal('yes').optional(),
    })
    .safeParse(await c.req.parseBody());
  if (!form.success || form.data.password !== form.data.confirm)
    return c.html(
      page(
        'Check your details',
        '<h1>Check your details.</h1><p>Use matching passwords of at least 12 characters and accept the Terms and acknowledge the Privacy Policy. Return to your verification link to try again; your link has not been used.</p>',
      ),
      400,
    );
  const registration = new Registration(
    c.env.CONTROL_DB,
    c.env.AUTH_PEPPER,
    registrationIds(c.env),
    accountLimit(c.env),
  );
  const remind =
    form.data.setupReminder === 'yes' && (await signupReminderAvailable(c.env));
  let user;
  try {
    user = await registration.claim(
      form.data.code,
      form.data.password,
      remind,
      c.get('signupCountry'),
    );
    if (c.env.OPS_TELEGRAM_QUEUE) wakeOps(c.env, c.executionCtx);
  } catch {
    return c.html(
      page(
        'Account not created',
        '<h1>No account was created.</h1><p>The link may have expired or already been used, or early access may be full.</p><p><a href="/signup">Try registration again</a> · <a href="/login">Sign in</a></p>',
      ),
      409,
    );
  }
  if (remind) {
    try {
      await recordVerifiedRecipient(
        c.env,
        user.workspace_id,
        user.email,
        Date.now(),
      );
    } catch {
      // The queued reminder still requires an exact verified recipient before sending.
    }
  }
  const token = await accounts.newSession(user);
  if (!token) return c.redirect('/login', 303);
  c.header('Set-Cookie', sessionCookie(c.req.url, token));
  return c.redirect('/app', 303);
});
app.post('/recover/request', bodyLimit({ maxSize: 4096 }), async (c) => {
  if (!sameOrigin(c.req.raw)) return c.text('Bad origin', 403);
  if (!emailReady(c.env))
    return c.text(
      'Email recovery is temporarily unavailable. Contact domains@domains.domains.',
      503,
    );
  const accounts = account(c.env);
  if (
    !(await accounts.rateLimit(
      `recovery:ip:${c.req.header('cf-connecting-ip') ?? 'local'}`,
      3,
    )) ||
    !(await accounts.rateLimit('recovery:global', 20))
  )
    return c.text('Too many requests. Try again later.', 429);
  const form = await c.req.parseBody();
  const email = z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((s) => s.toLowerCase())
    .safeParse(form.email);
  if (!email.success)
    return c.html(recoveryStart('Enter a valid email address.'), 400);
  if (!(await accounts.rateLimit(`recovery:email:${email.data}`, 2)))
    return c.text('Please wait before requesting another link.', 429);
  const code = await issueRecovery(c.env.CONTROL_DB, email.data);
  if (code) await sendAccountEmail(c.env, email.data, code, 'recovery');
  // Match unknown, disabled, and known accounts, including provider failures.
  return c.html(checkEmail('recovery'), 202);
});
app.get('/account/close', async (c) => {
  const user = await account(c.env).session(readSessionCookie(c.req.raw));
  if (!user) return c.redirect('/login', 303);
  if (!(await new Passkeys(c.env).fresh(user)))
    return c.redirect('/account/reauth?next=%2Faccount%2Fclose', 303);
  return c.html(
    workspacePage(
      'Close your account',
      `<form action="/account/close" method="post"><h1>Close your account.</h1><p>Before closing your account, <a href="/w/${user.workspace_id}/#/settings?tab=import-export">export your backup</a>. Closing disables browser, API, paired-agent and public-collection access immediately. Your registrar accounts and domain registrations are not changed.</p><p>We retain your portfolio data for 30 days so support can help recover an accidental closure. Physical erasure is then handled by the operator. Your account identity is never assigned to another person.</p><label>Type CLOSE MY ACCOUNT<input name="confirmation" required></label><button class="danger-button" type="submit">Close my account</button><p><a href="/account">Keep my account</a></p></form>`,
      user.workspace_id,
      'account',
    ),
  );
});
app.post('/account/close', bodyLimit({ maxSize: 4096 }), async (c) => {
  if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
  const accounts = account(c.env),
    user = await accounts.session(readSessionCookie(c.req.raw));
  if (!user) return c.json({ error: 'Not signed in' }, 401);
  if (!(await new Passkeys(c.env).fresh(user)))
    return c.redirect('/account/reauth?next=%2Faccount%2Fclose', 303);
  if (!(await accounts.rateLimit(`closure:${user.id}`, 6)))
    return c.text('Too many attempts. Try again later.', 429);
  const form = await c.req.parseBody();
  if (
    form.confirmation !== 'CLOSE MY ACCOUNT' ||
    (form.password !== undefined &&
      (typeof form.password !== 'string' || form.password.length > 256))
  )
    return c.text('Type CLOSE MY ACCOUNT exactly to confirm.', 400);
  const verified =
    typeof form.password === 'string'
      ? await accounts.login(user.email, form.password)
      : await c.env.CONTROL_DB.prepare(
          'SELECT password_hash AS credentialHash FROM users WHERE id=?1',
        )
          .bind(user.id)
          .first<{ credentialHash: string }>();
  if (!verified)
    return c.text(
      'Your password was not recognized. Return to account settings and try again.',
      401,
    );
  const configured = await workspaceFor(c.env, user.workspace_id);
  if (!configured && (await pendingWorkspace(c.env, user.workspace_id))) {
    if (
      !(await closeWorkspace(c.env.CONTROL_DB, user, verified.credentialHash))
    )
      return c.text(
        'Your account changed during closure. Sign in and try again.',
        409,
      );
    c.header('Set-Cookie', sessionCookie(c.req.url, ''));
    return c.html(
      page(
        'Account closed',
        '<h1>Your account is closed.</h1><p>Contact support within 30 days if you need help recovering an accidental closure.</p>',
      ),
    );
  }
  if (!configured)
    return c.text('Account is unavailable. Contact support.', 503);
  // Serialize behind current tenant operations and pause scheduled sync before
  // disabling ingress. This changes only the two requested settings.
  const pause = new Request(new URL('/api/updateSettings', c.req.url), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: new URL(c.req.url).origin,
    },
    body: JSON.stringify({
      args: [{ autoSyncIntervalMinutes: 0, mcpEnabled: false }],
    }),
  });
  pause.headers.set(
    PROOF_HEADER,
    await signGatewayRequest(
      await workspaceKey(c.env, user.workspace_id),
      user.workspace_id,
      user.id,
      pause,
    ),
  );
  const paused = await workspaceService(c.env, configured.binding).fetch(pause);
  if (!paused.ok)
    return c.text(
      'Closure could not pause background activity. Your account remains accessible; try again or contact support.',
      503,
    );
  if (!(await closeWorkspace(c.env.CONTROL_DB, user, verified.credentialHash)))
    return c.text(
      'Your account changed during closure. Sign in and try again.',
      409,
    );
  c.header('Set-Cookie', sessionCookie(c.req.url, ''));
  return c.html(
    page(
      'Account closed',
      '<h1>Your account is closed.</h1><p>Browser, agent and public access are disabled. Contact domains@domains.domains within 30 days if you need help recovering an accidental closure.</p><p><a href="/">Return home</a></p>',
    ),
  );
});

app.get('/health', async (c) => {
  try {
    await c.env.CONTROL_DB.prepare('SELECT 1').first();
    return c.json({
      ok: true,
      service: 'domains.domains',
      scope: 'gateway-storage',
      observedAt: Date.now(),
      source: c.env.SOURCE_COMMIT ?? null,
    });
  } catch {
    return c.json(
      {
        ok: false,
        service: 'domains.domains',
        scope: 'gateway-storage',
        observedAt: Date.now(),
      },
      503,
    );
  }
});
app.route(
  '/connectors/parkio',
  parkioConnectorRoutes(
    (request, env) => account(env).session(readSessionCookie(request)),
    readSessionCookie,
  ),
);
app.route(
  '/admin/parkio-pilot',
  parkioPilotRoutes((request, env) =>
    account(env).session(readSessionCookie(request)),
  ),
);
app.route(
  '/admin',
  adminRoutes((request, env) =>
    account(env).session(readSessionCookie(request)),
  ),
);
app.get('/login', async (c) => {
  if (await account(c.env).session(readSessionCookie(c.req.raw)))
    return c.redirect(safeNext(c.req.query('next')), 303);
  const next = safeNext(c.req.query('next'));
  const ask = await pendingAsk(c.env, next);
  if (ask) return c.html(askConfirmation(next, ask));
  return c.html(
    emailStart(
      safeNext(c.req.query('next')),
      c.req.query('notice') === 'signed-out-all'
        ? 'Every browser session has been signed out.'
        : '',
    ),
  );
});
app.get('/login/password', (c) => {
  const notice =
    c.req.query('notice') === 'signed-out-all'
      ? 'Every browser session has been signed out. Sign in to continue.'
      : c.req.query('notice') === 'password-updated'
        ? 'Your password was updated and every browser session was signed out. Sign in with your new password.'
        : '';
  return c.html(
    accountForm('login', '', '', safeNext(c.req.query('next')), { notice }),
  );
});
app.get('/join', (c) =>
  c.html(accountForm('join', '', c.req.query('code') ?? '')),
);
app.get('/recover', (c) => {
  return c.html(
    !c.req.query('code') && emailReady(c.env)
      ? recoveryStart()
      : recoveryForm(c.req.query('code') ?? ''),
  );
});
app.post('/recover', bodyLimit({ maxSize: 16_384 }), async (c) => {
  if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
  const accounts = account(c.env);
  if (
    !(await accounts.rateLimit(
      `recovery:${c.req.header('cf-connecting-ip') ?? 'local'}`,
      12,
    ))
  )
    return c.text('Too many attempts. Try again later.', 429);
  const body = await c.req.parseBody();
  const form = z
    .object({
      code: z.string().regex(/^[a-f0-9]{64}$/),
      password: z.string().min(12).max(256),
      confirm: z.string(),
    })
    .safeParse(body);
  if (!form.success || form.data.password !== form.data.confirm)
    return c.html(
      recoveryForm(
        typeof body.code === 'string' && /^[a-f0-9]{64}$/.test(body.code)
          ? body.code
          : '',
        'Use matching passwords of at least 12 characters. Your link has not been used. Enter both passwords again.',
      ),
      400,
    );
  if (!(await accounts.recoverPassword(form.data.code, form.data.password)))
    return c.html(
      recoveryForm(
        '',
        'This recovery link is invalid, expired, or already used. Contact support for a new link.',
      ),
      400,
    );
  c.header('Set-Cookie', sessionCookie(c.req.url, ''));
  return c.html(
    page(
      'Password updated',
      '<h1>Password updated.</h1><p>Every browser session has been signed out. Shared MCP connections have been revoked and pending connections canceled. Sign in with your new password and reconnect trusted AI assistants. Review workspace-specific agent connections separately in MCP settings.</p><p><a class="button" href="/login">Sign in</a></p>',
    ),
  );
});
app.post('/session/:kind', bodyLimit({ maxSize: 16_384 }), async (c) => {
  if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
  const accounts = account(c.env);
  const kind = c.req.param('kind');
  // Signing out must remain available after login throttling, including when
  // several customers share a public IP. Revoke durably before clearing cookies.
  if (kind === 'logout') {
    const token = readSessionCookie(c.req.raw);
    const user = token ? await accounts.session(token) : null;
    await accounts.logout(readSessionCookie(c.req.raw));
    if (user && token && c.env.PARKIO_LOGIN) {
      try {
        c.executionCtx.waitUntil(
          cancelParkioLogin(c.env, user, token).catch(() => {}),
        );
      } catch {
        /* Unit hosts have no execution context. */
      }
    }
    c.header('Set-Cookie', sessionCookie(c.req.url, ''));
    return c.redirect('/login', 303);
  }
  if (kind !== 'login' && kind !== 'join') return c.notFound();
  if (
    !(await accounts.rateLimit(
      `ip:${c.req.header('cf-connecting-ip') ?? 'local'}`,
      30,
    ))
  )
    return c.text('Too many attempts. Try again later.', 429);
  const form = await c.req.parseBody();
  const next = safeNext(form.next);
  const emailInput =
    typeof form.email === 'string' ? form.email.trim().slice(0, 254) : '';
  const parsed = z
    .object({
      email: z
        .string()
        .trim()
        .email()
        .max(254)
        .transform((x) => x.trim().toLowerCase()),
      password: z.string().min(12).max(256),
      code: z.string().max(128).optional(),
      next: z.string().max(4096).optional(),
    })
    .safeParse(form);
  if (!parsed.success)
    return c.html(
      accountForm(
        kind,
        'Enter your email and a password of at least 12 characters.',
        typeof form.code === 'string' ? form.code : '',
        next,
        { email: emailInput },
      ),
      400,
    );
  const { email, password, code } = parsed.data;
  if (!(await accounts.rateLimit(`email:${email}`, 12)))
    return c.text('Too many attempts. Try again later.', 429);
  let user;
  if (kind === 'join') {
    try {
      user = await accounts.claimInvite(
        email,
        password,
        code ?? '',
        c.get('signupCountry'),
      );
      if (c.env.OPS_TELEGRAM_QUEUE) wakeOps(c.env, c.executionCtx);
    } catch {
      return c.html(
        accountForm(
          'join',
          'The invitation is invalid, expired, or already claimed.',
          code,
          next,
          { email },
        ),
        400,
      );
    }
  } else user = await accounts.login(email, password);
  if (!user)
    return c.html(
      accountForm(
        'login',
        'Email or password was not recognized. Check your details and try again.',
        '',
        next,
        { email },
      ),
      401,
    );
  const token = await accounts.newSession(user);
  if (!token)
    return c.html(
      accountForm(
        'login',
        'Your credentials changed during sign-in. Please sign in again.',
        '',
        next,
        { email },
      ),
      401,
    );
  c.header('Set-Cookie', sessionCookie(c.req.url, token));
  return c.redirect(safeNext(parsed.data.next), 303);
});
// The first-domain watch is only a hint. Never ask an owner to replay
// an import unless the current tenant confirms there are no holdings.
async function outstandingImport(
  env: HostedEnv,
  user: { id: string; workspace_id: string },
) {
  if (!env.OPS_TELEGRAM_QUEUE) return false;
  return !!(await env.CONTROL_DB.prepare(
    "SELECT 1 FROM pending_workspaces p JOIN ops_telegram_domain_watch d ON d.user_id=? JOIN users u ON u.id=d.user_id AND u.workspace_id=p.workspace_id WHERE p.workspace_id=? AND p.reason='import' AND p.activated_at IS NOT NULL",
  )
    .bind(user.id, user.workspace_id)
    .first()
    .catch(() => null));
}
app.get('/app', async (c) => {
  const user = await account(c.env).session(readSessionCookie(c.req.raw));
  if (user && (await outstandingImport(c.env, user)))
    return c.redirect('/account/health', 303);
  return user
    ? c.redirect(`/w/${user.workspace_id}/`, 303)
    : c.redirect('/login', 303);
});
app.get('/account/mcp', async (c) => {
  const user = await account(c.env).session(readSessionCookie(c.req.raw));
  const importing = c.req.query('import') === '1';
  if (!user) {
    const next = importing ? '/account/mcp?import=1' : '/account/mcp';
    return c.redirect('/login?next=' + encodeURIComponent(next), 303);
  }
  if (await pendingWorkspace(c.env, user.workspace_id)) {
    return c.html(
      importing
        ? importStart(user.workspace_id, true)
        : addOneDomainStart(user.workspace_id, '', true),
    );
  }
  if (!(await workspaceFor(c.env, user.workspace_id)))
    return c.html(
      page(
        'Private portfolio unavailable',
        '<section class="account"><h1>Your private portfolio is unavailable.</h1><p>AI setup needs an active portfolio. <a href="/account/mcp">Try again</a> or <a href="mailto:domains@domains.domains">contact support</a>.</p></section>',
        undefined,
        { href: '/account', label: 'Account security' },
      ),
      503,
    );
  return c.redirect(`/w/${user.workspace_id}/#/settings?tab=mcp`, 303);
});
app.route('/', setupReminderRoutes());
app.route('/account/readiness', portfolioReadinessRoutes());

app.get('/session', async (c) => {
  const user = await account(c.env).session(readSessionCookie(c.req.raw));
  return user
    ? c.json({
        email: user.email,
        workspaceId: user.workspace_id,
        label: user.label,
      })
    : c.json({ error: 'Not signed in' }, 401);
});

app.post('/api/renewal-capture', (c) => receiveCapture(c.req.raw, c.env));
app.get('/downloads/renewal-capture.zip', (c) =>
  c.body(
    Uint8Array.from(atob(renewalCaptureZip), (ch) => ch.charCodeAt(0)),
    200,
    {
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="renewal-capture.zip"',
      'Cache-Control': 'no-store',
    },
  ),
);
app.get('/account/renewal-capture', async (c) => {
  const user = await account(c.env).session(readSessionCookie(c.req.raw));
  if (!user) return c.redirect('/login?next=%2Faccount%2Frenewal-capture', 303);
  return c.html(
    workspacePage(
      'Renewal capture',
      `<section class="account"><h1>Capture annual fees</h1><p>Collect renewal fees when you visit your registrar. The helper never signs you in or places an order.</p>
 <ol><li>In <a href="/w/${user.workspace_id}/#/renewals">Renewals</a>, open Renewal records and create a private forwarding address. Keep it private. Anyone with it can submit suggestions.</li>
 <li><a href="/downloads/renewal-capture.zip">Download the Chrome extension</a>, unzip it, open chrome://extensions, enable Developer mode and choose Load unpacked. Select the extracted folder.</li>
 <li>On your registrar’s domain list, open Renewal capture. Enter your private address, selected names and the exact table headings. Confirm the currency and one-year term. Enable access only on a trusted registrar page.</li>
 <li>Review matches in Renewals before saving. A browser suggestion cannot override a current API quote or manual price.</li></ol>
 <p>Requires a visible table with one domain and one annual fee per row. Multi-year fees, combined totals and unsupported layouts need manual review. The helper stores this site’s settings, selected names and last fees locally. It sends only matching names, fees, currency, term, time and your private address to Domains.Domains. Disconnect from the extension on the same site to clear the local settings. Disable the address in Renewals to revoke delivery.</p>
 <p>Prefer email? Forward itemized renewal messages to the same address. A rule in your email provider can automate forwarding. Check your provider’s forwarding permissions before enabling it.</p></section>`,
      user.workspace_id,
      'setup',
    ),
  );
});
app.get('/account/health', async (c) => {
  const user = await account(c.env).session(readSessionCookie(c.req.raw));
  if (!user) return c.redirect('/login?next=%2Faccount%2Fhealth', 303);
  const id = user.workspace_id;
  if (await pendingWorkspace(c.env, id))
    return c.redirect('/w/' + id + '/', 303);
  if (!(await account(c.env).rateLimit('health:' + user.id, 60)))
    return c.text('Please try again shortly.', 429);
  const offset = Math.min(
    1000000,
    Math.max(0, Number.parseInt(c.req.query('offset') ?? '0', 10) || 0),
  );
  const info = await readHealth(
    c.env,
    id,
    c.req.query('q') ?? '',
    offset,
  ).catch(() => null);
  if (
    info &&
    info.owned === 0 &&
    info.archived === 0 &&
    !info.unobservedAccounts &&
    !info.failedAccounts &&
    !info.staleAccounts &&
    (await outstandingImport(c.env, user))
  )
    return c.html(importStart(id, false, true));
  const limited = info?.owned
    ? await c.env.CONTROL_DB.prepare(
        "SELECT 1 FROM renewal_pricing_checks WHERE workspace_id=? AND outcome='unsupported' AND checked_at>unixepoch()*1000-7200000",
      )
        .bind(id)
        .first()
        .catch(() => null)
    : null;
  return c.html(healthPage(id, info, !!limited), info ? 200 : 503);
});
app.get('/account', async (c) => {
  const user = await account(c.env).session(readSessionCookie(c.req.raw));
  if (!user) return c.redirect('/login', 303);
  const keys = await new Passkeys(c.env).list(user);
  const credential = await c.env.CONTROL_DB.prepare(
    'SELECT password_hash FROM users WHERE id=?1',
  )
    .bind(user.id)
    .first<{ password_hash: string }>();
  const links: { href: string; label: string }[] = [
    { href: portfolioSetupPath, label: 'Portfolio setup guide' },
  ];
  links.push({
    href: '/account/health',
    label: 'Portfolio health and import recovery',
  });
  links.push({
    href: '/account/renewal-capture',
    label: 'Capture annual renewal fees',
  });
  if (await setupReminderSchemaReady(c.env))
    links.push({
      href: '/account/setup-reminder',
      label: 'Portfolio setup reminder',
    });
  if (agentCatalogEnabled(c.env))
    links.push({
      href: '/account/agent-listings',
      label: 'Agent listings and activity',
    });
  if (isAdmin(c.env, user))
    links.push({ href: '/admin', label: 'System administration' });
  return c.html(
    withAuthScript(
      accountSecurity(user, '', {
        password: credential?.password_hash.startsWith('scrypt-v1:') ?? false,
        passkeys: passkeyPanel(keys),
        links,
      }),
    ),
  );
});
app.get('/account/agent-listings', async (c) => {
  if (!agentCatalogEnabled(c.env)) return c.notFound();
  const user = await account(c.env).session(readSessionCookie(c.req.raw));
  if (!user) return c.redirect('/login?next=%2Faccount%2Fagent-listings', 303);
  const cursor = c.req.query('cursor');
  const dns = c.req.query('dns');
  const after = saleDomainSchema.safeParse(cursor);
  const check = saleDomainSchema.safeParse(dns);
  return c.html(
    await agentOwnerPage(
      c.env,
      user.workspace_id,
      after.success ? after.data : '',
      check.success ? check.data : '',
    ),
  );
});
app.post(
  '/account/agent-listings/referrals',
  bodyLimit({ maxSize: 4096 }),
  async (c) => {
    if (!sameOrigin(c.req.raw)) return c.text('Bad origin', 403);
    const user = await account(c.env).session(readSessionCookie(c.req.raw));
    if (!user)
      return c.redirect('/login?next=%2Faccount%2Fagent-listings', 303);
    const input = z
      .object({
        domain: saleDomainSchema,
        listing: z.uuid(),
        revision: z.uuid(),
        enabled: z
          .enum(['true', 'false'])
          .transform((value) => value === 'true'),
      })
      .safeParse(await c.req.parseBody());
    if (!input.success)
      return c.text(
        'Review the current listing before changing referrals.',
        400,
      );
    if (!(await saveReferralConsent(c.env, user.workspace_id, input.data)))
      return c.text('The current listing could not be shared.', 409);
    return c.redirect('/account/agent-listings', 303);
  },
);
app.post('/account/sessions/logout', async (c) => {
  if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
  const accounts = account(c.env);
  const user = await accounts.session(readSessionCookie(c.req.raw));
  if (!user) return c.json({ error: 'Not signed in' }, 401);
  // Derive the affected identity from the session, never a posted user/workspace.
  await accounts.logoutAll(user);
  c.header('Set-Cookie', sessionCookie(c.req.url, ''));
  return c.redirect('/login?notice=signed-out-all', 303);
});
app.post('/account/password', bodyLimit({ maxSize: 16384 }), async (c) => {
  if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
  const accounts = account(c.env);
  const user = await accounts.session(readSessionCookie(c.req.raw));
  if (!user) return c.json({ error: 'Not signed in' }, 401);
  if (!(await new Passkeys(c.env).fresh(user)))
    return c.redirect('/account/reauth?next=%2Faccount', 303);
  if (!(await accounts.rateLimit(`password:${user.id}`, 6)))
    return c.text('Too many attempts. Try again later.', 429);
  const parsed = z
    .object({
      oldPassword: z.string().max(256),
      newPassword: z.string().min(12).max(256),
    })
    .safeParse(await c.req.parseBody());
  if (!parsed.success)
    return c.html(
      accountSecurity(
        user,
        'Use a new password of at least 12 characters. Enter your current password again to retry.',
      ),
      400,
    );
  if (
    !(await accounts.changePassword(
      user,
      parsed.data.oldPassword,
      parsed.data.newPassword,
    ))
  )
    return c.html(
      accountSecurity(
        user,
        'Your current password was not recognized, or your credentials changed. Enter your current password again to retry.',
      ),
      401,
    );
  c.header('Set-Cookie', sessionCookie(c.req.url, ''));
  return c.redirect('/login/password?notice=password-updated', 303);
});

// RFC 8414 and RFC 9728 issuer-path discovery forms.
const sharedMcp = sharedMcpRoutes();
app.on(['POST', 'OPTIONS'], '/', (c) => {
  if (new URL(c.req.url).origin !== c.env.CANONICAL_ORIGIN) return c.notFound();
  return sharedMcp.fetch(c.req.raw, c.env);
});
for (const path of [
  '/mcp',
  '/authorize',
  '/register',
  '/token',
  '/revoke',
  '/oauth/consent',
  authMdPath,
  identityPath,
  identityClaimPath,
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-authorization-server/mcp',
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
])
  app.all(path, (c) => sharedMcp.fetch(c.req.raw, c.env));

app.get('/.well-known/:kind/w/:workspace/*', (c) => {
  const kind = c.req.param('kind');
  if (
    !['oauth-authorization-server', 'oauth-protected-resource'].includes(kind)
  )
    return c.notFound();
  return c.redirect(
    `/w/${c.req.param('workspace')}/.well-known/${kind}${kind === 'oauth-protected-resource' ? '/mcp' : ''}`,
    302,
  );
});

// Allow an in-flight same-origin import to finish if the tab closes while
// setup is running. Use the original request once, with all owner checks intact.
app.use('/w/:workspace/api/importDomains', async (c, next) => {
  if (c.req.method !== 'POST' || !sameOrigin(c.req.raw)) return next();
  return retainWork(c, next());
});
app.all('/w/:workspace/*', async (c) => {
  const id = c.req.param('workspace');
  let configured = await workspaceFor(c.env, id);
  if (!configured && (await pendingWorkspace(c.env, id))) {
    const user = await account(c.env).session(readSessionCookie(c.req.raw));
    if (!user)
      return c.req.method === 'GET'
        ? c.redirect('/login?next=' + encodeURIComponent(`/w/${id}/`), 303)
        : c.json({ error: 'Not signed in' }, 401);
    if (user.workspace_id !== id)
      return c.json({ error: 'Account access denied' }, 403);
    const path = new URL(c.req.url).pathname.slice(`/w/${id}`.length);
    if (['/', '/import'].includes(path) && c.req.method === 'GET') {
      c.header(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      );
      return c.html(
        path === '/import'
          ? importStart(id)
          : portfolioStart(
              id,
              '',
              c.env.DOMBOT_MANAGED_PROXY_IP ?? '',
              parkioEnabled(c.env, id),
              c.req.query('setup') === 'registrar',
              c.req.query('continue') === 'setup',
            ),
      );
    }
    const marketConnection = path === '/api/connectMarketAccount';
    const connecting =
      marketConnection || path === '/api/connectRegistrarAccount';
    const importing = path === '/api/importDomains';
    if (
      (!connecting && !importing && path !== '/start') ||
      c.req.method !== 'POST'
    )
      return c.notFound();
    if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
    // Old open onboarding pages may still submit the former Import button.
    // Navigation never requests setup, even for that legacy form.
    if (path === '/start') {
      const form = await c.req.parseBody();
      return form.reason === 'import'
        ? c.redirect(`/w/${id}/import`, 303)
        : c.text('Choose how to add your domains.', 400);
    }
    if (
      importing &&
      !validFirstImport(
        await c.req.raw
          .clone()
          .json()
          .catch(() => null),
      )
    )
      return c.json(
        {
          error:
            'Submit at least one valid domain and correct any invalid import fields before saving.',
        },
        400,
      );
    if (!(await account(c.env).rateLimit(`provision:${id}`, 6)))
      return c.json(
        { error: 'Setup request limit reached. Please try again later.' },
        429,
      );
    if (connecting) {
      if (
        !(marketConnection ? validFirstMarketConnection : validFirstConnection)(
          await c.req.raw
            .clone()
            .json()
            .catch(() => null),
        )
      )
        return c.json(
          {
            error: 'Enter the required account credentials before connecting.',
          },
          400,
        );
    }
    const setupReference = crypto.randomUUID();
    try {
      await activateWorkspace(
        c.env,
        user,
        marketConnection ? 'market' : connecting ? 'registrar' : 'import',
        setupReference,
      );
      configured = await workspaceFor(c.env, id);
      if (!configured) throw Error('Portfolio not admitted');
      // Continue through the usual owner/API checks and tenant mutation path.
      // Credentials/import rows stay in this request, never in setup metadata.
    } catch {
      console.error('Portfolio activation failed', {
        operationId: setupReference,
        code: 'setup_unavailable',
      });
      if (importing) await observeActivity(c, user.id, 'setup_error');
      c.header('X-Setup-Reference', setupReference);
      c.header('Retry-After', '30');
      return c.json(
        {
          error:
            'Your portfolio could not be prepared yet. Retry in a moment, or contact support if setup keeps failing. Your sign-in is unchanged.',
          supportReference: setupReference,
        },
        503,
      );
    }
  }
  if (!configured) return c.json({ error: 'Portfolio not found' }, 404);
  const workspace = await c.env.CONTROL_DB.prepare(
    'SELECT id FROM workspaces WHERE id=?1 AND enabled=1',
  )
    .bind(id)
    .first();
  if (!workspace) return c.json({ error: 'Portfolio not found' }, 404);
  const url = new URL(c.req.url);
  const base = `/w/${id}`;
  if (url.pathname.slice(base.length).startsWith('/internal/parkio'))
    return c.json({ error: 'Forbidden' }, 403);
  if (
    url.pathname.slice(base.length).startsWith('/connectors/parkio') &&
    c.req.method !== 'GET' &&
    !sameOrigin(c.req.raw)
  )
    return c.json({ error: 'Bad origin' }, 403);
  const path = url.pathname.slice(base.length) || '/';
  // Hono decodes route literals before matching. Do not sign a mutation as a
  // different route from the one classified here. Method names under the
  // canonical API prefix are already decoded and validated below.
  const routedPath = c.req.path.slice(base.length);
  if (
    c.req.method === 'POST' &&
    url.pathname !== c.req.path &&
    (/^\/(sales|publishing|mcp)(?:\/|$)/.test(routedPath) ||
      (routedPath.startsWith('/api/') &&
        !url.pathname.startsWith(base + '/api/')))
  )
    return c.json({ error: 'Use the canonical action path.' }, 403);

  const publicRequest =
    mcpPath(path) ||
    /^\/p\/[a-z0-9-]+(?:\/c\/[a-z0-9-]+)?$/.test(path) ||
    salesPublicPath(path, c.req.method);
  if (
    path === '/request-domain' ||
    path.startsWith('/sales-internal') ||
    path.startsWith('/platform-internal')
  )
    return c.json({ error: 'Not found' }, 404);
  // Polls have their own allowance, separate from registration/issuance.
  // Bound public metadata/status traffic before it can enter the tenant.
  if (
    (path === '/oauth/status' ||
      path === '/revoke' ||
      path.startsWith('/.well-known/')) &&
    !(await account(c.env).rateLimit(
      `public-oauth:${id}:${path}:${c.req.header('cf-connecting-ip') ?? 'local'}`,
      path === '/oauth/status' ? 900 : 60,
    ))
  )
    return c.json({ error: 'Too many authorization requests' }, 429);
  if (
    ['/register', '/authorize', '/token'].includes(path) &&
    !(await account(c.env).rateLimit(
      `oauth:${id}:${c.req.header('cf-connecting-ip') ?? 'local'}`,
      60,
    ))
  )
    return c.json({ error: 'Too many authorization requests' }, 429);
  const user = await account(c.env).session(readSessionCookie(c.req.raw));
  if (
    (path === '/register' || path === '/authorize') &&
    user?.workspace_id !== id &&
    !(await account(c.env).rateLimit(
      'workspace-oauth:' + id + ':' + path,
      path === '/register' ? 50 : 100,
    ))
  ) {
    return c.json(
      { error: 'Workspace pairing capacity reached. Try again later.' },
      429,
    );
  }
  if (!publicRequest && (!user || user.workspace_id !== id)) {
    if (
      !user &&
      c.req.method === 'GET' &&
      !path.startsWith('/api') &&
      !path.startsWith('/publishing') &&
      path !== '/site-address' &&
      !path.startsWith('/site-domains')
    )
      return c.redirect(
        `/login?next=${encodeURIComponent(base + path + url.search)}`,
        303,
      );
    return c.json(
      { error: user ? 'Account access denied' : 'Not signed in' },
      user ? 403 : 401,
    );
  }
  if (
    path === '/' &&
    c.req.method === 'GET' &&
    user?.workspace_id === id &&
    c.req.header('Sec-Fetch-Dest') === 'document' &&
    !url.search &&
    (await outstandingImport(c.env, user))
  ) {
    const state = await readHealth(c.env, id, '', 0).catch(() => null);
    if (
      state &&
      state.owned === 0 &&
      state.archived === 0 &&
      !state.unobservedAccounts &&
      !state.failedAccounts &&
      !state.staleAccounts
    )
      return c.redirect('/account/health', 303);
  }
  if (path === '/registry-expiries') {
    if (
      c.req.method !== 'POST' ||
      !sameOrigin(c.req.raw) ||
      !user ||
      user.workspace_id !== id
    )
      return c.json({ error: 'Owner session required.' }, 403);
    return expiryReview(c.env, user, await c.req.json().catch(() => null));
  }
  // The old pre-allocation URL must still reach the editor after setup.
  if (path === '/import' && c.req.method === 'GET' && user?.workspace_id === id)
    return c.redirect(importCsvPath, 303);
  if (path.startsWith('/connectors/parkio/') && c.req.method !== 'GET') {
    if (!user) return c.json({ error: 'Not signed in' }, 401);
    if (
      path.endsWith('/disconnect') &&
      !(await new Passkeys(c.env).fresh(user))
    )
      return c.json(
        {
          error: 'Confirm your identity before disconnecting.',
          reauth:
            '/account/reauth?next=' +
            encodeURIComponent(base + '/#' + PARKIO_SETTINGS_PATH),
        },
        428,
      );
    if (
      path.endsWith('/refresh') &&
      !(await account(c.env).rateLimit(`provider:${id}`, 20))
    )
      return c.json({ error: 'Provider refresh limit reached' }, 429);
  }
  let apiMethod = '';
  if (path.startsWith('/api/')) {
    try {
      apiMethod = decodeURIComponent(path.slice(5));
    } catch {
      return c.json({ error: 'Invalid API path' }, 400);
    }
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(apiMethod))
      return c.json({ error: 'Invalid API path' }, 400);
  }
  const transaction =
    !publicRequest && user && user.workspace_id === id
      ? await admitTransaction(c.env, c.req.raw, user, path, apiMethod)
      : null;
  if (transaction instanceof Response) return transaction;
  if (path === '/site-domains' || path.startsWith('/site-domains/')) {
    if (!user || user.workspace_id !== id)
      return c.json({ error: 'Not signed in' }, 401);
    if (c.req.method !== 'GET') {
      if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
      if (!(await new Passkeys(c.env).fresh(user)))
        return c.json(
          {
            error: 'Confirm your identity before changing domain setup.',
            reauth: '/account/reauth',
          },
          428,
        );
      if (!(await account(c.env).rateLimit(`portfolio-host:${id}`, 10)))
        return c.json(
          { error: 'Domain setup request limit reached. Try later.' },
          429,
        );
    }
    return portfolioDomainRequest(c.env, id, path, c.req.raw);
  }
  if (path === '/site-address') {
    if (!user || user.workspace_id !== id)
      return c.json({ error: 'Not signed in' }, 401);
    if (c.req.method === 'GET') return c.json(await addressState(c.env, id));
    if (c.req.method !== 'PUT')
      return c.json({ error: 'Method not allowed' }, 405);
    if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
    if (!(await account(c.env).rateLimit(`site-address:${id}`, 20)))
      return c.json({ error: 'Try again later.' }, 429);
    try {
      return c.json(await claimAddress(c.env, id, await c.req.json()));
    } catch (error) {
      return c.json(
        {
          error:
            error instanceof z.ZodError
              ? 'Choose a lowercase address using letters, numbers and hyphens. Some names are reserved.'
              : error instanceof Error
                ? error.message
                : 'Could not save the address.',
        },
        409,
      );
    }
  }
  if (
    path === '/sales/recipient' &&
    c.req.method === 'GET' &&
    user?.workspace_id === id
  )
    return c.json(await recipientStatus(c.env, id, user.email));
  const salesCopy = path.match(
    /^\/sales\/listings\/([a-f0-9-]{36})\/copy-draft$/,
  );
  if (salesCopy) {
    if (!user || user.workspace_id !== id)
      return c.json({ error: 'Not signed in' }, 401);
    if (c.req.method !== 'POST')
      return c.json({ error: 'Method not allowed' }, 405);
    if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
    return salesCopyRequest(
      c.env,
      id,
      configured.binding,
      user.id,
      salesCopy[1],
    );
  }
  if (
    path.startsWith('/sales/lander/') ||
    path === '/sales/hosts' ||
    path.startsWith('/sales/hosts/') ||
    path === '/sales/domain-control' ||
    path.startsWith('/sales/domain-control/')
  ) {
    if (!user || user.workspace_id !== id)
      return c.json({ error: 'Not signed in' }, 401);
    if (c.req.method !== 'GET') {
      if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
      if (!transaction && !(await new Passkeys(c.env).fresh(user))) {
        if (path === '/sales/lander/dns-setup')
          return c.redirect(
            '/account/reauth?next=' + encodeURIComponent(base + path),
            303,
          );
        return c.json(
          {
            error: 'Confirm your identity before changing domain setup.',
            reauth: '/account/reauth',
          },
          428,
        );
      }
      if (!(await account(c.env).rateLimit(`sales-host:${id}`, 10)))
        return c.json(
          { error: 'Domain setup request limit reached. Try later.' },
          429,
        );
    }
    if (path.startsWith('/sales/lander/')) {
      try {
        return await landerRequest(c.env, id, user.email, path, c.req.raw);
      } catch {
        return c.json(
          {
            error:
              'The lander connection request could not be admitted. Check qualification and request fields.',
          },
          409,
        );
      }
    }
    return path.startsWith('/sales/domain-control')
      ? domainControlRequest(c.env, id, user.id, c.req.raw)
      : salesHostRequest(c.env, id, user.id, path, c.req.raw);
  }
  const saleDnsWrite =
    c.req.method === 'POST' &&
    /^\/sales\/listings\/[a-f0-9-]{36}\/for-sale-dns$/.test(path);
  if (saleDnsWrite) {
    if (!user || user.workspace_id !== id || !sameOrigin(c.req.raw))
      return c.json({ error: 'Domain setup admission required.' }, 403);
    if (!transaction && !(await new Passkeys(c.env).fresh(user)))
      return c.json(
        {
          error: 'Confirm your identity before changing domain setup.',
          reauth: '/account/reauth',
        },
        428,
      );
    if (!(await account(c.env).rateLimit(`sales-host:${id}`, 10)))
      return c.json(
        { error: 'Domain setup request limit reached. Try later.' },
        429,
      );
  }
  const sensitive = new Set([
    'setDomainSpellings',
    'writeMarketListings',
    'pushMarketPrices',
    'deleteMarketListings',
    'startMarketBulk',
    'advanceMarketBulk',
    'relistMarketListings',
    'setMarketSaleAuthCode',
    'sendMarketSaleMessage',
    'setMarketListingDefaults',
    'setMarketVerification',
    'requestMarketVerification',
    'getMarketCredentials',
    'saveMarketCredentials',
    'linkMarketAccount',
    'removeMarketAccount',
    'getRegistrarCredentials',
    'saveRegistrarCredentials',
    'createRegistrarAccount',
    'removeRegistrarAccount',
    'getProxySettings',
    'saveProxySettings',
    'removeProxySettings',
    'testProxySettings',
    'exportData',
    'importData',
    'applyDomainOp',
    'startBulk',
    'stepBulk',
    'getBulkJob',
    'deleteDomains',
    'resolveApproval',
  ]);
  if (apiMethod === 'renewalEvidence') {
    if (!user || user.workspace_id !== id || !sameOrigin(c.req.raw))
      return c.json({ error: 'Owner session required.' }, 403);
    const action = (
      await c.req.raw
        .clone()
        .json<{ args?: { action?: string }[] }>()
        .catch(() => null)
    )?.args?.[0]?.action;
    if (
      (action === 'compare' || action === 'tianhu') &&
      !(await account(c.env).rateLimit('price-comparison:' + id, 20))
    )
      return c.json({ error: 'Comparison limit reached.' }, 429);
  }
  const connecting = [
    'connectRegistrarAccount',
    'connectMarketAccount',
  ].includes(apiMethod);
  // A capitalized import can also update an existing marketplace listing.
  // Plain imports retain the ordinary onboarding flow.
  if (apiMethod === 'importDomains' && c.req.method === 'POST') {
    const body = await c.req.raw
      .clone()
      .json<{ args?: unknown }>()
      .catch(() => null);
    const rows = Array.isArray(body?.args) ? body.args[0] : null;
    if (Array.isArray(rows) && rows.some((row) => row?.spelling))
      sensitive.add(apiMethod);
  }
  let publicProxyOptions = false;
  if (apiMethod === 'getProxySettings' && c.req.method === 'POST') {
    const body = (await c.req.raw
      .clone()
      .json()
      .catch(() => null)) as {
      args?: unknown;
    } | null;
    // The tenant normalizes non-array args to []. Require the exact public
    // signature here so malformed JSON cannot request the private default.
    publicProxyOptions =
      Array.isArray(body?.args) &&
      body.args.length === 1 &&
      body.args[0] === true;
  }
  if (!publicRequest && user && (sensitive.has(apiMethod) || connecting)) {
    if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
    if (
      !connecting &&
      (!transaction ||
        ['stepBulk', 'advanceMarketBulk', 'getBulkJob'].includes(apiMethod)) &&
      !publicProxyOptions &&
      !(await new Passkeys(c.env).fresh(user))
    )
      return c.json(
        {
          error: 'Confirm your identity before continuing.',
          reauth: '/account/reauth?next=' + encodeURIComponent(base + '/'),
        },
        428,
      );
  }
  if (
    [
      'listPortfolio',
      'syncMarketAccount',
      'refreshMarketListings',
      'getMarketListingDefaults',
      'getPortfolio',
      'syncRegistrar',
      'stepRenewalPricing',
      'lookupRegistrations',
      'readRegistrarSettings',
    ].includes(apiMethod)
  ) {
    const resetAt = (Math.floor(Date.now() / 600_000) + 1) * 600_000;
    // Background work shares the existing cap but cannot consume its last
    // five slots. Owner-initiated refreshes retain the full 20-slot budget.
    const allowed =
      apiMethod === 'stepRenewalPricing'
        ? await reservePricingStep(c.env, id)
        : await account(c.env).rateLimit(`provider:${id}`, 20);
    if (!allowed)
      return c.json(
        {
          error:
            'Provider refresh limit reached. Use cached inventory and try later.',
        },
        429,
        {
          'Retry-After': String(
            Math.max(1, Math.ceil((resetAt - Date.now()) / 1_000)),
          ),
        },
      );
  }
  if (apiMethod === 'updateSettings' && c.req.method === 'POST') {
    const body = (await c.req.raw.clone().json()) as {
      args?: { autoSyncIntervalMinutes?: number; mcpEnabled?: boolean }[];
    };
    if (
      body.args?.[0]?.mcpEnabled !== undefined &&
      user &&
      !(await new Passkeys(c.env).fresh(user))
    )
      return c.json(
        {
          error: 'Confirm your identity before continuing.',
          reauth: '/account/reauth?next=' + encodeURIComponent(base + '/'),
        },
        428,
      );
    const interval = body.args?.[0]?.autoSyncIntervalMinutes;
    if (typeof interval === 'number' && interval > 0 && interval < 60)
      return c.json(
        {
          error:
            'Free accounts support automatic sync once an hour or less often. Use 0 to disable it.',
        },
        400,
      );
  }
  if (path === '/mcp' && c.req.method === 'POST') {
    if (
      !(await account(c.env).rateLimit(
        `mcp:${id}:${c.req.header('cf-connecting-ip') ?? 'local'}`,
        600,
      ))
    )
      return c.json(
        { error: 'Account agent request limit reached. Try again later.' },
        429,
      );
    let rpc: unknown;
    try {
      rpc = await c.req.raw.clone().json();
    } catch {
      return c.json({ error: 'Invalid MCP request' }, 400);
    }
    const denied = mcpPolicyDenial(rpc, id, c.env.MCP_POLICIES);
    if (denied)
      return c.json(
        {
          jsonrpc: '2.0',
          id: rpc && typeof rpc === 'object' && 'id' in rpc ? rpc.id : null,
          error: { code: -32003, message: denied },
        },
        403,
      );
  }
  if (
    !publicRequest &&
    (path.startsWith('/api/') || path.startsWith('/sales/')) &&
    !(await account(c.env).rateLimit(`api:${id}`, 3000))
  )
    return c.json(
      { error: 'Account request limit reached. Try again later.' },
      429,
    );
  // Even a signed-in visitor to a different workspace's public MCP surface
  // must not receive that workspace's owner authority.
  const owner = user?.workspace_id === id ? user.id : null;
  if (publicRequest && path.startsWith('/d/')) {
    let domain: string;
    try {
      domain = canonicalDomain(path.split('/')[2]);
    } catch {
      return c.text('Domain page unavailable', 404);
    }
    const lost = await c.env.CONTROL_DB.prepare(
      "SELECT 1 FROM sales_domain_controls WHERE workspace_id=? AND domain=? AND status IN ('lost','recovering')",
    )
      .bind(id, domain)
      .first();
    if (lost) return c.text('Domain page unavailable', 404);
  }
  if (publicRequest && path.startsWith('/shop/')) {
    // Until the tenant acknowledges a known loss, its shop projection may still
    // contain the old publication. Resume unaffected listings after that ack.
    const pendingLoss = await c.env.CONTROL_DB.prepare(
      "SELECT 1 FROM sales_domain_controls WHERE workspace_id=? AND status IN ('lost','recovering') AND tenant_ack_epoch<last_loss_epoch LIMIT 1",
    )
      .bind(id)
      .first();
    if (pendingLoss) return c.text('Portfolio temporarily unavailable', 503);
  }
  if (path === '/auth/logout' && c.req.method === 'POST') {
    if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
    const token = readSessionCookie(c.req.raw);
    await account(c.env).logout(readSessionCookie(c.req.raw));
    if (user && token && c.env.PARKIO_LOGIN) {
      try {
        c.executionCtx.waitUntil(
          cancelParkioLogin(c.env, user, token).catch(() => {}),
        );
      } catch {
        /* Unit hosts have no execution context. */
      }
    }
    c.header('Set-Cookie', sessionCookie(c.req.url, ''));
    return c.json({ ok: true });
  }
  const deletionBindings =
    owner &&
    apiMethod === 'deleteDomains' &&
    c.req.method === 'POST' &&
    c.env.SALES_CUSTOM_HOSTS_ENABLED === 'true'
      ? await observeDeletionBindings(c.env.CONTROL_DB, id, c.req.raw)
      : null;
  if (apiMethod === 'revokeMcpClient' && c.req.method === 'POST' && user) {
    if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
    const body = (await c.req.raw.clone().json()) as { args?: unknown[] };
    if (
      typeof body.args?.[0] === 'string' &&
      body.args[0].startsWith('shared:')
    ) {
      await revokeSharedMcpClient(c.env, user, body.args[0]);
      return c.json({ result: null });
    }
  }
  if (
    path.startsWith('/sales/routes/transfer/') &&
    c.req.method === 'POST' &&
    owner &&
    user
  ) {
    if (!sameOrigin(c.req.raw)) return c.json({ error: 'Bad origin' }, 403);
    const directory = new PublicDomainDirectory(c.env.CONTROL_DB);
    try {
      if (path === '/sales/routes/transfer/reviews')
        return c.json(
          await directory.reviewTransfer(
            id,
            routeClaimSchema.parse(await c.req.json()),
          ),
        );
      if (path === '/sales/routes/transfer/commit') {
        const body = z
          .object({ reviewId: z.string().uuid() })
          .strict()
          .parse(await c.req.json());
        const route = await directory.commitTransfer(id, body.reviewId);
        return c.json({ generation: route?.generation, state: route?.state });
      }
      return c.json({ error: 'Unknown transfer action' }, 404);
    } catch (error) {
      if (error instanceof DirectoryConflict)
        return c.json({ error: error.message }, 409);
      throw error;
    }
  }
  // Invalidate before crossing into the separate tenant database. While
  // unresolved, no signed local authority or shared grant may be used.
  if (user && apiMethod === 'importData')
    await pausePortfolioMailForRestore(c.env, id);
  const rotation =
    owner && c.req.method === 'POST' && replacesMcpAuthority(apiMethod)
      ? crypto.randomUUID()
      : null;
  let generation: number | null | undefined;
  if (rotation) {
    generation = await c.env.CONTROL_DB.prepare(
      'UPDATE workspaces SET mcp_generation=mcp_generation+1,mcp_rotating=? WHERE id=? AND enabled=1 AND EXISTS(SELECT 1 FROM sessions WHERE user_id=? AND token_hash=? AND expires_at>?) RETURNING mcp_generation',
    )
      .bind(
        rotation,
        id,
        owner,
        await tokenHash(readSessionCookie(c.req.raw)!),
        Date.now(),
      )
      .first<number>('mcp_generation');
  } else if (mcpPath(path) || managesMcpAuthority(apiMethod)) {
    generation = await c.env.CONTROL_DB.prepare(
      'SELECT mcp_generation FROM workspaces WHERE id=? AND enabled=1 AND mcp_rotating IS NULL',
    )
      .bind(id)
      .first<number>('mcp_generation');
  }
  if (generation === null)
    return c.json({ error: 'Portfolio authorization unavailable' }, 403);
  const headers = new Headers(c.req.raw.headers);
  for (const key of [...headers.keys()])
    if (
      key.toLowerCase().startsWith('x-dombot-') ||
      key.toLowerCase() === 'cookie'
    )
      headers.delete(key);
  let protection: unknown;
  if (apiMethod === 'exportData') {
    if (!user || !owner || c.req.method !== 'POST')
      return c.json({ error: 'Owner session required.' }, 403);
    const data = await c.req.raw
      .clone()
      .json<{ args?: unknown[] }>()
      .catch(() => null);
    protection = data?.args?.[0];
    if (!validExportKey(protection))
      return c.json({ error: 'Backup protection is required.' }, 400);
    headers.delete('content-length');
  }
  if (deletionBindings)
    headers.set(
      DOMAIN_DELETION_RECEIPT_HEADER,
      DOMAIN_DELETION_RECEIPT_VERSION,
    );
  headers.delete('x-owner-transaction');
  if (transaction?.wrapped) {
    headers.delete('content-length');
    headers.set('x-dombot-owner-transaction', '1');
  }
  url.pathname = transaction?.wrapped ? '/api/owner-transaction' : path;
  const request = new Request(url, {
    method: c.req.method,
    headers,
    body: ['GET', 'HEAD'].includes(c.req.method)
      ? undefined
      : apiMethod === 'exportData'
        ? JSON.stringify({ args: [] })
        : (transaction?.wrapped ?? c.req.raw.body),
    ...(apiMethod !== 'exportData' && !transaction?.wrapped && c.req.raw.body
      ? { duplex: 'half' as const }
      : {}),
    redirect: 'manual',
  });
  request.headers.set(
    PROOF_HEADER,
    await signGatewayRequest(
      await workspaceKey(c.env, id),
      id,
      owner,
      request,
      salesPublicPath(path, c.req.method)
        ? {
            purpose: 'sales-public',
            ...(c.req.raw.method === 'POST' &&
            /\/inquiries$/.test(new URL(c.req.raw.url).pathname)
              ? { inquiryRequest: captureInquiryRequest(c.req.raw) }
              : {}),
            host: url.hostname,
            listing: null,
            epoch: 0,
          }
        : (path.startsWith('/sales/') ||
              path.startsWith('/publishing/change-sets')) &&
            owner &&
            user
          ? {
              purpose: 'sales-owner',
              ...(saleDnsWrite ? { dnsWriteApproved: true as const } : {}),
              recipientVerified:
                c.env.SALES_MAIL_ENABLED === 'true' &&
                (await recipientStatus(c.env, id, user.email)).verified,
            }
          : undefined,
      undefined,
      generation,
      mcpPath(path) ? workspaceMcpTools(id, c.env.MCP_POLICIES) : undefined,
    ),
  );

  const response = await workspaceService(c.env, configured.binding).fetch(
    request,
  );
  if (
    rotation &&
    response.status < 500 &&
    response.headers.get(MCP_GENERATION_RECEIPT) === String(generation)
  ) {
    await c.env.CONTROL_DB.prepare(
      'UPDATE workspaces SET mcp_generation=mcp_generation+1,mcp_rotating=NULL WHERE id=? AND mcp_rotating=?',
    )
      .bind(id, rotation)
      .run();
  }
  if (
    response.ok &&
    owner &&
    c.env.OPS_TELEGRAM_QUEUE &&
    [
      'syncAll',
      'syncRegistrar',
      'importDomains',
      'importData',
      'connectRegistrarAccount',
      'saveRegistrarCredentials',
      'getDomains',
    ].includes(apiMethod ?? '')
  )
    wakeOps(c.env, c.executionCtx, id);
  const activity = activityAction(apiMethod, response.status);
  if (activity && owner && user && c.req.method === 'POST') {
    if (activity === 'registrar') {
      const result = (await response
        .clone()
        .json()
        .catch(() => null)) as { result?: { success?: boolean } } | null;
      if (result?.result?.success === true)
        await observeActivity(c, user.id, activity);
    } else await observeActivity(c, user.id, activity);
  }
  if (deletionBindings)
    await consumeDeletionReceipt(
      c.env.CONTROL_DB,
      id,
      deletionBindings,
      response,
    );
  if (
    response.ok &&
    user &&
    ['getAppInfo', 'getMcpInfo', 'listMcpClients', 'exportData'].includes(
      apiMethod,
    )
  ) {
    const json = (await response.json()) as { result: unknown };
    if (
      apiMethod === 'exportData' &&
      c.env.NOTIFICATION_POLICY_ENABLED === 'true'
    ) {
      const saved = await getNotificationPreferences(c.env, id);
      if (saved && typeof json.result === 'string') {
        const bundle = z
          .object({ namespaces: z.record(z.string(), z.unknown()) })
          .passthrough()
          .parse(JSON.parse(json.result));
        bundle.namespaces[NOTIFICATION_PREFERENCE_DRAFTS_NAMESPACE] = {
          [NOTIFICATION_PREFERENCE_DRAFT_KEY]:
            notificationPreferencesSchema.parse(JSON.parse(saved.preferences)),
        };
        json.result = JSON.stringify(bundle);
      }
    } else if (apiMethod === 'exportData') {
      // No optional policy data exists on this gateway.
    } else if (apiMethod === 'getAppInfo') {
      const engineVersion = response.headers.get('X-DomBot-Engine');
      const engineSource = response.headers.get('X-DomBot-Engine-Source');
      json.result = {
        ...(json.result as Record<string, unknown>),
        hosted: {
          engineVersion,
          engineSource,
          sourceCommit: c.env.SOURCE_COMMIT ?? null,
        },
      };
      if (engineVersion) c.header('X-DomBot-Engine', engineVersion);
      if (engineSource) c.header('X-DomBot-Engine-Source', engineSource);
    } else if (apiMethod === 'getMcpInfo')
      json.result = {
        ...(json.result as Record<string, unknown>),
        url: url.origin + '/mcp',
      };
    else
      json.result = [
        ...(json.result as unknown[]),
        ...(await sharedMcpClients(c.env, user)),
      ];
    if (apiMethod === 'exportData') {
      if (typeof json.result !== 'string')
        return c.json({ error: 'Backup unavailable.' }, 500);
      json.result = await sealForExport(json.result, protection);
      c.header('Cache-Control', 'no-store');
    }
    return c.json(json);
  }
  if (
    response.ok &&
    user &&
    [
      'syncAll',
      'syncRegistrar',
      'importData',
      'importDomains',
      'renewDomain',
      'stepDomainOpJob',
    ].includes(apiMethod ?? '') &&
    c.env.NOTIFICATION_POLICY_ENABLED === 'true'
  ) {
    try {
      c.executionCtx.waitUntil(
        wakeNotificationWorkspace(c.env, id).catch(() => {
          console.warn('notification-wake-unavailable');
        }),
      );
    } catch {
      /* No execution context in route fixtures. */
    }
  }
  if (
    owner &&
    response.ok &&
    /^\/sales\/listings\/[a-f0-9-]{36}\/for-sale-dns$/.test(path)
  )
    await trackDnsResponse(c.env, id, response.clone()).catch(() =>
      console.warn('Readiness DNS measurement unavailable'),
    );
  const withdrawn =
    owner &&
    response.ok &&
    c.req.method === 'POST' &&
    /^\/sales\/listings\/([a-f0-9-]{36})\/unpublish$/.exec(path);
  if (withdrawn)
    await invalidateReadinessListing(c.env, id, withdrawn[1]).catch(() =>
      console.warn('Readiness invalidation unavailable'),
    );
  const resultHeaders = new Headers(response.headers);
  if (
    c.req.method === 'POST' &&
    ((response.ok &&
      (salesPublicPath(path, c.req.method) ||
        /^\/sales\/inbox\/[^/]+\/(?:messages|fresh-link)$/.test(path))) ||
      (response.status === 303 && salesPublicPath(path, c.req.method)))
  ) {
    // Scheduled recovery owns reliability; this only shortens time to first attempt.
    try {
      c.executionCtx.waitUntil(drainSalesWorkspace(c.env, id).catch(() => {}));
      if (
        /^\/(?:i\/[A-Za-z0-9_-]{43}\/confirm|t\/[A-Za-z0-9_-]{43}\/messages)$/.test(
          path,
        )
      ) {
        c.executionCtx.waitUntil(
          wakeMobileBuyers(c.env, id).catch(() =>
            console.warn('Mobile inquiry wake deferred'),
          ),
        );
      }
    } catch {
      /* Node route tests have no execution context. */
    }
  }
  resultHeaders.delete('set-cookie');
  resultHeaders.delete(MCP_GENERATION_RECEIPT);
  resultHeaders.delete(DOMAIN_DELETION_RECEIPT_HEADER);
  if (owner && path === '/auth/status' && c.req.method === 'GET' && response.ok)
    resultHeaders.set(
      'X-Domains-Readiness',
      agentCatalogEnabled(c.env) ? 'enabled' : 'disabled',
    );
  const location = resultHeaders.get('location');
  if (
    location?.startsWith('/') &&
    !location.startsWith('//') &&
    location !== base &&
    !location.startsWith(base + '/')
  )
    resultHeaders.set('location', base + location);
  // Tenant HTML supplies its own CSP, including the existing app asset policy.
  c.header(
    'Content-Security-Policy',
    resultHeaders.get('content-security-policy') ?? "default-src 'none'",
  );
  const proxied = new Response(response.body, {
    status: response.status,
    headers: resultHeaders,
  });
  if (
    !publicRequest &&
    owner &&
    c.req.method === 'GET' &&
    response.ok &&
    resultHeaders.get('content-type')?.includes('text/html')
  ) {
    resultHeaders.delete('content-length');
    return new HTMLRewriter()
      .on('head', {
        element(head) {
          head.prepend(
            '<script type="module" src="/auth/browser.js"></script>',
            { html: true },
          );
        },
      })
      .transform(
        new Response(proxied.body, {
          status: proxied.status,
          headers: resultHeaders,
        }),
      );
  }
  return proxied;
});
app.get('*', (c) =>
  c.html(
    page(
      'Not found',
      '<section class="account"><h1>Page not found.</h1><p><a href="/help">Find a domain or contact a seller</a></p><p><a href="/app">Open my portfolio</a></p></section>',
      undefined,
      { href: '/', label: 'Product home' },
    ),
    404,
  ),
);

export default {
  fetch: app.fetch,
  email: receiveAccountEmail,
  queue: consumeOps,
  async scheduled(event: ScheduledController, env: HostedEnv) {
    let maintenanceFailed = false;
    for (const [name, task] of Object.entries({
      monitorDynadotSync,
      drainSales,
      drainMobilePush,
      drainNotifications,
      drainSetupReminders,
      drainSecurityNotifications,
      refreshDomainControls,
      refreshSalesHostnames,
      refreshPortfolioDomains,
      drainLanderConnections,
      continueRenewalPricing,
      refreshAgentCatalog,
      refreshReadinessMonitors,
    })) {
      try {
        await task(env);
      } catch {
        console.error('Scheduled maintenance failed', { task: name });
        maintenanceFailed = true;
      }
    }
    if (event.cron === '17 * * * *')
      await checkPortfolioSignals(env, Date.now()).catch(() =>
        console.warn('Weekly adoption comparison unavailable'),
      );
    await repairOps(env, maintenanceFailed);
    if (event.cron === '*/2 * * * *') {
      // The public statistic retries from its checkpoint independently of inquiry delivery.
      await refreshManagedDomainCount(env).catch(() =>
        console.warn('Managed domain count refresh incomplete'),
      );
    }
    if (event.cron !== '17 * * * *') {
      if (maintenanceFailed)
        throw Error('Inquiry maintenance needs attention.');
      return;
    }
    await env.CONTROL_DB.prepare('DELETE FROM portfolio_activity WHERE day < ?')
      .bind(Math.floor(Date.now() / 86400000) - 60)
      .run()
      .catch(() => console.warn('Activity expiry unavailable'));
    await env.CONTROL_DB.batch([
      env.CONTROL_DB.prepare(
        'DELETE FROM email_signins WHERE expires_at<?1',
      ).bind(Date.now()),
      env.CONTROL_DB.prepare(
        'DELETE FROM webauthn_challenges WHERE expires_at<?1',
      ).bind(Date.now()),
      env.CONTROL_DB.prepare(
        'DELETE FROM signup_proofs WHERE expires_at<?1',
      ).bind(Date.now()),
      ...(await emailBudgetExpiryStatements(env.CONTROL_DB)),
      env.CONTROL_DB.prepare(
        'DELETE FROM signup_requests WHERE created_at<?1',
      ).bind(Date.now() - 30 * 86400_000),
      env.CONTROL_DB.prepare('DELETE FROM sessions WHERE expires_at<?1').bind(
        Date.now(),
      ),
      env.CONTROL_DB.prepare(
        'DELETE FROM rate_limits WHERE expires_at<?1',
      ).bind(Date.now()),
      env.CONTROL_DB.prepare(
        'DELETE FROM password_resets WHERE expires_at<?1',
      ).bind(Date.now()),
    ]);
    await Promise.all([pruneAgentEvents(env), pruneReferralActivity(env)]);
    if (env.NOTIFICATION_POLICY_ENABLED === 'true')
      await env.CONTROL_DB.batch([
        env.CONTROL_DB.prepare(
          'DELETE FROM notification_unsubscribe WHERE expires_at<?',
        ).bind(Date.now()),
        env.CONTROL_DB.prepare(
          `DELETE FROM notification_attempts WHERE updated_at<?
           AND state IN ('acknowledged','failed','suppressed')
           AND (ack_state IN ('acknowledged','rejected') OR (ack_state IS NULL AND state IN ('acknowledged','suppressed')))`,
        ).bind(Date.now() - 30 * 86400_000),
      ]);
    if (env.NOTIFICATION_SECURITY_ENABLED === 'true')
      await env.CONTROL_DB.prepare(
        "DELETE FROM notification_security_outbox WHERE created_at<? AND state IN ('accepted','failed','suppressed')",
      )
        .bind(Date.now() - 30 * 86400_000)
        .run();
    if (maintenanceFailed) throw Error('Inquiry maintenance needs attention.');
  },
} satisfies ExportedHandler<HostedEnv>;
