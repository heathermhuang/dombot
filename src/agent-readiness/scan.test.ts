import { describe, expect, it, vi } from 'vitest';
import { mcpDiscoveryUrl, scanDomain, scanReadiness } from './scan';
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
  it('lets owners retry when public evidence is unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('source unavailable');
      }),
    );
    try {
      const response = await scanner.fetch(
        new Request(origin, {
          method: 'POST',
          headers: { Origin: origin },
          body: new URLSearchParams({ domains: website }),
        }),
        { SCAN_LIMIT: { limit: async () => ({ success: true }) } },
      );
      const html = await response.text();
      expect(html).toContain('Try the scan again');
      expect(html).toContain('form="listing-check"');
      expect(html).toContain('Recheck before changing your listing.');
      expect(html).toContain('7 unverified');
      expect(html).not.toContain('Publish a public listing first');
      expect(html).toContain(
        'href="https://domains.domains/account/agent-listings"',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('puts the next action for each domain above its technical evidence', async () => {
    const mock = mockPublicSite();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, options) => {
        const url = new URL(String(input));
        if (url.host === 'dns-only.example.com' && url.pathname === '/')
          return new Response('<title>Example site</title>', {
            headers: { 'Content-Type': 'text/html' },
          });
        if (url.host === 'inquiry-only.example.com' && url.pathname === '/')
          return new Response(
            '<h1>Domain inquiries</h1><a href="/inquiries">Contact</a>',
            {
              headers: { 'Content-Type': 'text/html' },
            },
          );
        if (url.host === 'no-contact.example.com' && url.pathname === '/')
          return new Response('<h1>Domain inquiries</h1>', {
            headers: { 'Content-Type': 'text/html' },
          });
        return mock(input, options);
      }),
    );
    try {
      const response = await scanner.fetch(
        new Request(origin, {
          method: 'POST',
          headers: { Origin: origin },
          body: new URLSearchParams({
            domains:
              'dns-only.example.com,no-contact.example.com,inquiry-only.example.com',
          }),
        }),
        { SCAN_LIMIT: { limit: async () => ({ success: true }) } },
      );
      const html = await response.text();
      expect(html).toContain('aria-label="Jump to a domain"');
      expect(html).toContain('href="#listing-3">inquiry-only.example.com</a>');
      const reports = html.split('<article class="scan-result"').slice(1);
      expect(reports).toHaveLength(3);
      const actions = [
        'Publish a public listing first',
        'Add a clear way to get in touch',
        'Your listing advertises a way to get in touch',
      ];
      for (const [index, rendered] of reports.entries()) {
        const actionPosition = rendered.indexOf(actions[index]);
        expect(actionPosition).toBeGreaterThan(0);
        expect(actionPosition).toBeLessThan(
          rendered.indexOf('<details class="evidence">'),
        );
      }
      expect(reports[2]).toContain('optional for inquiry-only listings');
    } finally {
      vi.unstubAllGlobals();
    }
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
    expect(html).toContain(website + '</textarea>');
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
    expect(entry).toContain('domain listing.');
    expect(entry).toContain('Example report');
    expect(entry).toContain('Sample data');
    expect(limiter.limit).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', mockPublicSite());
    try {
      const response = await scanner.fetch(
        new Request(origin + '/api/scan', {
          method: 'POST',
          body: JSON.stringify({ domains: [website, 'second.example.com'] }),
        }),
        { SCAN_LIMIT: limiter },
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
        { SCAN_LIMIT: limiter },
      );
      const body = await html.text();
      expect(body).toContain('Listing report');
      expect(body).toContain('Your listing advertises a way to get in touch');
      expect(body).toContain('We also found a machine-readable asking price');
      expect(body).toContain('7 of 7 signals found');
      expect(body).not.toContain('Example report');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
