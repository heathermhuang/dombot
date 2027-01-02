import { availableBudget } from './test-fixtures/scan-budget';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSaleSignal, saleSignalDomain } from './sale-signal';
import worker from './worker';

const origin = 'https://scan.domains.domains';
const domain = 'test.example.com';
const name = '_for-sale.' + domain;
const env = {
  MARKET_BROWSER_DB: availableBudget,
  SCAN_LIMIT: { limit: async () => ({ success: true }) },
};

const result = (records: string[], extras = {}) =>
  Response.json({
    Status: 0,
    AD: true,
    Answer: records.map((data) => ({
      type: 16,
      name: name + '.',
      data,
      TTL: 180,
    })),
    ...extras,
  });

afterEach(() => vi.unstubAllGlobals());

describe('RFC 10023 lookup', () => {
  it('reads exact TXT evidence without following a seller destination', async () => {
    const send = vi.fn<typeof fetch>(async () =>
      result([
        '"v=FORSALE1;furi=https://seller.example.com/test"',
        '"v=FORSALE1;furi=mailto:sales@example.com"',
        '"v=FORSALE1;furi=tel:+12345678"',
        '"v=FORSALE1;fval=BTC0.000010"',
        '"v=FORSALE1;fval=USD2500.00"',
        '"v=FORSALE1;ftxt=Listed\\032by\\032seller"',
      ]),
    );
    const signal = await readSaleSignal('TEST.example.com.', send);
    expect(signal).toMatchObject({
      domain,
      status: 'published',
      contacts: [
        { kind: 'website', uri: 'https://seller.example.com/test' },
        { kind: 'email', uri: 'mailto:sales@example.com' },
        { kind: 'phone', uri: 'tel:+12345678' },
      ],
      prices: [
        { currency: 'BTC', amount: '0.000010' },
        { currency: 'USD', amount: '2500.00' },
      ],
      dns: { name, ttl: 180, dnssecAuthenticated: true, ignoredContent: false },
    });
    expect(signal.dns.records).toContain('v=FORSALE1;ftxt=Listed by seller');
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      new URL(String(send.mock.calls[0]?.[0])).searchParams.get('name'),
    ).toBe(name);
  });

  it('keeps a valid sale marker while dropping unusable optional content', async () => {
    const signal = await readSaleSignal(domain, async () =>
      result([
        '"v=FORSALE1;"',
        '"v=FORSALE1;furi=javascript:alert(1)"',
        '"v=FORSALE1;furi=https://user@example.com/"',
        '"v=FORSALE1;furi=mailto:sales@example.com?bcc=other@example.com"',
        '"v=FORSALE1;fval=usd3"',
      ]),
    );
    expect(signal).toMatchObject({
      status: 'published',
      contacts: [],
      prices: [],
      dns: { ignoredContent: true },
    });
  });

  it.each([
    [['"v=FORSALE1;" "furi=https://seller.example.com/"'], 'invalid'],
    [['"v=forsale1;"'], 'invalid'],
    [[], 'absent'],
  ] as const)(
    'distinguishes nonconforming TXT from absence',
    async (rows, status) => {
      expect(
        (await readSaleSignal(domain, async () => result([...rows]))).status,
      ).toBe(status);
    },
  );

  it('keeps lookup failures and other DNS names distinct from exact answers', async () => {
    const unresolved = await readSaleSignal(domain, async () =>
      result([], { Status: 2 }),
    );
    expect(unresolved.status).toBe('unavailable');
    const truncated = await readSaleSignal(domain, async () =>
      result([], { TC: true }),
    );
    expect(truncated.status).toBe('unavailable');
    const other = await readSaleSignal(domain, async () =>
      result([], {
        Answer: [
          {
            name: '_for-sale.other.example.com.',
            type: 16,
            data: '"v=FORSALE1;"',
          },
        ],
      }),
    );
    expect(other.status).toBe('absent');
    const nxdomain = await readSaleSignal(domain, async () =>
      result([], { Status: 3 }),
    );
    expect(nxdomain.status).toBe('absent');
    expect(() => saleSignalDomain('foo.alt')).toThrow();
    expect(() => saleSignalDomain('https://test.example.com')).toThrow();
  });
});

