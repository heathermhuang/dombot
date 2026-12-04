import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { salesEscape as escape } from '../shared/render-sales-lander';
import { scanDomain } from './scan';

export const sitemapPath = '/readiness/sitemap';
export const maxSitemapInput = 8000;

function publicOrigin(value: string) {
  const url = new URL(value);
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

export function buildSitemap(site: string, urls: string) {
  const origin = publicOrigin(site);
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
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...[...pages].map((page) => '  <url><loc>' + escape(page) + '</loc></url>'),
    '</urlset>',
    '',
  ].join('\n');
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
    const form = new URLSearchParams(
      await readBoundedUtf8(request.body, maxSitemapInput * 9 + 1024),
    );
    const site = form.get('site') ?? '';
    const urls = form.get('urls') ?? '';
    if (site.length > 260 || urls.length > maxSitemapInput)
      throw new Error('The sitemap input is too long.');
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
