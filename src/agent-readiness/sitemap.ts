import { XMLParser } from 'fast-xml-parser';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { salesEscape as escape } from '../shared/render-sales-lander';
import { readinessProbe, scanDomain, type ProbeFetch } from './scan';

export const sitemapPath = '/readiness/sitemap';
export const sitemapVerifyApiPath = '/api/readiness/sitemap';
export const sitemapNamespace = 'http://www.sitemaps.org/schemas/sitemap/0.9';
export const maxSitemapInput = 8000;

export function sitemapOrigin(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Enter your site’s HTTPS address.');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('Enter your site’s HTTPS address.');
  scanDomain(url.hostname);
  return url.origin;
}

export function sitemapPages(site: string, urls: string) {
  const origin = sitemapOrigin(site);
  const entries = urls
    .split(/\r?\n/u)
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (!entries.length || entries.length > 20)
    throw new Error('Enter one to twenty public page URLs, one per line.');
  const pages = new Set(
    entries.map((entry) => {
      let page: URL;
      try {
        page = new URL(entry);
      } catch {
        throw new Error('Enter full HTTPS URLs, one per line.');
      }
      if (
        page.origin !== origin ||
        page.username ||
        page.password ||
        page.hash ||
        page.href.length > 2048
      )
        throw new Error(
          'Use public HTTPS pages on ' + origin + ', without anchor fragments.',
        );
      return page.href;
    }),
  );
  return [...pages];
}

export function renderSitemap(pages: string[]) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="' + sitemapNamespace + '">',
    ...pages.map((page) => '  <url><loc>' + escape(page) + '</loc></url>'),
    '</urlset>',
    '',
  ].join('\n');
}

export function buildSitemap(site: string, urls: string) {
  return renderSitemap(sitemapPages(site, urls));
}

export async function readSitemapForm(request: Request) {
  const form = new URLSearchParams(
    await readBoundedUtf8(request.body, maxSitemapInput * 9 + 1024),
  );
  const site = form.get('site') ?? '';
  const urls = form.get('urls') ?? '';
  if (site.length > 260 || urls.length > maxSitemapInput)
    throw new Error('The sitemap input is too long.');
  return { site, urls };
}

export const sitemapStatuses = [
  'verified',
  'missing',
  'invalid',
  'incomplete',
  'unavailable',
  'index',
] as const;
export type SitemapVerification = {
  status: (typeof sitemapStatuses)[number];
  missing: string[];
};

export function readSitemapEntries(xml: string, allowMissingNamespace = false) {
  if (/<!DOCTYPE|<!ENTITY/iu.test(xml)) return null;
  try {
    const parsed = new XMLParser({
      ignoreAttributes: false,
      ignoreDeclaration: true,
      ignorePiTags: true,
      maxNestedTags: 20,
      parseTagValue: false,
      isArray: (_name, path) =>
        path === 'urlset.url' || path === 'sitemapindex.sitemap',
    }).parse(xml, true);
    if (Object.keys(parsed).length !== 1) return null;
    const kind = parsed.sitemapindex !== undefined ? 'index' : 'urls';
    const root = kind === 'index' ? parsed.sitemapindex : parsed.urlset;
    const namespace = root?.['@_xmlns'];
    if (
      !root ||
      (namespace !== sitemapNamespace &&
        !(allowMissingNamespace && namespace === undefined))
    )
      return null;
    const entries = kind === 'index' ? root.sitemap : root.url;
    const locations: string[] = Array.isArray(entries)
      ? entries.flatMap((entry: { loc?: unknown }) =>
          typeof entry?.loc === 'string' ? [entry.loc] : [],
        )
      : [];
    return { kind, locations };
  } catch {
    return null;
  }
}

export async function verifySitemap(
  site: string,
  urls: string,
  send: ProbeFetch = fetch,
): Promise<SitemapVerification> {
  const origin = sitemapOrigin(site);
  const expected = sitemapPages(site, urls);
  const url = origin + '/sitemap.xml';
  const result: SitemapVerification = { status: 'unavailable', missing: [] };
  const response = await readinessProbe(send, { sameOriginOnly: true })(
    url,
    'application/xml, text/xml',
  );
  if (response.status === 404 || response.status === 410)
    return { ...result, status: 'missing' };
  if (
    !response.status ||
    response.status < 200 ||
    response.status >= 300 ||
    response.challenge
  )
    return result;
  if (
    !response.page ||
    !/^(?:application|text)\/xml(?:;|$)/i.test(response.page.type)
  )
    return { ...result, status: 'invalid' };
  const sitemap = readSitemapEntries(response.page.text);
  if (sitemap?.kind === 'index') return { ...result, status: 'index' };
  if (!sitemap?.locations.length) return { ...result, status: 'invalid' };

  const advertised = new Set<string>();
  for (const location of sitemap.locations) {
    try {
      const page = new URL(location);
      if (
        page.origin === origin &&
        !page.username &&
        !page.password &&
        !page.hash
      )
        advertised.add(page.href);
    } catch {
      // Compare only well-formed URLs on the expected site.
    }
  }
  const missing = expected.filter((page) => !advertised.has(page));
  return { status: missing.length ? 'incomplete' : 'verified', missing };
}

export async function downloadSitemap(request: Request, headers: HeadersInit) {
  if (request.method !== 'POST')
    return new Response('Method not allowed', { headers, status: 405 });
  if (request.headers.get('origin') !== new URL(request.url).origin)
    return new Response('Open the scanner and submit the sitemap form again.', {
      headers,
      status: 403,
    });
  let xml: string;
  try {
    const { site, urls } = await readSitemapForm(request);
    xml = buildSitemap(site, urls);
  } catch (error) {
    return new Response(
      error instanceof Error
        ? error.message
        : 'The sitemap could not be built.',
      {
        status: 400,
        headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' },
      },
    );
  }
  return new Response(xml, {
    headers: {
      ...headers,
      'Content-Type': 'application/xml; charset=utf-8',
      'Content-Disposition': 'attachment; filename="sitemap.xml"',
    },
  });
}
