import { describe, expect, it } from 'vitest';
import { buildSitemap, sitemapNamespace, verifySitemap } from './sitemap';
import scanner from './worker';

const origin = 'https://scan.domains.domains';
const site = 'https://example.com';

describe('readiness sitemap builder', () => {
  it('builds valid sitemap XML with normalized and escaped page URLs', () => {
    const sitemap = buildSitemap(
      site,
      [site, site + '/', site + '/guide?lang=en&topic=dns'].join('\n'),
    );
    expect(sitemap).toContain('<loc>https://example.com/</loc>');
    expect(sitemap).toContain(
      'https://example.com/guide?lang=en&amp;topic=dns',
    );
    expect(sitemap.match(/<url>/g)).toHaveLength(2);
    expect(sitemap).toContain('http://www.sitemaps.org/schemas/sitemap/0.9');
  });

  it.each([
    'http://example.com/page',
    'https://other.example.com/page',
    'https://example.com/page#part',
    'https://person:secret@example.com/',
  ])('rejects an invalid page in a sitemap for this site: %s', (url) => {
    expect(() => buildSitemap(site, url)).toThrow('Use public HTTPS pages on');
  });

  it('downloads the generated document through the first-party form', async () => {
    const response = await scanner.fetch(
      new Request(origin + '/readiness/sitemap', {
        method: 'POST',
        headers: { Origin: origin },
        body: new URLSearchParams({ site, urls: site + '/' }),
      }),
      { SCAN_LIMIT: { limit: async () => ({ success: true }) } },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Disposition')).toBe(
      'attachment; filename="sitemap.xml"',
    );
    expect(response.headers.get('Content-Type')).toContain('application/xml');
    expect(await response.text()).toContain('<loc>https://example.com/</loc>');
  });
});

function publishedSitemap(sitemap: Response): typeof fetch {
  return async (input) => {
    const url = new URL(String(input));
    if (url.origin === 'https://cloudflare-dns.com')
      return Response.json({
        Status: 0,
        Answer:
          url.searchParams.get('type') === 'A'
            ? [{ type: 1, data: '8.8.4.4' }]
            : [],
      });
    expect(url.href).toBe(site + '/sitemap.xml');
    return sitemap;
  };
}

describe('published sitemap verification', () => {
  const expected = [site + '/', site + "/page?q=a'b&lang=en"].join('\n');
  const xml = (body: string) =>
    new Response(body, {
      headers: { 'Content-Type': 'application/xml' },
    });

  it('verifies all requested URLs including escaped characters in the published file', async () => {
    const result = await verifySitemap(
      site,
      expected,
      publishedSitemap(xml(buildSitemap(site, expected))),
    );
    expect(result).toEqual({ status: 'verified', missing: [] });
  });

  it('reports missing URLs and ignores a matching entry inside an XML comment', async () => {
    const result = await verifySitemap(
      site,
      site + '/\n' + site + '/guide',
      publishedSitemap(
        xml(`<urlset xmlns="${sitemapNamespace}">
        <url><loc>${site}/</loc></url>
        <!-- <url><loc>${site}/guide</loc></url> -->
      </urlset>`),
      ),
    );
    expect(result).toEqual({
      status: 'incomplete',
      missing: [site + '/guide'],
    });
  });

  it.each([
    ['missing', () => new Response(null, { status: 404 })],
    ['unavailable', () => new Response(null, { status: 403 })],
    [
      'unavailable',
      () => Response.redirect('https://other.example.com/sitemap.xml'),
    ],
    [
      'invalid',
      () =>
        new Response('<html>Fallback home</html>', {
          headers: { 'Content-Type': 'text/html' },
        }),
    ],
    [
      'invalid',
      () =>
        xml(
          `<urlset xmlns="${sitemapNamespace}"><url><loc>${site}/</loc></urlset>`,
        ),
    ],
    [
      'index',
      () =>
        xml(
          `<sitemapindex xmlns="${sitemapNamespace}"><sitemap><loc>${site}/pages.xml</loc></sitemap></sitemapindex>`,
        ),
    ],
  ] as const)(
    'reports %s when the requested file cannot be verified',
    async (status, response) => {
      expect(
        await verifySitemap(site, site + '/', publishedSitemap(response())),
      ).toEqual({ status, missing: [] });
    },
  );
});