describe('public sale scanner', () => {
  function reportFixture(withPriceConflict: boolean) {
    return vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.hostname === 'cloudflare-dns.com') {
        if (url.searchParams.get('type') === 'A')
          return Response.json({
            Status: 0,
            Answer: [{ type: 1, data: '8.8.4.4' }],
          });
        if (url.searchParams.get('name') === name)
          return result([
            '"v=FORSALE1;furi=https://seller.example.com/old"',
            ...(withPriceConflict ? ['"v=FORSALE1;fval=USD1200"'] : []),
          ]);
        return Response.json({ Status: 0, Answer: [] });
      }
      if (url.href === 'https://domains.domains/api/agent/listings/' + domain)
        return Response.json({
          domain,
          forSale: true,
          availability: 'published',
          urls: { listing: 'https://domains.domains/' + domain },
          askingPrice: { currency: 'USD', amount: '1600' },
          route: { type: 'broker-brief' },
        });
      if (url.href === 'https://domains.domains/' + domain)
        return new Response(
          '<h1>Domain inquiries</h1><form action="/inquiries"></form>',
          {
            headers: { 'Content-Type': 'text/html' },
          },
        );
      return new Response(null, { status: 404 });
    });
  }

  it('keeps the sale-check form and worked example on the sale report', async () => {
    const response = await worker.fetch(
      new Request(origin + '/listing-check'),
      env,
    );
    const html = await response.text();
    expect(html).toContain(
      'id="domain-search" method="get" action="/listing-check"',
    );
    expect(html).toContain('href="https://domains.domains/catalog"');
  });
  it('explains that a working hosted listing and a broken DNS destination are different', async () => {
    const send = reportFixture(false);
    vi.stubGlobal('fetch', send);
    const response = await worker.fetch(
      new Request(origin + '/listing-check?domain=' + domain),
      env,
    );
    const html = await response.text();
    expect(html).toContain('Buyers have a page they can use');
    expect(html).toContain('We couldn’t open the advertised page over HTTPS.');
    expect(html).toContain('Update the seller link in DNS');
    expect(html).toContain('v=FORSALE1;furi=https://domains.domains/' + domain);
    expect(html).toContain('USD 1600');
    expect(html).not.toContain('Seller verification');
    expect(
      send.mock.calls.some(
        ([input]) => new URL(String(input)).pathname === '/inquiries',
      ),
    ).toBe(false);
  });

  it('checks the advertised destination while the domain homepage is still loading', async () => {
    const homepage = Promise.withResolvers<Response>();
    const fixture = reportFixture(false);
    const send = vi.fn<typeof fetch>(async (input) =>
      String(input) === 'https://' + domain + '/'
        ? homepage.promise
        : fixture(input),
    );
    vi.stubGlobal('fetch', send);
    const report = worker.fetch(
      new Request(origin + '/listing-check?domain=' + domain),
      env,
    );
    try {
      await vi.waitFor(
        () =>
          expect(
            send.mock.calls.some(
              ([input]) => String(input) === 'https://seller.example.com/old',
            ),
          ).toBe(true),
        { timeout: 1000 },
      );
    } finally {
      homepage.resolve(new Response(null, { status: 404 }));
      await report;
    }
  });

  it('prioritizes inconsistent asking prices and preserves the source of each', async () => {
    vi.stubGlobal('fetch', reportFixture(true));
    const response = await worker.fetch(
      new Request(origin + '/listing-check?domain=' + domain),
      env,
    );
    const html = await response.text();
    expect(html).toContain('USD 1200 <span>· Public DNS</span>');
    expect(html).toContain('USD 1600 <span>· Domains.Domains listing</span>');
    expect(html).toContain('Make the asking prices agree');
    expect(html).toContain(
      `href="https://domains.domains/account/setup/agent-ready?domain=${domain}&amp;task=sale"`,
    );
    expect(response.headers.get('x-robots-tag')).toContain('noindex');
  });

  it('opens the same domain report from old owner links and checks the matching record', async () => {
    const expected = 'https://domains.domains/' + domain;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input));
        if (url.searchParams.get('name') === name)
          return result(['"v=FORSALE1;furi=' + expected + '"']);
        return new Response(null, { status: 404 });
      }),
    );
    const alias = await worker.fetch(
      new Request(origin + '/verify?domain=' + domain),
      env,
    );
    const location = alias.headers.get('Location');
    expect(location).toBe(
      origin + '/listing-check?domain=' + domain + '&owner=1#owner',
    );
    const response = await worker.fetch(new Request(location!), env);
    const html = await response.text();
    expect(html).toContain('What buyers see');
    expect(html).toContain('What agents can read');
    expect(html).toContain('The public DNS record matches this listing.');
    expect(html).toContain('<details class="report-details" open>');
  });

  it('rate limits anonymous exact lookups and returns resolver failures as unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => result([], { Status: 2 })),
    );
    const request = new Request(origin + '/api/for-sale?domain=' + domain);
    const response = await worker.fetch(request, env);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      domain,
      status: 'unavailable',
    });
    const limit = await worker.fetch(request, {
      SCAN_LIMIT: { limit: async () => ({ success: false }) },
    });
    expect(limit.status).toBe(429);
  });
});

it('keeps HTTP seller evidence as text on both reports', async () => {
  const calls: URL[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url);
    if (url.hostname === 'cloudflare-dns.com') {
      if (url.searchParams.get('type') === 'A')
        return Response.json({
          Status: 0,
          Answer: [{ type: 1, data: '8.8.4.4' }],
        });
      if (url.searchParams.get('name') === name)
        return result(['"v=FORSALE1;furi=http://seller.example.com/old"']);
      return Response.json({ Status: 0, Answer: [] });
    }
    return new Response('', { status: 404 });
  });
  const r = await worker.fetch(
    new Request('https://scan.example.com/listing-check?domain=' + domain),
    env,
  );
  const html = await r.text();
  expect(html).toContain('http://seller.example.com/old');
  expect(html).not.toContain('href="http://seller.example.com/old"');
  const { saleVisibility } = await import('./sale-visibility');
  const dns = await readSaleSignal(domain);
  const visibility = saleVisibility({ dns, hosted: null, aliases: [] }, null);
  expect(visibility.destinations[0]?.href).toBeUndefined();
  expect(calls.every((x) => x.protocol === 'https:')).toBe(true);
  expect(calls.some((x) => x.hostname === domain)).toBe(true);
  expect(calls.length > 2).toBe(true);
});
