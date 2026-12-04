import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSaleSignal, saleSignalDomain } from './sale-signal';
import worker from './worker';

const origin = 'https://scan.domains.domains';
const domain = 'test.example.com';
const name = '_for-sale.' + domain;
const env = { SCAN_LIMIT: { limit: async () => ({ success: true }) } };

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
  it('shows the DNS and hosted prices separately and reports conflicting values', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input));
        if (url.hostname === 'cloudflare-dns.com')
          return result([
            '"v=FORSALE1;furi=https://domains.domains/test.example.com"',
            '"v=FORSALE1;fval=USD1200"',
          ]);
        expect(url.href).toBe(
          'https://domains.domains/api/agent/listings/' + domain,
        );
        return Response.json({
          domain,
          forSale: true,
          availability: 'published',
          urls: { listing: 'https://domains.domains/' + domain },
          askingPrice: { currency: 'USD', amount: '1600' },
        });
      }),
    );
    const response = await worker.fetch(
      new Request(origin + '/?domain=' + domain),
      env,
    );
    const html = await response.text();
    expect(html).toContain('Sale signal found');
    expect(html).toContain('Asking price in public DNS · USD 1200');
    expect(html).toContain('Asking price on Domains.Domains · USD 1600');
    expect(html).toContain('Different asking prices are published.');
    expect(html).toContain('Open seller page');
    expect(response.headers.get('x-robots-tag')).toContain('noindex');
  });

  it('prefills owner verification and checks the expected URL without fetching it', async () => {
    const expected = 'https://domains.domains/' + domain;
    const send = vi.fn<typeof fetch>(async () =>
      result([
        '"v=FORSALE1;furi=https://example.com/sale"',
        '"v=FORSALE1;furi=' + expected + '"',
        '"v=FORSALE1;fval=USD200"',
      ]),
    );
    vi.stubGlobal('fetch', send);
    const landing = await worker.fetch(
      new Request(origin + '/verify?domain=' + domain),
      env,
    );
    expect(await landing.text()).toContain('v=FORSALE1;furi=' + expected);
    expect(send).not.toHaveBeenCalled();
    const request = (listing: string) =>
      new Request(origin + '/verify', {
        method: 'POST',
        headers: { Origin: origin },
        body: new URLSearchParams({ domain, listing }),
      });
    const match = await worker.fetch(request(expected), env);
    expect(await match.text()).toContain('Record matches your listing');
    const mismatch = await worker.fetch(
      request('https://other.example.com/list'),
      env,
    );
    expect(await mismatch.text()).toContain('Record points somewhere else');
    expect(
      send.mock.calls.every(
        ([input]) => new URL(String(input)).hostname === 'cloudflare-dns.com',
      ),
    ).toBe(true);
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
