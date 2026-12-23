import { availableBudget } from './test-fixtures/scan-budget';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyMarketplaceListings } from './marketplace-listings';
import scanner from './worker';

const domain = 'transac.si';
const origin = 'https://' + domain;

function product(
  name: string,
  brand: string,
  url: string,
  availability = 'InStock',
) {
  return new Response(
    '<script data-origin="fixture" type="application/ld+json">' +
      JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Product',
        name,
        brand: { name: brand },
        url,
        offers: {
          '@type': 'Offer',
          price: '3999.00',
          priceCurrency: 'USD',
          availability: 'https://schema.org/' + availability,
          url,
        },
      }) +
      '</script>',
    { headers: { 'Content-Type': 'text/html' } },
  );
}

function endpoints({
  mismatch,
  outOfStock,
  sedoUnavailable,
  nameserversOnly,
}: {
  mismatch?: boolean;
  outOfStock?: boolean;
  sedoUnavailable?: boolean;
  nameserversOnly?: boolean;
} = {}) {
  return vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.hostname === 'cloudflare-dns.com') {
      const name = url.searchParams.get('name');
      const type = url.searchParams.get('type');
      const answer =
        type === 'A'
          ? [{ type: 1, data: '8.8.4.4' }]
          : type === 'NS' && name === domain
            ? [{ type: 2, name: domain + '.', data: 'launch1.spaceship.net.' }]
            : [];
      return Response.json({ Status: 0, Answer: answer });
    }
    if (url.hostname === 'www.godaddy.com') {
      expect(url.pathname).toBe('/forsale/' + domain);
      const name = mismatch ? 'other.example' : domain;
      return product(
        name,
        'GoDaddy',
        'https://forsale.godaddy.com/forsale/' + domain,
        outOfStock ? 'OutOfStock' : 'InStock',
      );
    }
    if (url.hostname === 'sedo.com') {
      expect(url.pathname).toBe('/api/domain-details/information/' + domain);
      if (sedoUnavailable) return new Response('Unavailable', { status: 503 });
      return Response.json({
        nameAce: mismatch ? 'other.example' : domain,
        domainType: 'domain',
        domainPriceType: 'buynow',
        buynow: { priceOptions: { price: 399900, currency: { name: 'usd' } } },
      });
    }
    if (url.href === origin + '/' && !nameserversOnly)
      return product('Transac.si', 'Spaceship', origin);
    return new Response(null, { status: 404 });
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('active marketplace listings', () => {
  it('verifies exact public buyer offers and separates them from the DNS source', async () => {
    const send = endpoints();
    vi.stubGlobal('fetch', send);
    const response = await scanner.fetch(
      new Request('https://scan.domains.domains/?domain=' + domain),
      {
        MARKET_BROWSER_DB: availableBudget,
        SCAN_LIMIT: { limit: async () => ({ success: true }) },
      },
    );
    const html = await response.text();
    expect(html).toContain('3 active listings verified');
    expect(html).toContain('GoDaddy / Afternic');
    expect(html).toContain('DNS and routing signals');
    expect(html).toContain('launch1.spaceship.net');
    expect(html.match(/USD 3999/g)).toHaveLength(3);
    expect(html).toContain('No TXT record');
    expect(
      send.mock.calls.every(
        ([, options]) =>
          options?.method === undefined || options.method === 'GET',
      ),
    ).toBe(true);
  });

  it.each([{ mismatch: true }, { outOfStock: true, sedoUnavailable: true }])(
    'does not turn a stale, mismatched or unavailable offer into an active listing',
    async (options) => {
      const results = await verifyMarketplaceListings(
        domain,
        endpoints(options),
      );
      expect(results.map(({ status }) => status)).toEqual([
        'unverified',
        'unverified',
      ]);
      if (options.sedoUnavailable)
        expect(results[1].detail).toContain('HTTP 503');
    },
  );

  it('keeps Spaceship nameservers as a routing signal when the page has no offer', async () => {
    vi.stubGlobal('fetch', endpoints({ nameserversOnly: true }));
    const response = await scanner.fetch(
      new Request('https://scan.domains.domains/?domain=' + domain),
      {
        MARKET_BROWSER_DB: availableBudget,
        SCAN_LIMIT: { limit: async () => ({ success: true }) },
      },
    );
    const html = await response.text();
    expect(html).toContain('2 active listings verified');
    expect(html).toContain('launch1.spaceship.net');
    expect(html).toContain('No listing shown');
  });
});
