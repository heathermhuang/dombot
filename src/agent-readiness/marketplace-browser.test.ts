import { readFileSync } from 'node:fs';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  marketplaceBrowser,
  type MarketplaceScrapeOptions,
} from './marketplace-browser';
import { verifyMarketplaceListings } from './marketplace-listings';

const domain = 'transac.si';
const today = new Date().toISOString().slice(0, 10);
const ddl = readFileSync(
  'hosted/marketplace-verification-migrations/0001_initial.sql',
  'utf8',
);
let miniflare: Miniflare;
let database: Awaited<ReturnType<Miniflare['getD1Database']>>;

beforeAll(async () => {
  miniflare = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      script: 'export default {fetch:()=>new Response("fixture")}',
      d1Databases: ['DB'],
    }),
  );
  database = await miniflare.getD1Database('DB');
  await database.exec(ddl.replace(/\n/g, ' '));
});
afterAll(async () => miniflare?.dispose());
beforeEach(async () => {
  await database.exec(
    'DELETE FROM marketplace_browser_budget; DELETE FROM marketplace_browser_offers;',
  );
});

const browserFixture = (head = domain, checkout = domain, shown = true) => {
  const quickAction = vi.fn(
    async (action: string, options: MarketplaceScrapeOptions) => {
      expect(action).toBe('scrape');
      expect(options.allowRequestPattern?.length).toBeGreaterThan(0);
      expect(options).not.toHaveProperty('cookies');
      expect(options).not.toHaveProperty('authenticate');
      const isSedo = new URL(options.url).hostname === 'sedo.com';
      const texts = isSedo
        ? [
            JSON.stringify({
              nameAce: head,
              domainType: 'domain',
              domainPriceType: 'buynow',
              buynow: {
                priceOptions: { price: 399900, currency: { name: 'usd' } },
              },
            }),
          ]
        : [head, 'Buy now\n$3,999\nUSD', 'Buy now'];
      return Response.json({
        success: true,
        result: options.elements.map(({ selector }, index) => ({
          selector,
          results: [
            {
              width: 48,
              height: !shown && (isSedo || index === 2) ? 0 : 32,
              text: texts[index],
              attributes:
                index === 2 && !isSedo
                  ? [
                      {
                        name: 'href',
                        value:
                          'https://checkoutlink.godaddy.com/lander/' + checkout,
                      },
                    ]
                  : [],
            },
          ],
        })),
      });
    },
  );
  return { quickAction };
};

describe('bounded browser offer verification', () => {
  it('checks both exact official buyer pages and reuses only a fresh verified result', async () => {
    const browser = browserFixture();
    const check = marketplaceBrowser(browser, database)!;
    for (const market of ['Sedo', 'GoDaddy / Afternic'] as const)
      expect(await check(market, domain)).toMatchObject({
        price: { currency: 'USD', amount: '3999' },
        checkedAt: expect.any(String),
      });
    expect(
      browser.quickAction.mock.calls.map(([, options]) => options.url),
    ).toEqual([
      'https://sedo.com/api/domain-details/information/transac.si',
      'https://www.afternic.com/domain/transac.si',
    ]);
    expect(await check('Sedo', domain)).toMatchObject({ status: 'active' });
    expect(browser.quickAction).toHaveBeenCalledTimes(2);
    await database
      .prepare('UPDATE marketplace_browser_offers SET checked_at = 0')
      .run();
    expect(await check('Sedo', domain)).toMatchObject({
      status: 'active',
      price: { currency: 'USD', amount: '3999' },
    });
    expect(browser.quickAction).toHaveBeenCalledTimes(3);
  });

  it('requires the exact displayed domain and visible, matching buyer controls', async () => {
    expect(
      await marketplaceBrowser(browserFixture('another.si'), database)!(
        'Sedo',
        domain,
      ),
    ).toBeNull();
    expect(
      await marketplaceBrowser(browserFixture(domain, 'another.si'), database)!(
        'GoDaddy / Afternic',
        domain,
      ),
    ).toBeNull();
    expect(
      await marketplaceBrowser(
        browserFixture(domain, domain, false),
        database,
      )!('Sedo', domain),
    ).toBeNull();
  });

  it('reserves a single remaining global slot when multiple scanners arrive together', async () => {
    await database
      .prepare(
        'INSERT INTO marketplace_browser_budget (day, attempts) VALUES (?, 35)',
      )
      .bind(today)
      .run();
    const browser = browserFixture();
    const check = marketplaceBrowser(browser, database)!;
    const values = await Promise.all([
      check('Sedo', domain),
      check('GoDaddy / Afternic', domain),
    ]);
    expect(values.filter(Boolean)).toHaveLength(1);
    expect(browser.quickAction).toHaveBeenCalledOnce();
  });

  it('uses the browser for an unavailable direct response and retains clear provider evidence', async () => {
    const send = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.hostname === 'cloudflare-dns.com')
        return Response.json({
          Status: 0,
          Answer:
            url.searchParams.get('type') === 'A'
              ? [{ type: 1, data: '8.8.4.4' }]
              : [],
        });
      return new Response(null, { status: 503 });
    });
    const result = await verifyMarketplaceListings(
      domain,
      send,
      marketplaceBrowser(browserFixture(), database),
    );
    expect(result.map((x) => [x.marketplace, x.status, x.detail])).toEqual([
      ['GoDaddy / Afternic', 'active', 'Buyer page verified in browser'],
      ['Sedo', 'active', 'Buyer page verified in browser'],
    ]);
  });

  it.each([
    { upstream: 404, exactUrl: true, bodyStatus: 404, expected: 'not-shown' },
    { upstream: 503, exactUrl: true, bodyStatus: 404, expected: 'unverified' },
    { upstream: 404, exactUrl: false, bodyStatus: 404, expected: 'unverified' },
    { upstream: 404, exactUrl: true, bodyStatus: 503, expected: 'unverified' },
  ])(
    'uses only the exact Sedo listing response for a confirmed miss ($upstream, $exactUrl, $bodyStatus)',
    async ({ upstream, exactUrl, bodyStatus, expected }) => {
      const domain = 'ontn.com';
      const browser = {
        quickAction: vi.fn(
          async (_kind: string, options: MarketplaceScrapeOptions) => {
            const url = new URL(options.url);
            if (url.hostname !== 'sedo.com')
              return new Response(null, { status: 503 });
            return Response.json({
              success: true,
              meta: {
                status: upstream,
                finalUrl: exactUrl
                  ? url.href
                  : 'https://sedo.com/brokerage?domain=ontn.com',
              },
              result: [
                {
                  selector: 'pre',
                  results: [
                    {
                      width: 400,
                      height: 40,
                      text: JSON.stringify({
                        status: bodyStatus,
                        detail: 'Not Found',
                      }),
                    },
                  ],
                },
              ],
            });
          },
        ),
      };
      const send = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input));
        if (url.hostname === 'cloudflare-dns.com')
          return Response.json({
            Status: 0,
            Answer:
              url.searchParams.get('type') === 'A'
                ? [{ type: 1, data: '8.8.4.4' }]
                : [],
          });
        return new Response(null, { status: 503 });
      });
      const result = await verifyMarketplaceListings(
        domain,
        send,
        marketplaceBrowser(browser, database),
      );
      expect(
        result.find(({ marketplace }) => marketplace === 'Sedo'),
      ).toMatchObject({
        status: expected,
        detail:
          expected === 'not-shown'
            ? 'Sedo listing endpoint returned HTTP 404 in browser'
            : 'The listing check returned HTTP 503',
      });
    },
  );
});
