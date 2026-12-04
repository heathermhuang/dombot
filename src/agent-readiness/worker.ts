import { salesHeaders } from '../shared/render-sales-lander';
import { brandFontPath, brandFontResponse } from '../shared/brand-font';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { scannerPage, scannerScript, scannerScriptPath } from './page';
import { hostedListing, salePage } from './sale-page';
import { listingUrl, readSaleSignal, saleSignalDomain } from './sale-signal';
import {
  listingAddress,
  listingTarget,
  scanDomain,
  scanReadiness,
  type ListingTarget,
} from './scan';

type Result = Awaited<ReturnType<typeof scanReadiness>> & ListingTarget;
type ScanEnv = {
  SCAN_LIMIT: { limit(input: { key: string }): Promise<{ success: boolean }> };
};
const maxDomains = 5;
const maxBrowserInput = 1450;
const headers = {
  ...salesHeaders,
  'Cache-Control': 'no-store, no-transform',
  'Referrer-Policy': 'same-origin',
};

function page(domains = '', results: Result[] = [], error = '', status = 200) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Content-Type', 'text/html; charset=utf-8');
  if (!domains && !results.length && !error)
    responseHeaders.delete('X-Robots-Tag');
  return new Response(
    scannerPage(
      domains,
      results,
      error,
      maxDomains,
      maxBrowserInput,
      status === 400,
    ),
    {
      status,
      headers: responseHeaders,
    },
  );
}

function saleResponse(screen: Parameters<typeof salePage>[0], status = 200) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Content-Type', 'text/html; charset=utf-8');
  if (
    screen.mode === 'buyer' &&
    !screen.domain &&
    !screen.error &&
    status === 200
  )
    responseHeaders.delete('X-Robots-Tag');
  return new Response(salePage(screen), { status, headers: responseHeaders });
}

async function saleRequest(request: Request, url: URL, env: ScanEnv) {
  const api = url.pathname === '/api/for-sale';
  const mode = url.pathname === '/verify' ? 'seller' : 'buyer';
  const screen: Parameters<typeof salePage>[0] = { mode, domain: '' };
  const error = (message: string, status: number) =>
    api
      ? Response.json({ error: message }, { status, headers })
      : saleResponse({ ...screen, error: message }, status);

  if (
    request.method !== 'GET' &&
    !(mode === 'seller' && request.method === 'POST')
  )
    return error('Method not allowed', 405);

  if (request.method === 'GET') {
    const value = url.searchParams.get('domain');
    if (mode === 'seller') {
      if (value) {
        try {
          screen.domain = saleSignalDomain(value);
          screen.destination = listingAddress({
            domain: screen.domain,
            source: 'hosted',
          });
        } catch {
          return error('Enter a public domain name.', 400);
        }
      }
      return saleResponse(screen);
    }
    if (!api && value === null) return saleResponse(screen);
    screen.domain = value?.slice(0, 253) ?? '';
    if (!value || value.length > 253)
      return error('Enter a public domain name.', 400);
  } else {
    if (request.headers.get('origin') !== url.origin)
      return error('Open the scanner and submit the form again.', 403);
    try {
      const values = new URLSearchParams(
        await readBoundedUtf8(request.body, 4096),
      );
      const domain = values.get('domain') ?? '';
      const destination = values.get('listing') ?? '';
      screen.domain = domain.slice(0, 253);
      screen.destination = destination.slice(0, 2048);
      const expected = listingUrl(destination);
      if (domain.length > 253 || destination.length > 2048 || !expected)
        return error(
          'Enter a domain name and a public listing link beginning with https:// or http://.',
          400,
        );
      screen.destination = expected;
    } catch {
      return error('Enter a domain name and a public listing link.', 400);
    }
  }

  try {
    screen.domain = saleSignalDomain(screen.domain);
  } catch {
    return error('Enter a public domain name, such as 015.io.', 400);
  }
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  if (!(await env.SCAN_LIMIT.limit({ key: ip })).success)
    return error('Scan limit reached. Try again in a minute.', 429);

  const [result, hosted] = await Promise.all([
    readSaleSignal(screen.domain),
    mode === 'buyer' && !api ? hostedListing(screen.domain) : null,
  ]);
  if (api)
    return Response.json(result, {
      status: result.status === 'unavailable' ? 503 : 200,
      headers,
    });
  return saleResponse({ ...screen, result, hosted });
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
    if (
      url.pathname === '/api/for-sale' ||
      url.pathname === '/verify' ||
      (url.pathname === '/' && request.method === 'GET')
    )
      return saleRequest(request, url, env);
    if (url.pathname === '/listing-check' && request.method === 'GET')
      return page();
    if (url.pathname !== '/' && url.pathname !== '/api/scan')
      return new Response('Not found', { status: 404, headers });
    const json = url.pathname === '/api/scan';
    if (request.method !== 'POST')
      return new Response('Method not allowed', { status: 405, headers });
    const error = (message: string, status: number, values = '') =>
      json
        ? Response.json({ error: message }, { status, headers })
        : page(values, [], message, status);
    if (!json && request.headers.get('origin') !== url.origin)
      return error('Open the scanner and submit the form again.', 403);
    const ip = request.headers.get('cf-connecting-ip') ?? 'local';
    const limited = !(await env.SCAN_LIMIT.limit({ key: ip })).success;
    const rateError = (values = '') =>
      error('Scan limit reached. Try again in a minute.', 429, values);
    if (json && limited) return rateError();
    let values = '';
    let targets: ListingTarget[];
    try {
      const raw = await readBoundedUtf8(request.body, 4096);
      if (limited)
        return rateError(
          new URLSearchParams(raw).get('domains')?.slice(0, maxBrowserInput),
        );
      const list: unknown = json
        ? JSON.parse(raw)?.domains
        : new URLSearchParams(raw).get('domains');
      if (json) {
        if (
          !Array.isArray(list) ||
          list.length > maxDomains ||
          list.some((item) => typeof item !== 'string')
        )
          return error('Provide an array of up to five domain names.', 400);
        values = list.join('\n');
      } else {
        if (typeof list !== 'string')
          return error('Enter at least one domain.', 400);
        values = list;
      }
      if (values.length > (json ? 1300 : maxBrowserInput))
        return error('The domain list is too long.', 400);
      const tokens = values.split(/[\s,]+/).filter(Boolean);
      const unique = new Map<string, ListingTarget>();
      for (const token of tokens) {
        const target: ListingTarget = json
          ? { domain: scanDomain(token), source: 'website' }
          : listingTarget(token);
        unique.set(target.source + ':' + target.domain, target);
      }
      targets = [...unique.values()];
      if (!targets.length || targets.length > maxDomains)
        return error(
          json
            ? 'Enter between one and five domains.'
            : 'Enter between one and five website or listing addresses.',
          400,
          values,
        );
    } catch {
      if (limited) return rateError();
      return error(
        json
          ? 'Enter valid public domain names.'
          : 'Enter a domain name like yourdomain.com or a full Domains.Domains listing link.',
        400,
        values.slice(0, maxBrowserInput),
      );
    }
    const results = await Promise.all(
      targets.map(({ domain, source }) => scanReadiness(domain, fetch, source)),
    );
    return json
      ? Response.json(
          { results, fixUrl: 'https://domains.domains/' },
          { headers },
        )
      : page(
          values,
          results.map((result, index) => ({
            ...result,
            source: targets[index].source,
          })),
        );
  },
};
