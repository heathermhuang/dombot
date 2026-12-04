import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkWebsiteReadiness } from './website-readiness';
import scanner from './worker';

const domain = 'test.example.com';
const origin = 'https://' + domain;
const scanOrigin = 'https://scan.domains.domains';
const content =
  'A public reference site for everyone. Read detailed product descriptions, find documentation, look through guides and learn how the service works.';
const response = (body: string, type: string) =>
  new Response(body, { headers: { 'Content-Type': type } });

function site(
  options: {
    docs?: boolean;
    body?: string;
    robots?: string;
    homepage?: Response;
    markdown?: boolean;
  } = {},
) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === 'cloudflare-dns.com')
      return Response.json({
        Status: 0,
        Answer:
          url.searchParams.get('type') === 'A'
            ? [{ type: 1, data: '8.8.4.4' }]
            : [],
      });
    expect(url.origin).toBe(origin);
    if (url.pathname === '/') {
      if (options.homepage) return options.homepage;
      if (
        options.markdown &&
        new Headers(init?.headers).get('Accept') === 'text/markdown'
      )
        return response('# Public site\n\n' + content, 'text/markdown');
      return response(
        options.body ??
          '<main><h1>Public site</h1><p>' + content + '</p></main>',
        'text/html',
      );
    }
    if (url.pathname === '/robots.txt' && options.robots !== undefined)
      return response(options.robots, 'text/plain');
    if (
      (url.pathname === '/sitemap.xml' || url.pathname === '/pages-map.xml') &&
      options.docs
    )
      return response(
        '<urlset><url><loc>' + origin + '/guide</loc></url></urlset>',
        'application/xml',
      );
    return new Response(null, { status: 404 });
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('public website readiness', () => {
  it('checks a readable public site and identifies an XML sitemap', async () => {
    const result = await checkWebsiteReadiness(domain, site({ docs: true }));
    expect(result.checks.map((check) => check.state)).toEqual([
      'pass',
      'pass',
      'pass',
      'pass',
    ]);
    expect(result.checks[3].detail).toContain('sitemap');
  });

  it('stops after a homepage challenge and gives a targeted repair', async () => {
    const send = site({
      homepage: new Response('Challenge', {
        status: 403,
        headers: { 'cf-mitigated': 'challenge' },
      }),
    });
    const result = await checkWebsiteReadiness(domain, send);
    expect(result.checks.map((check) => check.state)).toEqual([
      'fix',
      'skipped',
      'skipped',
      'skipped',
    ]);
    expect(result.checks[0].fix?.label).toBe(
      'Make the public homepage accessible',
    );
    expect(
      send.mock.calls.some(([input]) => String(input).endsWith('/robots.txt')),
    ).toBe(false);
  });

  it('separates readable Markdown from an empty JavaScript shell', async () => {
    const shell =
      '<html><head><script>document.write("Content")</script></head><body><div id="app"></div></body></html>';
    const unreadable = await checkWebsiteReadiness(
      domain,
      site({ body: shell }),
    );
    expect(unreadable.checks[1].state).toBe('fix');
    const readable = await checkWebsiteReadiness(
      domain,
      site({ body: shell, markdown: true }),
    );
    expect(readable.checks[1].detail).toContain('Markdown');
  });

  it('distinguishes AI search rules from training policy', async () => {
    const result = await checkWebsiteReadiness(
      domain,
      site({
        robots: [
          'User-agent: *',
          'Disallow: /',
          'User-agent: GPTBot',
          'Disallow: /',
          'User-agent: OAI-SearchBot',
          'Allow: /',
          'User-agent: Claude-SearchBot',
          'Disallow: /*$',
        ].join('\n'),
      }),
    );
    expect(result.checks[2]).toMatchObject({
      state: 'fix',
      detail: 'Claude Search is blocked by the homepage rules in robots.txt.',
    });
    expect(result.checks[2].fix?.steps).toContain(
      'Keep unrelated crawl and training rules in place',
    );
  });

  it('preserves the homepage verdict and checks a sitemap advertised in robots.txt', async () => {
    const fixture = site({
      docs: true,
      robots: 'Sitemap: ' + origin + '/pages-map.xml',
    });
    const result = await checkWebsiteReadiness(domain, async (input, init) =>
      String(input) === origin + '/sitemap.xml'
        ? new Response(null, { status: 404 })
        : fixture(input, init),
    );
    expect(result.checks[3].state).toBe('pass');
  });

  it('puts the exact problem and a copyable fix in the homepage report', async () => {
    vi.stubGlobal('fetch', site({ body: '<div id="js-only"></div>' }));
    const http = await scanner.fetch(
      new Request(scanOrigin + '/?domain=' + domain),
      {
        SCAN_LIMIT: { limit: async () => ({ success: true }) },
      },
    );
    const html = await http.text();
    expect(html).toContain('Is your domain agent-ready?');
    expect(html).toContain('Needs attention');
    expect(html).toContain('Put your key information in the page response');
    expect(html).toContain('<section class="ready-checks"');
    expect(html).not.toContain('See what we checked');
    for (const check of [
      'Open the homepage',
      'Read the homepage',
      'Allow AI search crawlers',
      'Find other pages',
    ])
      expect(html).toContain('<strong>' + check + '</strong>');
    expect(html).toContain('Continue in Domains.Domains');
    expect(html).toContain(
      'href="https://domains.domains/account/setup/add-domain"',
    );
    expect(html).toContain('Copy instructions');
    expect(html).not.toContain('seller');
    expect(http.headers.get('X-Robots-Tag')).toContain('noindex');
  });
  it('offers a sitemap builder as the product action for a discovery gap', async () => {
    vi.stubGlobal('fetch', site());
    const http = await scanner.fetch(
      new Request(scanOrigin + '/?domain=' + domain),
      {
        SCAN_LIMIT: { limit: async () => ({ success: true }) },
      },
    );
    const html = await http.text();
    expect(html).toContain('Build a sitemap in Domains.Domains');
    expect(html).toContain('href="#sitemap-builder"');
    expect(html).toContain('action="/readiness/sitemap"');
    expect(html).toContain('Download sitemap.xml');
    expect(html).toContain('<section class="ready-checks"');
  });
});
