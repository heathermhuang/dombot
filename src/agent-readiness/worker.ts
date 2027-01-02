import { meteredScan } from './scan-budget';
import { salesHeaders } from '../shared/render-sales-lander';
import { brandFontPath, brandFontResponse } from '../shared/brand-font';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { scannerScript, scannerScriptPath } from './page';
import { readDomainReport, salePage } from './sale-page';
import { readinessPage } from './readiness-page';
import { readSaleVisibility, saleVisibility } from './sale-visibility';
import { verifyMarketplaceListings } from './marketplace-listings';
import {
  marketplaceBrowser,
  type MarketplaceBrowserBinding,
  type MarketplaceBudgetDatabase,
} from './marketplace-browser';
import {
  downloadSitemap,
  readSitemapForm,
  sitemapOrigin,
  sitemapPages,
  sitemapPath,
  sitemapVerifyApiPath,
  verifySitemap,
} from './sitemap';
import { checkWebsiteReadiness } from './website-readiness';
import { listingUrl, readSaleSignal, saleSignalDomain } from './sale-signal';
import { listingTarget, scanDomain, scanReadiness } from './scan';

type ScanEnv = {
  MARKET_BROWSER?: MarketplaceBrowserBinding;
  MARKET_BROWSER_DB?: MarketplaceBudgetDatabase;
  SCAN_LIMIT: { limit(input: { key: string }): Promise<{ success: boolean }> };
};
const headers = {
  ...salesHeaders,
  'Cache-Control': 'no-store, no-transform',
  'Referrer-Policy': 'same-origin',
};
const rateMessage = 'Scan limit reached. Try again in a minute.';

const unavailable = (status: 429 | 503) =>
  status === 429 ? rateMessage : 'Scan service unavailable. Try again later.';
const apiDenied = (status: 429 | 503) =>
  json({ error: unavailable(status) }, status);

function html(screen: Parameters<typeof salePage>[0], status = 200) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Content-Type', 'text/html; charset=utf-8');
  if (!screen.domain && !screen.error && status === 200)
    responseHeaders.delete('X-Robots-Tag');
  return new Response(salePage(screen), { status, headers: responseHeaders });
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers });
}

async function admitted(request: Request, env: ScanEnv) {
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  return (await env.SCAN_LIMIT.limit({ key: ip })).success;
}

async function legacyApi(request: Request, env: ScanEnv) {
  if (request.method !== 'POST')
    return json({ error: 'Method not allowed' }, 405);
  if (!(await admitted(request, env))) return json({ error: rateMessage }, 429);
  let domains: string[];
  try {
    const list: unknown = JSON.parse(
      await readBoundedUtf8(request.body, 4096),
    )?.domains;
    if (
      !Array.isArray(list) ||
      list.length > 5 ||
      list.some((item) => typeof item !== 'string')
    )
      return json(
        { error: 'Provide an array of up to five domain names.' },
        400,
      );
    const values = list.join('\n');
    if (values.length > 1300)
      return json({ error: 'The domain list is too long.' }, 400);
    domains = [
      ...new Set(
        values
          .split(/[\s,]+/)
          .filter(Boolean)
          .map(scanDomain),
      ),
    ];
    if (!domains.length || domains.length > 5)
      return json({ error: 'Enter between one and five domains.' }, 400);
  } catch {
    return json({ error: 'Enter valid public domain names.' }, 400);
  }
  return meteredScan(
    env,
    domains,
    async (send) => {
      const results = await Promise.all(
        domains.map((domain) => scanReadiness(domain, send)),
      );
      return json({ results, fixUrl: 'https://domains.domains/' });
    },
    apiDenied,
  );
}

async function sitemapApi(request: Request, env: ScanEnv) {
  if (request.method !== 'POST')
    return json({ error: 'Method not allowed' }, 405);
  if (!(await admitted(request, env))) return json({ error: rateMessage }, 429);
  try {
    const { site, urls } = await readSitemapForm(request);
    sitemapPages(site, urls);
    return meteredScan(
      env,
      [new URL(sitemapOrigin(site)).hostname],
      async (send) => json(await verifySitemap(site, urls, send)),
      apiDenied,
    );
  } catch {
    return json(
      { error: 'Enter the HTTPS site and its public page URLs.' },
      400,
    );
  }
}

async function saleApi(request: Request, url: URL, env: ScanEnv) {
  if (request.method !== 'GET')
    return json({ error: 'Method not allowed' }, 405);
  let domain: string;
  try {
    const value = url.searchParams.get('domain');
    if (!value || value.length > 253) throw new Error('Invalid domain');
    domain = saleSignalDomain(value);
  } catch {
    return json(
      { error: 'Enter a public domain name, such as example.com.' },
      400,
    );
  }
  if (!(await admitted(request, env))) return json({ error: rateMessage }, 429);
  return meteredScan(
    env,
    [domain],
    async (send) => {
      const result = await readSaleSignal(domain, send);
      return json(result, result.status === 'unavailable' ? 503 : 200);
    },
    apiDenied,
  );
}

