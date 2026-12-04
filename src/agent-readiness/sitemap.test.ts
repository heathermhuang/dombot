import { describe, expect, it } from 'vitest';
import { buildSitemap } from './sitemap';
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
