import { availableBudget } from './test-fixtures/scan-budget';
import { describe, expect, it, vi } from 'vitest';
import {
  listingPageProbe,
  mcpDiscoveryUrl,
  scanDomain,
  scanReadiness,
} from './scan';
import scanner from './worker';

const origin = 'https://scan.domains.domains';
const dns = (Answer: { type: number; data: string }[]) =>
  Response.json({ Status: 0, Answer });
const website = 'name.example.com';
function mockPublicSite() {
  return vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input));
    if (url.hostname === 'cloudflare-dns.com') {
      const type = url.searchParams.get('type');
      const query = url.searchParams.get('name');
      if (type === 'A') return dns([{ type: 1, data: '8.8.4.4' }]);
      if (type === 'TXT' && query === '_mcp.' + website)
        return dns([
          {
            type: 16,
            data: '"v=mcp1; " "url=https://catalog.example.com/mcp"',
          },
        ]);
      return dns([]);
    }
    if (url.pathname === '/')
      return new Response(
        `<title>Domain inquiries</title>
<link rel="alternate" type="application/json" href="/listing.json">
<a href="/inquiries">Send an offer</a>`,
        { headers: { 'Content-Type': 'text/html' } },
      );
    if (url.pathname === '/llms.txt')
      return new Response('# Example domain\n\n- [Listing](/)');
    return Response.json({
      askingPrice: { amount: '1200.99', currency: 'USD' },
    });
  });
}

