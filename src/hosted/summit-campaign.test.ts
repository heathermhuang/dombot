import { afterAll, beforeAll, expect, it, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { summitRoutes, summitReturn } from './summit-campaign';
import { tokenHash } from './crypto';

afterEach(() => vi.restoreAllMocks());
const origin = 'https://domains.domains';
const app = summitRoutes();
let mf: Miniflare, db: D1Database, env: HostedEnv;
const token = 'a'.repeat(64);
const get = (path: string, init?: RequestInit) =>
  app.fetch(new Request(origin + path, init), env);
const claim = (headers: Record<string, string> = {}) =>
  get('/summit/redeem/banner', {
    method: 'POST',
    headers: { origin, cookie: '__Host-dd_session=' + token, ...headers },
  });
beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      script: 'export default {fetch(){return new Response("ok")}}',
      d1Databases: { DB: 'summit' },
    }),
  );
  db = (await mf.getD1Database('DB')) as unknown as D1Database;
  env = { CONTROL_DB: db, AUTH_PEPPER: 'summit-test-only' } as HostedEnv;
  for (const m of [
    '0001_control',
    '0003_lifecycle',
    '0005_passwordless_passkeys',
    '0006_sales_delivery',
    '0036_summit_offer',
  ]) {
    await db.exec(
      readFileSync('hosted/migrations/' + m + '.sql', 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
  }
  await db.exec(
    "INSERT INTO workspaces(id,label) VALUES('w','Test'); INSERT INTO users VALUES('u','a@example.test','w','unused',1)",
  );
  await db
    .prepare(
      'INSERT INTO sessions(token_hash,user_id,expires_at,auth_method) VALUES(?,?,?,?)',
    )
    .bind(
      await tokenHash(token),
      'u',
      Date.parse('2035-01-01T00:00:00Z'),
      'email',
    )
    .run();
});
afterAll(async () => {
  await mf?.dispose();
});
it('counts tagged landing GETs, honors opt-outs, and rejects claims until Bangkok midnight on December 5', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-04T16:59:59.999Z'));
  expect(await (await get('/summit?via=banner')).text()).toContain(
    'Claims open December 5.',
  );
  await get('/summit?via=banner', { headers: { DNT: '1' } });
  await get('/summit?via=banner', { headers: { 'Sec-GPC': '1' } });
  await get('/summit?via=banner', { method: 'HEAD' });
  expect(
    await db
      .prepare('SELECT sum(visits) FROM summit_daily_activity')
      .first('sum(visits)'),
  ).toBe(1);
  expect((await claim()).status).toBe(409);
});
it('returns to the attributed claim after auth, grants once, and preserves the receipt after closure', async () => {
  const clock = vi
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse('2026-12-04T17:00:00.000Z'));
  expect(await (await get('/summit?via=banner')).text()).toContain(
    '/summit/redeem/banner',
  );
  const login = await get('/summit/redeem/banner');
  expect(login.headers.get('Location')).toBe(
    '/login?next=%2Fsummit%2Fredeem%2Fbanner',
  );
  const offerPage = await (await get('/summit?via=flyer')).text();
  expect(offerPage).toContain('/summit/redeem/flyer');
  expect(offerPage).toContain(
    'href="https://scan.domains.domains/listing-check"',
  );
  expect(offerPage).toContain(
    'href="https://scan.domains.domains/listing-check?domain=bangkok.vc"',
  );
  expect(offerPage).not.toContain('data-demo-controls hidden');
  expect(summitReturn('/summit/redeem/banner')).toBe(true);
  expect(summitReturn('/summit/redeem/banner?next=bad')).toBe(false);
  expect((await claim({ origin: 'https://other.test' })).status).toBe(403);
  const attempts = await Promise.all([claim(), claim()]);
  expect(attempts.map((r) => r.status)).toEqual([303, 303]);
  expect(
    await db
      .prepare('SELECT count(*) FROM summit_lifetime_access')
      .first('count(*)'),
  ).toBe(1);
  expect(
    await db
      .prepare('SELECT source FROM summit_lifetime_access')
      .first('source'),
  ).toBe('banner');
  clock.mockReturnValue(Date.parse('2026-12-31T16:59:59.999Z'));
  expect(await (await get('/summit')).text()).toContain(
    'Claim lifetime access',
  );
  clock.mockReturnValue(Date.parse('2026-12-31T17:00:00.000Z'));
  expect(await (await get('/summit')).text()).toContain(
    'claim window has closed',
  );
  const closed = await (await get('/summit')).text();
  expect(closed).toContain('Check the domain you brought to');
  expect(closed).not.toContain('href="/summit/redeem/');
  expect(closed).toContain('href="/app"');
  const confirmed = await get('/summit/redeem/direct', {
    headers: { cookie: '__Host-dd_session=' + token },
  });
  const receipt = await confirmed.text();
  expect(receipt).toContain('Your lifetime access is active');
  expect(receipt).toContain('href="/account/setup">Set up your portfolio');
});
