import { PROOF_HEADER, signGatewayRequest } from '../shared/gateway-proof';
import { dnsPriceDisagrees, type SaleDnsStatus } from '../shared/for-sale-dns';
import { workspaceFor, workspaceKey, workspaceService } from './workspaces';
import { readSaleSignal } from '../agent-readiness/sale-signal';
import { verifySitemap } from '../agent-readiness/sitemap';
import { readinessProbe } from '../agent-readiness/scan';
import { checkWebsiteReadiness } from '../agent-readiness/website-readiness';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { validateSalesDestination } from '../shared/sales-provider';
import { readAgentListing, type LiveAgentListing } from './agent-catalog';
import { publicDomainRequest } from './public-domain-routes';
import { sha256Hex } from '../shared/sha256';

export type Goal = 'sale' | 'website';
export type Outcome =
  | 'private'
  | 'terms'
  | 'route'
  | 'unknown'
  | 'dns'
  | 'dns-conflict'
  | 'dns-pending'
  | 'dns-unknown'
  | 'verified'
  | 'website-fix';
export const messages: Record<Outcome, string> = {
  private: 'The public catalog has no current listing for this portfolio.',
  terms: 'The published terms need confirmation.',
  route: 'The current listing needs a working buyer action.',
  unknown: 'The buyer route could not be verified.',
  dns: 'The buyer route works. Add the for-sale TXT link.',
  'dns-conflict':
    'The buyer route works. Review the existing DNS sale information.',
  'dns-pending':
    'The provider request is awaiting public DNS verification. Check again before making another change.',
  'dns-unknown': 'The buyer route works. Public DNS could not be verified.',
  verified: 'Verified',
  'website-fix': 'A website check needs attention.',
};
const technicalHandoffs: Outcome[] = [
  'verified',
  'dns',
  'dns-conflict',
  'dns-unknown',
  'dns-pending',
];
export const handoffVerified = (outcome: Outcome) =>
  technicalHandoffs.includes(outcome);