describe('public portfolio scanner', () => {
  it('requests browser HTML when confirming a seller inquiry route', async () => {
    const address = `https://${website}/`;
    const send = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === 'cloudflare-dns.com') {
        return dns(
          url.searchParams.get('type') === 'A'
            ? [{ type: 1, data: '8.8.4.4' }]
            : [],
        );
      }
      if (new Headers(init?.headers).get('Accept')?.includes('text/markdown')) {
        return new Response('# Domain for sale', {
          headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
        });
      }
      return new Response(
        '<title>Domain inquiries</title><form action="/inquiries"></form>',
        { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      );
    });

    expect(await listingPageProbe(send)(address)).toMatchObject({
      finalAddress: address,
      action: true,
      offer: true,
      price: null,
    });
    expect(send).toHaveBeenCalledWith(
      address,
      expect.objectContaining({ headers: { Accept: 'text/html' } }),
    );
  });

  it('publishes one readiness search on the public home page', async () => {
    const limiter = { limit: vi.fn(async () => ({ success: true })) };
    for (const path of ['/verify']) {
      const alias = await scanner.fetch(new Request(origin + path), {
        SCAN_LIMIT: limiter,
      });
      expect(alias.status).toBe(302);
      expect(alias.headers.get('Location')).toBe(origin + '/');
    }
    const landing = await scanner.fetch(new Request(origin), {
      SCAN_LIMIT: limiter,
    });
    const html = await landing.text();
    expect(html).toContain('See what an agent can read on your website.');
    expect(html.match(/id="readiness-form"/g)).toHaveLength(1);
    for (const label of [
      'Buyer lookup',
      'Seller verification',
      'Check buyer page',
    ]) {
      expect(html).not.toContain(label);
    }
    expect(limiter.limit).not.toHaveBeenCalled();
  });

  it('retains the submitted domain list when a browser scan reaches its rate limit', async () => {
    const response = await scanner.fetch(
      new Request(origin, {
        method: 'POST',
        headers: { Origin: origin },
        body: new URLSearchParams({ domains: website }),
      }),
      { SCAN_LIMIT: { limit: async () => ({ success: false }) } },
    );
    expect(response.status).toBe(429);
    const html = await response.text();
    expect(html).toContain('Scan limit reached. Try again in a minute.');
    expect(html).toContain('value="' + website + '"');
    expect(html).not.toContain(' aria-invalid="true"');
  });

  it('scores the advertised price, discovery and offer path without fetching a write endpoint', async () => {
    const send = mockPublicSite();
    const result = await scanReadiness(website, send);
    expect(result.score).toBe(100);
    expect(
      send.mock.calls.every(([, options]) => options?.redirect === 'manual'),
    ).toBe(true);
    expect(result.checks).toHaveLength(7);
    expect(result.checks.every((check) => check.status === 'pass')).toBe(true);
    expect(
      send.mock.calls.some(([url]) => String(url).endsWith('/inquiries')),
    ).toBe(false);
    expect(
      send.mock.calls.every(
        ([, options]) => !options?.method || options.method === 'GET',
      ),
    ).toBe(true);
  });

  it.each(['SVCB', 'HTTPS'])(
    'scores negotiated HTML and a DNS-AID %s index without claiming an MCP record',
    async (indexType) => {
      const site = mockPublicSite();
      const send: typeof fetch = async (input, init) => {
        const url = new URL(String(input));
        if (url.hostname === 'cloudflare-dns.com') {
          const name = url.searchParams.get('name');
          if (name === '_mcp.' + website) return dns([]);
          if (
            name === '_index._agents.' + website &&
            url.searchParams.get('type') === indexType
          )
            return dns([
              {
                type: indexType === 'SVCB' ? 64 : 65,
                data: '1 ' + website + '. alpn=h2 port=443',
              },
            ]);
        } else if (
          url.pathname === '/' &&
          new Headers(init?.headers).get('Accept') !== 'text/html'
        ) {
          return new Response('# Listing', {
            headers: {
              'Content-Type': 'text/markdown',
              Link: '</listing.json>; rel="alternate"; type="application/json"',
            },
          });
        }
        return site(input, init);
      };
      const response = await scanReadiness(website, send);
      expect(response.score).toBe(85);
      expect(
        response.checks
          .filter((check) => check.status !== 'pass')
          .map((check) => check.id),
      ).toEqual(['mcp']);
      expect(
        response.checks.find((check) => check.id === 'dns')?.detail,
      ).toContain('_index._agents.');
    },
  );

  it('revalidates redirect destinations and skips hosts with non-public address answers', async () => {
    const send = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === 'cloudflare-dns.com') {
        if (url.searchParams.get('type') === 'A')
          return dns([
            {
              type: 1,
              data:
                url.searchParams.get('name') === 'other.example.com'
                  ? '10.0.0.1'
                  : '8.8.4.4',
            },
          ]);
        return dns([]);
      }
      expect(init?.redirect).toBe('manual');
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://other.example.com/' },
      });
    });
    const result = await scanReadiness(website, send);
    expect(result.score).toBe(0);
    expect(result.checks.find((check) => check.id === 'lander')?.status).toBe(
      'unverified',
    );
    expect(
      send.mock.calls.some(
        ([url]) => new URL(String(url)).hostname === 'other.example.com',
      ),
    ).toBe(false);
  });

  it('rejects names with userinfo, paths, private suffixes or unsupported discovery syntax', () => {
    for (const name of [
      'example.com/path',
      'user@example.com',
      'example.internal',
      '127.0.0.1',
      'a%2eexample.com',
    ])
      expect(() => scanDomain(name)).toThrow();
    for (const value of [
      'url=https://example.com',
      'v=mcp1; url=http://example.com',
      'v=mcp1; url=https://user@example.com',
      'v=mcp1; url=https://example.com; url=https://other.example.com',
    ])
      expect(mcpDiscoveryUrl(value)).toBeNull();
    expect(mcpDiscoveryUrl('"v=mcp1; " "url=https://example.com/mcp"')).toBe(
      'https://example.com/mcp',
    );
  });

  it('renders the free form and returns portfolio scores for multiple domains', async () => {
    const limiter = { limit: vi.fn(async () => ({ success: true })) };
    const landing = await scanner.fetch(new Request(origin), {
      SCAN_LIMIT: limiter,
    });
    const entry = await landing.text();
    expect(entry).toContain('See what an agent can read on your website.');
    expect(entry).toContain('View a live report for domains.domains');
    expect(limiter.limit).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', mockPublicSite());
    try {
      const response = await scanner.fetch(
        new Request(origin + '/api/scan', {
          method: 'POST',
          body: JSON.stringify({ domains: [website, 'second.example.com'] }),
        }),
        { MARKET_BROWSER_DB: availableBudget, SCAN_LIMIT: limiter },
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        fixUrl: 'https://domains.domains/',
        results: [
          { domain: website, score: 100 },
          { domain: 'second.example.com', score: 80 },
        ],
      });
      const html = await scanner.fetch(
        new Request(origin, {
          method: 'POST',
          headers: { Origin: origin },
          body: new URLSearchParams({ domains: website }),
        }),
        { MARKET_BROWSER_DB: availableBudget, SCAN_LIMIT: limiter },
      );
      const body = await html.text();
      expect(body).toContain('What buyers see');
      expect(body).toContain('Buyers have a page they can use');
      expect(body).toContain('What agents can read');
      expect(body).not.toContain('Technical evidence');
      expect(body).not.toContain('See a real report for 015.io');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