async function reportPage(request: Request, url: URL, env: ScanEnv) {
  let domain = url.searchParams.get('domain');
  let expected: string | undefined;
  const owner =
    url.pathname === '/verify' || url.searchParams.get('owner') === '1';
  if (request.method === 'POST') {
    if (request.headers.get('origin') !== url.origin)
      return html(
        { domain: '', error: 'Open the scanner and submit the form again.' },
        403,
      );
    try {
      const form = new URLSearchParams(
        await readBoundedUtf8(request.body, 4096),
      );
      domain = form.get('domain') ?? form.get('domains');
      const listing = form.get('listing');
      expected =
        listing && listing.length <= 2048
          ? (listingUrl(listing) ?? undefined)
          : undefined;
    } catch {
      return html(
        {
          domain: '',
          error: 'Enter a domain name or a Domains.Domains listing link.',
        },
        400,
      );
    }
  } else if (request.method !== 'GET') {
    return html({ domain: '', error: 'Method not allowed' }, 405);
  }

  if (domain === null) return html({ domain: '' });
  let name: string;
  try {
    if (domain.length > 300) throw new Error('Invalid domain');
    name = saleSignalDomain(listingTarget(domain.trim()).domain);
  } catch {
    return html(
      {
        domain: domain.slice(0, 300),
        error: 'Enter one domain name or Domains.Domains listing link.',
      },
      400,
    );
  }
  if (!(await admitted(request, env)))
    return html({ domain: name, error: rateMessage }, 429);
  return meteredScan(
    env,
    [name],
    async (send) =>
      html({
        domain: name,
        report: await readDomainReport(name, send),
        expected,
        owner,
      }),
    (status) => html({ domain: name, error: unavailable(status) }, status),
  );
}

async function publicReadiness(request: Request, url: URL, env: ScanEnv) {
  const raw = url.searchParams.get('domain');
  const response = (
    screen: Parameters<typeof readinessPage>[0],
    status = 200,
  ) => {
    const responseHeaders = new Headers(headers);
    responseHeaders.set('Content-Type', 'text/html; charset=utf-8');
    if (raw === null) responseHeaders.delete('X-Robots-Tag');
    return new Response(readinessPage(screen), {
      headers: responseHeaders,
      status,
    });
  };
  if (raw === null) return response({ domain: '' });
  let domain: string;
  try {
    if (raw.length > 2048) throw new Error('Invalid domain');
    const value = raw.trim();
    if (/^https?:\/\//i.test(value)) {
      const address = new URL(value);
      if (
        address.username ||
        address.password ||
        address.port ||
        address.search ||
        address.hash
      )
        throw new Error('Enter a public homepage URL.');
      domain = scanDomain(address.hostname);
    } else {
      domain = scanDomain(value);
    }
  } catch {
    return response(
      {
        domain: '',
        error:
          'Enter a domain or public website URL, such as https://domains.domains/.',
      },
      400,
    );
  }
  if (!(await admitted(request, env)))
    return response({ domain, error: rateMessage }, 429);
  return meteredScan(
    env,
    [domain],
    async (send, reserveBrowser) => {
      const [result, sale, marketplaces] = await Promise.all([
        checkWebsiteReadiness(domain, send),
        readSaleVisibility(domain, send),
        verifyMarketplaceListings(
          domain,
          send,
          marketplaceBrowser(
            env.MARKET_BROWSER,
            env.MARKET_BROWSER_DB,
            reserveBrowser,
          ),
        ),
      ]);
      const listings = result.spaceshipListing
        ? [...marketplaces, result.spaceshipListing]
        : marketplaces;
      return response({
        domain,
        result,
        sale: saleVisibility(
          sale,
          result.homepageRedirect,
          result.nameservers,
          listings,
        ),
      });
    },
    (status) => response({ domain, error: unavailable(status) }, status),
  );
}

export default {
  async fetch(request: Request, env: ScanEnv) {
    const url = new URL(request.url);
    if (url.pathname === brandFontPath && request.method === 'GET')
      return brandFontResponse();
    if (url.pathname === scannerScriptPath && request.method === 'GET')
      return new Response(scannerScript, {
        headers: {
          ...headers,
          'Content-Type': 'text/javascript; charset=utf-8',
        },
      });
    if (url.pathname === sitemapPath) return downloadSitemap(request, headers);
    if (url.pathname === sitemapVerifyApiPath) return sitemapApi(request, env);
    if (url.pathname === '/api/scan') return legacyApi(request, env);
    if (url.pathname === '/api/for-sale') return saleApi(request, url, env);
    if (request.method === 'GET') {
      if (
        url.pathname === '/verify' ||
        (url.pathname === '/' && url.searchParams.get('owner') === '1')
      ) {
        const domain = url.searchParams.get('domain');
        const destination = new URL(
          domain ? '/listing-check' : '/',
          url.origin,
        );
        if (domain) {
          destination.searchParams.set('domain', domain.slice(0, 300));
          destination.searchParams.set('owner', '1');
          destination.hash = 'owner';
        }
        return new Response(null, {
          status: 302,
          headers: { ...headers, Location: destination.href },
        });
      }
      if (url.pathname === '/') return publicReadiness(request, url, env);
    }
    if (
      url.pathname === '/' ||
      url.pathname === '/verify' ||
      url.pathname === '/listing-check'
    )
      return reportPage(request, url, env);
    return new Response('Not found', { status: 404, headers });
  },
};
