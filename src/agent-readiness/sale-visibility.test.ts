import { availableBudget } from './test-fixtures/scan-budget';
import { afterEach, describe, expect, it, vi } from 'vitest';
import scanner from './worker';
import { readSaleVisibility, saleVisibility } from './sale-visibility';

const domain = 'portfolio.example';
const origin = 'https://' + domain;
const scanOrigin = 'https://scan.domains.domains';
const records = [
  'https://www.afternic.com/domain/portfolio.example',
  'https://sedo.com/search/details/?domain=portfolio.example',
  'https://www.atom.com/name/portfolio.example',
  'https://afternic.com.other.example/listing',
];
const scannerEnv = {
  MARKET_BROWSER_DB: availableBudget,
  SCAN_LIMIT: { limit: async () => ({ success: true }) },
};

function fixture(lookupFails = false, listed = false) {
  return vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    const name = url.searchParams.get('name');
    const type = url.searchParams.get('type');
    if (url.hostname === 'cloudflare-dns.com') {
      if (type === 'TXT' && name === '_for-sale.' + domain) {
        if (lookupFails) return new Response(null, { status: 503 });
        return Response.json({
          Status: 0,
          AD: true,
          Answer: records.map((uri) => ({
            type: 16,
            name: name + '.',
            data: '"v=FORSALE1;furi=' + uri + '"',
          })),
        });
      }
      if (type === 'NS' && name === domain)
        return Response.json({
          Status: 0,
          Answer: [{ type: 2, name: name + '.', data: 'ns1.sedoparking.com.' }],
        });
      if (type === 'CNAME' && name === 'www.' + domain)
        return Response.json({
          Status: 0,
          Answer: [
            { type: 5, name: name + '.', data: 'forsale.afternic.com.' },
          ],
        });
      return Response.json({
        Status: 0,
        Answer: type === 'A' ? [{ type: 1, data: '8.8.4.4' }] : [],
      });
    }
    if (url.hostname === 'domains.domains')
      return listed
        ? Response.json({
            domain,
            forSale: true,
            availability: 'published',
            urls: { listing: 'https://domains.domains/' + domain },
            askingPrice: { amount: '8250', currency: 'USD' },
          })
        : new Response(null, { status: 404 });
    if (url.href === origin + '/')
      return Response.redirect('https://sedo.com/parking/' + domain, 302);
    throw new Error('Unexpected public request ' + url.hostname);
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('sale visibility within the readiness report', () => {
  it('shows every advertised marketplace together with redirect and alias evidence', async () => {
    const send = fixture();
    vi.stubGlobal('fetch', send);
    const response = await scanner.fetch(
      new Request(scanOrigin + '/?domain=' + domain),
      scannerEnv,
    );
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('No active listing verified');
    expect(html).toContain('DNS and routing signals');
    expect(html.match(/<strong>Afternic<\/strong>/g)).toHaveLength(1);
    expect(html.match(/<strong>Sedo<\/strong>/g)).toHaveLength(1);
    expect(html).toContain('DNSSEC authenticated');
    for (const uri of records) expect(html).toContain(uri);
    expect(html).toContain('Homepage redirect');
    expect(html).toContain('DNS alias');
    expect(html).toContain('Nameservers</span>');
    expect(html).toContain('ns1.sedoparking.com');
    expect(html).toContain('www.' + domain + ' → forsale.afternic.com');
    expect(html).toContain('The homepage redirects to a different site.');
    expect(html).not.toContain('Check For-sale DNS ↗');
    expect(send.mock.calls.map(([input]) => String(input))).not.toContain(
      'https://sedo.com/parking/' + domain,
    );
  });

  it('labels unavailable DNS separately and keeps a verified hosted listing visible', async () => {
    const visibility = saleVisibility(
      await readSaleVisibility(domain, fixture(true, true)),
      null,
    );
    expect(visibility.dns?.status).toBe('unavailable');
    expect(visibility.destinations).not.toContainEqual(
      expect.objectContaining({ title: 'Domains.Domains' }),
    );
    expect(visibility.listings).toEqual([
      {
        marketplace: 'Domains.Domains',
        url: 'https://domains.domains/' + domain,
        status: 'active',
        detail: 'Catalog listing is published',
        price: { amount: '8250', currency: 'USD' },
      },
    ]);
  });
});