export type Observation = {
  goal: Goal;
  outcome: Outcome;
  revision: string | null;
  checkedAt: number;
  fingerprint: string;
  dnsState: string | null;
  routeType: string | null;
  websiteCheck: string | null;
  score?: { passed: number; total: number };
};
async function fingerprint(values: unknown[]) {
  return sha256Hex(JSON.stringify(values));
}
type RouteState = 'verified' | 'route' | 'unknown';
async function buyerRoute(
  env: HostedEnv,
  live: LiveAgentListing,
  send: typeof fetch,
): Promise<RouteState> {
  const { listing, probe } = live;
  if (!listing.route) return 'route';
  const url = listing.urls.listing;
  const req = (link: string, method = 'GET') =>
    publicDomainRequest(
      new Request(link, {
        method,
        headers: { 'User-Agent': 'Domains.Domains-readiness/1' },
      }),
      env,
    );
  const response = await req(url);
  if (
    !response?.ok ||
    response.headers.get('X-Domains-Sales-Revision') !== listing.revision
  ) {
    await response?.body?.cancel();
    return response?.status === 404 ? 'route' : 'unknown';
  }
  const body = await readBoundedUtf8(response.body, 768 * 1024);
  const path = new URL(url).pathname;
  if (listing.route.type !== 'provider-handoff') {
    return body.includes('action="' + path + '/inquiries"') &&
      body.includes('name="observedRevision" value="' + listing.revision + '"')
      ? 'verified'
      : 'route';
  }
  const approved = probe.sale?.destination;
  if (!approved || !body.includes('href="' + path + '/provider"'))
    return 'route';
  const expected = validateSalesDestination(
    approved.provider,
    approved.url,
    listing.domain,
  );
  const redirect = await req(url + '/provider', 'HEAD');
  const target = redirect?.headers.get('location');
  await redirect?.body?.cancel();
  if (redirect?.status !== 303 || target !== expected)
    return redirect?.status === 503 ? 'unknown' : 'route';
  const external = await readinessProbe(send, { sameOriginOnly: true })(
    expected,
    'text/html',
  );
  if (external.status === 404 || external.status === 410) return 'route';
  return external.page &&
    !external.challenge &&
    external.page.url.href === expected
    ? 'verified'
    : 'unknown';
}
async function ownerDns(
  env: HostedEnv,
  workspace: string,
  owner: string,
  listing: string,
) {
  const configured = await workspaceFor(env, workspace);
  if (!configured) throw Error('Portfolio unavailable');
  const request = new Request(
    new URL(
      '/sales/listings/' + listing + '/for-sale-dns',
      env.CANONICAL_ORIGIN,
    ),
    { signal: AbortSignal.timeout(15000) },
  );
  request.headers.set(
    PROOF_HEADER,
    await signGatewayRequest(
      await workspaceKey(env, workspace),
      workspace,
      owner,
      request,
      { purpose: 'sales-owner', recipientVerified: false },
    ),
  );
  const response = await workspaceService(env, configured.binding).fetch(
    request,
  );
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  return response.json<SaleDnsStatus>();
}
export async function observeSale(
  env: HostedEnv,
  workspace: string,
  domain: string,
  send: typeof fetch = fetch,
  owner?: string,
  budget?: (provider: string) => Promise<void>,
) {
  const live = await readAgentListing(env, domain, {
    owner: workspace,
    metrics: false,
  });
  const listing = live?.listing ?? null;
  if (budget && live?.probe.sale?.destination)
    await budget(live.probe.sale.destination.provider);
  const [route, setup] = await Promise.all([
    live
      ? buyerRoute(env, live, send).catch((): RouteState => 'unknown')
      : null,
    live && owner
      ? ownerDns(env, workspace, owner, live.route.listing_id).catch(() => null)
      : null,
  ]);
  const dns = live
    ? (setup?.evidence ?? (await readSaleSignal(domain, send)))
    : null;
  const links = dns?.contacts.map((x) => x.uri).sort() ?? [];
  const matches = !!listing && links.includes(listing.urls.listing);
  const otherPrice = dnsPriceDisagrees(
    dns?.prices ?? [],
    listing?.askingPrice ?? null,
  );
  const dnsState = !dns
    ? null
    : dns.status === 'unavailable'
      ? 'unknown'
      : setup?.state === 'pending'
        ? 'pending'
        : otherPrice ||
            links.some((link) => link !== listing?.urls.listing) ||
            dns.status === 'invalid' ||
            (dns.status === 'published' && !matches && !links.length)
          ? 'conflict'
          : matches
            ? 'verified'
            : 'missing';
  const outcome: Outcome = !listing
    ? 'private'
    : listing.priceStatus === 'needs-reconfirmation'
      ? 'terms'
      : route !== 'verified'
        ? (route ?? 'unknown')
        : dnsState === 'pending'
          ? 'dns-pending'
          : dnsState === 'unknown'
            ? 'dns-unknown'
            : dnsState === 'conflict'
              ? 'dns-conflict'
              : matches
                ? 'verified'
                : 'dns';
  const result: Observation = {
    goal: 'sale',
    outcome,
    checkedAt: Date.now(),
    revision: listing?.revision ?? null,
    dnsState,
    routeType: listing?.route?.type ?? null,
    websiteCheck: null,
    fingerprint: await fingerprint([
      listing?.revision,
      listing?.priceStatus,
      route,
      dnsState,
      links,
      dns?.prices,
    ]),
  };
  return {
    result,
    listing,
    provider: setup?.plan?.provider,
    listingId: live?.route.listing_id,
    destination:
      listing?.route?.type === 'provider-handoff'
        ? live?.probe.sale?.destination?.url
        : listing?.route?.browserUrl,
    dns,
    matches,
  };
}
export function suppressedSaleObservation(
  revision: string,
  termsExpired: boolean,
): Observation {
  const outcome = termsExpired ? 'terms' : 'unknown';
  return {
    goal: 'sale',
    outcome,
    revision,
    checkedAt: Date.now(),
    routeType: null,
    dnsState: null,
    websiteCheck: null,
    fingerprint: revision + ':' + outcome,
  };
}
export async function observeWebsite(
  domain: string,
  keepRestriction: boolean,
  send: typeof fetch = fetch,
  sitemapUrls?: string | null,
) {
  const website = await checkWebsiteReadiness(domain, send);
  const keys = ['domain', 'content', 'crawlers', 'discovery'] as const;
  const checks = website.checks.map((check, i) => ({ ...check, key: keys[i] }));
  if (sitemapUrls && checks[0].state === 'pass') {
    const coverage = await verifySitemap(
      'https://' + domain,
      sitemapUrls,
      send,
    );
    const check = checks[3];
    if (coverage.status === 'verified') {
      check.state = 'pass';
      check.detail = 'The live sitemap includes the selected public pages.';
    } else {
      check.state =
        coverage.status === 'unavailable' || coverage.status === 'index'
          ? 'unknown'
          : 'fix';
      check.detail = coverage.missing.length
        ? 'Missing from the live sitemap: ' + coverage.missing.join(', ')
        : 'The selected public pages could not be verified in the sitemap.';
      check.fix = {
        label: 'Review your sitemap',
        steps: 'Publish the selected public page URLs in your sitemap.',
        retest: 'Verify https://' + domain + '/sitemap.xml again.',
      };
    }
  }
  const first = checks.find(
    (c) =>
      c.state !== 'pass' &&
      !(keepRestriction && c.key === 'crawlers' && c.state === 'fix'),
  );
  const outcome: Outcome = !first
    ? 'verified'
    : first.state === 'unknown'
      ? 'unknown'
      : 'website-fix';
  const result: Observation = {
    goal: 'website',
    outcome,
    checkedAt: Date.now(),
    revision: null,
    dnsState: null,
    routeType: null,
    websiteCheck: first?.key ?? null,
    score: {
      passed: checks.filter((c) => c.state === 'pass').length,
      total: checks.length,
    },
    fingerprint: await fingerprint(checks.map((c) => [c.key, c.state])),
  };
  return { result, website, checks, first };
}
