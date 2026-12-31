import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import {
  afterAll,
  beforeAll,
  beforeEach,
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import { sha256Hex } from '../shared/sha256';
import scanner from './worker';

let mf: Miniflare;
let db: Awaited<ReturnType<Miniflare['getD1Database']>>;
// Pin the D1 clock for seeded limits so a minute boundary cannot reset a
// counter between fixture insertion and a concurrent reservation.
const fixedMinuteDb = {
  prepare(sql: string) {
    return db.prepare(sql.replaceAll('unixepoch()', "unixepoch('2026-01-01')"));
  },
};
const origin = 'https://scan.domains.domains';
const limit = { limit: async () => ({ success: true }) };
const fixture = vi.fn<typeof fetch>(async (input) => {
  const url = new URL(String(input));
  if (url.hostname === 'cloudflare-dns.com')
    return Response.json({
      Status: 0,
      Answer:
        url.searchParams.get('type') === 'A'
          ? [{ type: 1, data: '8.8.4.4' }]
          : [],
    });
  if (url.hostname === 'www.godaddy.com')
    return new Response(null, { status: 503 });
  if (url.hostname === 'entry.example')
    return Response.redirect('https://other.limited.example/check', 302);
  return new Response(null, { status: 404 });
});
beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      script: 'export default {fetch(){return new Response("fixture")}}',
      d1Databases: ['DB'],
    }),
  );
  db = await mf.getD1Database('DB');
  const dir = 'hosted/marketplace-verification-migrations/';
  for (const file of readdirSync(dir).sort())
    await db.exec(
      readFileSync(dir + file, 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
});
afterAll(async () => mf?.dispose());
beforeEach(async () => {
  vi.stubGlobal('fetch', fixture);
  fixture.mockClear();
  await db.exec('DELETE FROM scanner_budget');
});
afterEach(() => vi.unstubAllGlobals());

const req = (path: string, i = 0, body?: string) =>
  new Request(origin + path, {
    headers: { Origin: origin, 'cf-connecting-ip': '198.51.100.' + i },
    ...(body ? { method: 'POST', body } : {}),
  });
const scan = (request: Request) =>
  scanner.fetch(request, {
    SCAN_LIMIT: limit,
    MARKET_BROWSER_DB: fixedMinuteDb,
  });
const sale = '/api/for-sale?domain=';
async function fill(key: string, count: number) {
  await fixedMinuteDb
    .prepare(
      'INSERT OR REPLACE INTO scanner_budget(minute,scope,attempts) VALUES(unixepoch()/60,?,?)',
    )
    .bind(key, count)
    .run();
}

it('stops distributed subdomain lookups at six submissions per registrable target', async () => {
  const requests = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      scan(req(sale + i + '.target.co.uk', i)),
    ),
  );
  expect(requests.filter((r) => r.status === 429)).toHaveLength(6);
  expect(fixture).toHaveBeenCalledTimes(6);
  expect((await scan(req(sale + 'other.co.uk'))).status).toBe(200);
});
it('shares a global limit across all routes and suppresses browser fallbacks', async () => {
  await fill('*', 600);
  const quickAction = vi.fn();
  for (const request of [
    req(sale + 'one.example'),
    req('/?domain=two.example'),
    req('/listing-check?domain=three.example'),
    req('/verify', 0, 'domain=four.example'),
    req('/', 0, 'domain=five.example'),
    req(
      '/api/scan',
      0,
      JSON.stringify({ domains: ['six.example', 'seven.example'] }),
    ),
    req(
      '/api/readiness/sitemap',
      0,
      'site=https://eight.example&urls=https://eight.example/page',
    ),
  ]) {
    expect(
      (
        await scanner.fetch(request, {
          SCAN_LIMIT: limit,
          MARKET_BROWSER_DB: fixedMinuteDb,
          MARKET_BROWSER: { quickAction },
        })
      ).status,
    ).toBe(429);
  }
  expect(quickAction).not.toHaveBeenCalled();
  expect(fixture).not.toHaveBeenCalled();
});

