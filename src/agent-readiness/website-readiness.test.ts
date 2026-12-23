import { availableBudget } from './test-fixtures/scan-budget';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { codingAgentPrompt, readinessPage } from './readiness-page';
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
    homepage?: () => Response;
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
      if (options.homepage) return options.homepage();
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

  it('uses separate request formats and reports truthful evidence for a one-page lander', async () => {
    const fixture = site({ docs: true });
    const formats: (string | null)[] = [];
    const result = await checkWebsiteReadiness(domain, async (input, init) => {
      const url = String(input);
      if (url === origin + '/') {
        const accept = new Headers(init?.headers).get('Accept');
        formats.push(accept);
        // This lander prefers Markdown whenever the caller advertises it.
        if (accept?.includes('text/markdown'))
          return response('# Domain listing\n\n' + content, 'text/markdown');
        return response(
          '<head><title>Domain listing</title><meta name="description" content="Contact the domain owner"><link rel="canonical" href="' +
            origin +
            '/"><script type="application/ld+json">{"@type":"Product"}</script></head><main>' +
            content +
            '</main>',
          'text/html',
        );
      }
      if (url === origin + '/sitemap.xml')
        return response(
          '<urlset><url><loc>' + origin + '/</loc></url></urlset>',
          'application/xml',
        );
      return fixture(input, init);
    });
    expect(formats.sort()).toEqual(['text/html', 'text/markdown']);
    expect(result.checks.map(({ state }) => state)).toEqual([
      'pass',
      'pass',
      'pass',
      'pass',
    ]);
    expect(result.checks[3].detail).toContain('lists only the homepage');
    expect(result.evidence.flatMap(({ observations }) => observations)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'HTML homepage request',
          value: 'HTTP 200',
          detail: 'text/html',
        }),
        expect.objectContaining({
          label: 'Markdown homepage request',
          value: 'HTTP 200',
          detail: 'text/markdown',
        }),
        { label: 'Page title', value: 'Domain listing' },
        { label: 'Description', value: 'Contact the domain owner' },
        { label: 'Canonical address', value: origin + '/' },
        { label: 'Structured data types', value: 'Product' },
      ]),
    );
    expect(codingAgentPrompt(result)).toBe('');
  });

  it('opens the published listing as the primary action on a passing report', async () => {
    const result = await checkWebsiteReadiness(domain, site({ docs: true }));
    const listingUrl = 'https://domains.domains/' + domain;
    const page = readinessPage({
      domain,
      result,
      sale: {
        dns: null,
        destinations: [],
        prices: [],
        listings: [
          {
            marketplace: 'Domains.Domains',
            url: listingUrl,
            status: 'active',
            detail: 'Catalog listing is published',
          },
          {
            marketplace: 'GoDaddy / Afternic',
            url: 'https://www.godaddy.com/forsale/' + domain,
            status: 'unverified',
            detail: 'The listing check returned HTTP 403',
          },
        ],
      },
    });
    expect(page).toContain('Public listing verified</h1>');
    expect(page).toContain('href="' + listingUrl + '">Open public listing');
    expect(page).toContain('confirm the exact domain is published');
    expect(page).not.toContain('Connect my portfolio to agents');
  });

  it('reports unavailable HTML metadata when the server returns Markdown for every request', async () => {
    const result = await checkWebsiteReadiness(
      domain,
      site({
        homepage: () =>
          response('# Public site\n\n' + content, 'text/markdown'),
      }),
    );
    expect(result.checks[1].detail).toBe(
      'The site serves readable Markdown on request.',
    );
    expect(result.evidence.flatMap(({ observations }) => observations)).toEqual(
      expect.arrayContaining([
        { label: 'Page title', value: 'HTML could not be inspected' },
        { label: 'Canonical address', value: 'HTML could not be inspected' },
        expect.objectContaining({
          label: 'Markdown response',
          value: 'Readable Markdown served',
        }),
      ]),
    );
  });

  it('stops after a homepage challenge and gives a targeted repair', async () => {
    const send = site({
      homepage: () =>
        new Response('Challenge', {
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
        MARKET_BROWSER_DB: availableBudget,
        SCAN_LIMIT: { limit: async () => ({ success: true }) },
      },
    );
    const html = await http.text();
    expect(html).toContain('Domain report');
    expect(html).toContain('Needs attention');
    expect(html).toContain('Put your key information in the page response');
    expect(html).toContain('id="checks-title">Readiness checks');
    expect(html).not.toContain('See what we checked');
    for (const check of [
      'Open the homepage',
      'Read the homepage',
      'Allow AI search crawlers',
      'Check page discovery',
    ])
      expect(html).toContain('>' + check + '</strong>');
    expect(html).toContain('See the first fix');
    expect(html).toContain('href="#check-title-1"');
    expect(html).not.toContain('&amp;task=content');
    expect(html).toContain('>Copy action plan</button>');
    expect(html.match(/>Copy repair prompt<\/button>/g)).toHaveLength(2);
    expect(html).toContain('aria-label="Evidence"');
    expect(html).toContain('HTTP 404');
    expect(html).toContain('No active listing verified');
    expect(html).toContain(
      '/account/setup/agent-ready?domain=' + domain + '&amp;task=sale',
    );
    expect(html).not.toContain('/listing-check?domain=' + domain);
    expect(html).not.toContain('seller');
    expect(http.headers.get('X-Robots-Tag')).toContain('noindex');
  });
  it('writes one coding-agent prompt with all proven and unverified issues', async () => {
    const result = await checkWebsiteReadiness(
      domain,
      site({
        body: '<html><div id="app"></div></html>',
        robots: 'User-agent: OAI-SearchBot\nDisallow: /',
      }),
    );
    expect(codingAgentPrompt(result)).toMatch(
      /1\. Read the homepage[\s\S]*2\. Allow AI search crawlers[\s\S]*3\. Check page discovery/,
    );
    expect(codingAgentPrompt(result)).toContain(
      'Protect private pages and training restrictions.',
    );
    const unavailable = await checkWebsiteReadiness(
      domain,
      site({
        homepage: () => new Response(null, { status: 503 }),
      }),
    );
    expect(codingAgentPrompt(unavailable)).toContain(
      'Open the homepage (verify first)',
    );
    const pending = codingAgentPrompt(unavailable);
    expect(pending).toContain('Leave configuration as-is');
    expect(pending).not.toContain('Change if reproduced:');
    expect(pending.match(/^Retest:/gm)).toHaveLength(1);
    expect(pending).not.toMatch(
      /Read the homepage|Allow AI search crawlers|Check page discovery/,
    );
    const all = codingAgentPrompt(result);
    expect(all).toContain('Trace the URL to the deployment, route, or file');
    expect(all).toContain('Change if reproduced:');
    expect(all.match(/^Retest:/gm)).toHaveLength(3);
    expect(all).not.toContain('Open the homepage');
    const policyOnly = codingAgentPrompt(result, [result.checks[2]]);
    expect(policyOnly).toContain('1. Allow AI search crawlers');
    expect(policyOnly).toContain('OAI-SearchBot');
    expect(policyOnly).not.toMatch(
      /Claude-SearchBot|Read the homepage|Check page discovery|sitemap/,
    );
    const discoveryOnly = codingAgentPrompt(result, [result.checks[3]]);
    expect(discoveryOnly).toContain(
      'Evidence: Sitemap at ' + origin + '/sitemap.xml returned HTTP 404.',
    );
    expect(discoveryOnly).toContain('Retest: Fetch ' + origin + '/sitemap.xml');
    expect(discoveryOnly.match(/^Retest:/gm)).toHaveLength(1);
    expect(discoveryOnly).not.toMatch(
      /without running JavaScript|OAI-SearchBot|Rerun https/,
    );
  });
  it('reports an outside homepage redirect without contacting or targeting the destination', async () => {
    const foreign = 'https://another-site.com/fallback?secret=do-not-show';
    const send = site({ homepage: () => Response.redirect(foreign, 302) });
    const result = await checkWebsiteReadiness(domain, send);
    expect(result.checks.map((check) => check.state)).toEqual([
      'fix',
      'skipped',
      'skipped',
      'skipped',
    ]);
    expect(result.url).toBe(origin + '/');
    expect(result.checks[0].evidence).toEqual([
      {
        label: 'HTML request',
        url: origin + '/',
        response: 'HTTP 302',
        destination: 'another-site.com',
      },
    ]);
    expect(send.mock.calls.map(([url]) => String(url)).join(' ')).not.toMatch(
      /another-site|robots\.txt/,
    );
    const prompt = codingAgentPrompt(result);
    expect(prompt).toContain('Work only on ' + domain);
    expect(prompt).toContain('Retest: Request ' + origin + '/');
    expect(prompt).not.toMatch(/another-site|secret=|robots\.txt|sitemap\.xml/);
  });

  it('continues through a www alias and stops a robots.txt redirect to another site', async () => {
    const root = 'https://example.com/';
    const canonical = 'https://www.example.com';
    const fixture = site();
    const send = vi.fn<typeof fetch>(async (input, init) => {
      const address = new URL(String(input));
      if (address.href === root) return Response.redirect(canonical + '/', 308);
      if (address.origin === canonical) {
        if (address.pathname === '/robots.txt')
          return Response.redirect('https://other.example.net/robots.txt', 301);
        return fixture(new URL(address.pathname, origin), init);
      }
      return fixture(input, init);
    });
    const result = await checkWebsiteReadiness('example.com', send);
    expect(result.url).toBe(canonical + '/');
    expect(result.checks.map((check) => check.state)).toEqual([
      'pass',
      'pass',
      'unknown',
      'fix',
    ]);
    expect(result.checks[2].evidence?.[0]).toMatchObject({
      destination: 'other.example.net',
      response: 'HTTP 301',
    });
    expect(send.mock.calls.map(([url]) => String(url)).join(' ')).not.toContain(
      'other.example.net',
    );
    const prompt = codingAgentPrompt(result, [result.checks[2]]);
    expect(prompt).toContain('Retest: Request ' + canonical + '/robots.txt');
    expect(prompt).not.toContain('other.example.net');
    expect(prompt).not.toContain('sitemap.xml');
  });

  it('asks for verification when a discovery request was blocked', async () => {
    const fixture = site();
    const result = await checkWebsiteReadiness(domain, async (input, init) =>
      String(input) === origin + '/sitemap.xml'
        ? new Response(null, { status: 403 })
        : fixture(input, init),
    );
    expect(result.checks[3].state).toBe('unknown');
    expect(codingAgentPrompt(result)).toContain('Leave configuration as-is');
    expect(codingAgentPrompt(result)).not.toContain('Change if reproduced:');
  });

  it('carries the domain to Domains.Domains sitemap setup for a discovery gap', async () => {
    vi.stubGlobal('fetch', site());
    const http = await scanner.fetch(
      new Request(scanOrigin + '/?domain=' + domain),
      {
        MARKET_BROWSER_DB: availableBudget,
        SCAN_LIMIT: { limit: async () => ({ success: true }) },
      },
    );
    const html = await http.text();
    expect(html).toContain('See the first fix');
    expect(html).toContain(
      '/account/setup/agent-ready?domain=' + domain + '&amp;task=discovery',
    );
    expect(html).toContain('id="checks-title">Readiness checks');
  });
  it('reports specific public metadata and distinguishes optional agent services', async () => {
    const fixture = site({
      docs: true,
      body:
        '<head><title>Reference Portal</title><meta name="description" content="Public guides and API documentation"><meta name="robots" content="noindex"><script type="application/ld+json">{"@type":"Organization"}</script></head><main>' +
        content +
        '</main>',
    });
    const result = await checkWebsiteReadiness(domain, async (input, init) => {
      const url = new URL(String(input));
      if (url.searchParams.get('type') === 'NS')
        return Response.json({
          Status: 0,
          Answer: [{ name: domain + '.', type: 2, data: 'ns.example.com.' }],
        });
      if (url.pathname === '/.well-known/api-catalog')
        return Response.json({ linkset: [{ anchor: origin + '/api' }] });
      if (url.pathname === '/.well-known/mcp/server-card.json')
        return Response.json({
          serverInfo: { name: 'fixtures' },
          transport: {},
        });
      return fixture(input, init);
    });
    expect(result.evidence.flatMap((group) => group.observations)).toEqual(
      expect.arrayContaining([
        { label: 'Nameservers in public DNS', value: 'ns.example.com' },
        { label: 'Page title', value: 'Reference Portal' },
        { label: 'Structured data types', value: 'Organization' },
        expect.objectContaining({
          label: 'Indexing directives',
          value: 'noindex',
        }),
        expect.objectContaining({ label: 'API catalog', value: 'Published' }),
        expect.objectContaining({
          label: 'MCP server card',
          value: 'Published',
        }),
        expect.objectContaining({
          label: 'A2A agent card',
          value: 'No recognized descriptor found',
        }),
      ]),
    );
    expect(result.checks.every((check) => check.state === 'pass')).toBe(true);
  });

  it('accepts a pasted website URL and leaves unrelated URL credentials out of the report', async () => {
    vi.stubGlobal('fetch', site({ docs: true }));
    const env = {
      MARKET_BROWSER_DB: availableBudget,
      SCAN_LIMIT: { limit: async () => ({ success: true }) },
    };
    const url = (value: string) =>
      scanOrigin + '/?domain=' + encodeURIComponent(value);
    const publicPage = await scanner.fetch(
      new Request(url(origin + '/guide')),
      env,
    );
    expect(publicPage.status).toBe(200);
    expect(await publicPage.text()).toContain(
      '<strong>' + domain + '</strong>',
    );
    const secret = await scanner.fetch(
      new Request(url('https://user:fixture-password@' + domain + '/')),
      env,
    );
    expect(secret.status).toBe(400);
    expect(await secret.text()).not.toContain('fixture-password');
  });
  it('renders observed page markup as text in the evidence table', async () => {
    vi.stubGlobal(
      'fetch',
      site({
        docs: true,
        body:
          '<head><title>A & B <b>reference</b></title></head><main>' +
          content +
          '</main>',
      }),
    );
    const env = {
      MARKET_BROWSER_DB: availableBudget,
      SCAN_LIMIT: { limit: async () => ({ success: true }) },
    };
    const response = await scanner.fetch(
      new Request(scanOrigin + '/?domain=' + domain),
      env,
    );
    const rendered = await response.text();
    expect(rendered).toContain('A &amp; B &lt;b&gt;reference&lt;/b&gt;');
    expect(rendered).not.toContain('<b>reference</b>');
  });
});