it('reserves every submitted target before any batch probe, then charges each outbound request', async () => {
  await fill('scan:' + (await sha256Hex('limited.example')), 6);
  const blocked = await scan(
    req(
      '/api/scan',
      0,
      JSON.stringify({ domains: ['first.example', 'second.limited.example'] }),
    ),
  );
  expect(blocked.status).toBe(429);
  expect(fixture).not.toHaveBeenCalled();
  await fill('*', 597);
  const partial = await scan(
    req('/api/scan', 0, JSON.stringify({ domains: ['third.example'] })),
  );
  expect(partial.status).toBe(429);
  expect(fixture.mock.calls.length).toBeLessThanOrEqual(2);
  expect(
    await db
      .prepare("SELECT attempts FROM scanner_budget WHERE scope='*'")
      .first('attempts'),
  ).toBe(600);
});
it('reserves redirect targets before resolving or contacting them', async () => {
  await fill('probe:' + (await sha256Hex('limited.example')), 120);
  const result = await scan(req('/listing-check?domain=entry.example'));
  expect(result.status).toBe(429);
  expect(
    fixture.mock.calls.map(([url]) => String(url)).join(' '),
  ).not.toContain('limited.example');
});
it('fails closed on absent storage without disabling static pages', async () => {
  const env = { SCAN_LIMIT: limit };
  expect((await scanner.fetch(req('/'), env)).status).toBe(200);
  expect((await scanner.fetch(req(sale + 'fixture.example'), env)).status).toBe(
    503,
  );
  expect(fixture).not.toHaveBeenCalled();
});

it('denies a failed reservation and never presents the failure as negative evidence', async () => {
  const failed = {
    prepare() {
      throw Error('local D1 unavailable');
    },
  };
  const result = await scanner.fetch(req('/?domain=fixture.example'), {
    SCAN_LIMIT: limit,
    MARKET_BROWSER_DB: failed,
  });
  expect(result.status).toBe(503);
  expect(fixture).not.toHaveBeenCalled();
});

it('meters browser work before gateway navigation during a marketplace fallback', async () => {
  await fill('probe:' + (await sha256Hex('afternic.com')), 120);
  const quickAction = vi.fn(async () => new Response(null, { status: 503 }));
  const result = await scanner.fetch(req('/?domain=fixture.example'), {
    SCAN_LIMIT: limit,
    MARKET_BROWSER_DB: fixedMinuteDb,
    MARKET_BROWSER: { quickAction },
  });
  expect(result.status).toBe(429);
  expect(
    await db.prepare('SELECT attempts FROM marketplace_browser_budget').first(),
  ).toBeNull();
  expect(quickAction).not.toHaveBeenCalledWith(
    'scrape',
    expect.objectContaining({ url: expect.stringContaining('afternic.com') }),
  );
});

it('retires old counters and records only hashed targets', async () => {
  await fixedMinuteDb
    .prepare("INSERT INTO scanner_budget VALUES(unixepoch()/60-2,'*',1)")
    .run();
  expect((await scan(req(sale + 'fixture.example'))).status).toBe(200);
  const rows = await db.prepare('SELECT * FROM scanner_budget').all();
  expect(rows.results).toHaveLength(3);
  expect(JSON.stringify(rows.results)).not.toContain('fixture.example');
});

it('does not overspend the last global slots across unrelated targets', async () => {
  await fill('*', 596);
  const results = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      scan(req(sale + 'distinct' + i + '.example', i)),
    ),
  );
  expect(results.filter((r) => r.status === 429).length).toBeGreaterThanOrEqual(
    8,
  );
  expect(fixture.mock.calls.length).toBeLessThanOrEqual(2);
  expect(
    await db
      .prepare("SELECT attempts FROM scanner_budget WHERE scope='*'")
      .first('attempts'),
  ).toBe(600);
});
