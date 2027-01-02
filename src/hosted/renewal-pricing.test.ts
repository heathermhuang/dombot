import { recordQuoteAlerts, quoteMessage, watchDeadline } from './quote-alerts';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readdirSync, readFileSync } from 'node:fs';
import { continueRenewalPricing, reservePricingStep } from './renewal-pricing';
import { Accounts } from './accounts';
import { verifyGatewayRequest } from '../shared/gateway-proof';

const id = '11111111-1111-4111-8111-111111111111';
const key = 'synthetic-pricing-key-'.repeat(3);
let mf: Miniflare, db: D1Database, env: HostedEnv;
let pending = 100,
  nextAt = 0,
  paused = false,
  failStep = false;
const fetch = vi.fn(async (request: Request) => {
  const proof = await verifyGatewayRequest(key, id, request);
  expect(proof?.owner).toBeNull();
  expect(new URL(request.url).pathname).toBe(
    '/platform-internal/renewal-pricing',
  );
  const { step } = (await request.json()) as { step: boolean };
  if (step && failStep) throw Error('ambiguous connection loss');
  if (step) pending--;
  return Response.json({
    remaining: pending,
    failed: 0,
    ...(nextAt ? { nextAt } : {}),
    ...(paused ? { paused: true } : {}),
  });
});
beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default {fetch(){return new Response("ok")}}',
      d1Databases: { CONTROL_DB: 'renewal-continuation-test' },
    }),
  );
  db = (await mf.getD1Database('CONTROL_DB')) as unknown as D1Database;
  for (const file of readdirSync('hosted/migrations')
    .filter((f) => f.endsWith('.sql'))
    .sort())
    await db.exec(
      readFileSync('hosted/migrations/' + file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/--[^\n]*/g, '')
        .replace(/\n/g, ' '),
    );
  await db
    .prepare('INSERT INTO workspaces(id,label) VALUES(?,?)')
    .bind(id, 'Synthetic pricing')
    .run();
  await db
    .prepare(
      'INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,?,?)',
    )
    .bind('synthetic-owner', 'pricing@example.test', id, 'unused', Date.now())
    .run();
}, 30000);
afterAll(async () => {
  await mf?.dispose();
});
beforeEach(async () => {
  vi.useRealTimers();
  pending = 100;
  nextAt = 0;
  paused = false;
  failStep = false;
  fetch.mockClear();
  await db.batch(
    [
      'renewal_pricing_checks',
      'rate_limits',
      'sync_monitor_accounts',
      'pending_workspaces',
    ].map((t) => db.prepare('DELETE FROM ' + t)),
  );
  await db.prepare('UPDATE workspaces SET enabled=1').run();
  await db
    .prepare(
      'INSERT INTO sync_monitor_accounts(workspace_id,account_id,seq,last_good_at) VALUES(?,?,?,?)',
    )
    .bind(id, 'dynadot', 1, Date.now())
    .run();
  env = {
    CONTROL_DB: db,
    AUTH_PEPPER: 'synthetic-pepper',
    GATEWAY_KEYS: JSON.stringify({ [id]: key }),
    WORKSPACES: JSON.stringify([
      { id, binding: 'WORKSPACE_0', label: 'Synthetic pricing' },
    ]),
    RENEWAL_PRICING_ENABLED: 'true',
    WORKSPACE_0: { fetch },
  } as unknown as HostedEnv;
});
it('continues without a browser and shares the existing 15-step quota with it', async () => {
  expect(await reservePricingStep(env, id)).toBe(true); // competing browser step
  await continueRenewalPricing(env);
  expect(pending).toBe(86);
  expect(fetch).toHaveBeenCalledTimes(15); // status + fourteen steps
  expect(await reservePricingStep(env, id)).toBe(false);
  const accounts = new Accounts(db, env.AUTH_PEPPER);
  for (let i = 0; i < 5; i++)
    expect(await accounts.rateLimit(`provider:${id}`, 20)).toBe(true);
  expect(await accounts.rateLimit(`provider:${id}`, 20)).toBe(false);
  const calls = fetch.mock.calls.length;
  await continueRenewalPricing(env);
  expect(fetch).toHaveBeenCalledTimes(calls);
});
it('fences overlapping cron invocations and records actual completion', async () => {
  pending = 4;
  await Promise.all([continueRenewalPricing(env), continueRenewalPricing(env)]);
  expect(pending).toBe(0);
  expect(fetch).toHaveBeenCalledTimes(5);
  expect(
    await db
      .prepare(
        'SELECT outcome,remaining,lease_until FROM renewal_pricing_checks',
      )
      .first(),
  ).toMatchObject({ outcome: 'complete', remaining: 0, lease_until: 0 });
});
it('honors provider cooldowns and operator pauses without spending quota', async () => {
  nextAt = Date.now() + 3600_000;
  await continueRenewalPricing(env);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(
    await db.prepare('SELECT count(*) n FROM rate_limits').first(),
  ).toEqual({ n: 0 });
  await db.prepare('DELETE FROM renewal_pricing_checks').run();
  nextAt = 0;
  paused = true;
  await continueRenewalPricing(env);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(
    await db.prepare('SELECT outcome FROM renewal_pricing_checks').first(),
  ).toEqual({ outcome: 'paused' });
});
it('does not replay an uncertain step or report an unavailable result as complete', async () => {
  failStep = true;
  await continueRenewalPricing(env);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(
    await db.prepare('SELECT outcome FROM renewal_pricing_checks').first(),
  ).toEqual({ outcome: 'unavailable' });
  await continueRenewalPricing(env);
  expect(fetch).toHaveBeenCalledTimes(2);
});
it('does not visit unobserved empty, disabled, pending, or feature-disabled portfolios', async () => {
  env.RENEWAL_PRICING_ENABLED = 'false';
  await continueRenewalPricing(env);
  env.RENEWAL_PRICING_ENABLED = 'true';
  await db.prepare('DELETE FROM sync_monitor_accounts').run();
  await continueRenewalPricing(env);
  await db
    .prepare(
      'INSERT INTO sync_monitor_accounts(workspace_id,account_id,seq) VALUES(?,?,?)',
    )
    .bind(id, 'dynadot', 1)
    .run();
  await db.prepare('UPDATE workspaces SET enabled=0').run();
  await continueRenewalPricing(env);
  await db.prepare('UPDATE workspaces SET enabled=1').run();
  env.ON_DEMAND_ENABLED = 'true';
  await db
    .prepare(
      'INSERT INTO pending_workspaces(workspace_id,created_at) VALUES(?,?)',
    )
    .bind(id, Date.now())
    .run();
  await continueRenewalPricing(env);
  expect(fetch).not.toHaveBeenCalled();
});
it('restricts both new and existing pricing checkpoints to the configured portfolios', async () => {
  const excluded = '22222222-2222-4222-8222-222222222222';
  const unenrolled = '33333333-3333-4333-8333-333333333333';
  for (const other of [excluded, unenrolled]) {
    await db.batch([
      db
        .prepare('INSERT INTO workspaces(id,label) VALUES(?,?)')
        .bind(other, 'Excluded'),
      db
        .prepare(
          'INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,?,?)',
        )
        .bind(other, `${other}@example.test`, other, 'unused', Date.now()),
      db
        .prepare(
          'INSERT INTO sync_monitor_accounts(workspace_id,account_id,seq) VALUES(?,?,?)',
        )
        .bind(other, 'dynadot', 1),
    ]);
  }
  try {
    await db
      .prepare('INSERT INTO renewal_pricing_checks(workspace_id) VALUES(?)')
      .bind(excluded)
      .run();
    env.RENEWAL_PRICING_WORKSPACES = '[]';
    await continueRenewalPricing(env);
    expect(fetch).not.toHaveBeenCalled();
    env.RENEWAL_PRICING_WORKSPACES = JSON.stringify([id]);
    pending = 1;
    await continueRenewalPricing(env);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      (
        await db
          .prepare(
            'SELECT workspace_id,outcome FROM renewal_pricing_checks ORDER BY workspace_id',
          )
          .all()
      ).results,
    ).toEqual([
      { workspace_id: id, outcome: 'complete' },
      { workspace_id: excluded, outcome: 'pending' },
    ]);
  } finally {
    for (const table of [
      'sync_monitor_accounts',
      'renewal_pricing_checks',
      'users',
      'workspaces',
    ]) {
      const key =
        table === 'workspaces' || table === 'users' ? 'id' : 'workspace_id';
      await db
        .prepare(`DELETE FROM ${table} WHERE ${key} IN (?,?)`)
        .bind(excluded, unenrolled)
        .run();
    }
  }
});
it('notices a new successful inventory before a completed checkpoint is due', async () => {
  pending = 0;
  await continueRenewalPricing(env);
  await db
    .prepare('UPDATE sync_monitor_accounts SET last_good_at=last_good_at+1000')
    .run();
  pending = 1;
  await continueRenewalPricing(env);
  expect(pending).toBe(0);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('runs a bounded enrollment even with an empty standard queue and records unsupported separately', async () => {
  const now = Date.now();
  const watch = {
    due: true,
    oldest: now - 20 * 3600000,
    checked: 0,
    unsupported: 0,
    errors: 0,
    next: 0,
    changes: [],
  };
  fetch
    .mockResolvedValueOnce(Response.json({ remaining: 0, failed: 0, watch }))
    .mockResolvedValueOnce(
      Response.json({
        remaining: 0,
        failed: 0,
        watch: { ...watch, checked: 5, unsupported: 5 },
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        remaining: 0,
        failed: 0,
        watch: {
          ...watch,
          total: 7,
          checked: 7,
          unsupported: 7,
          due: false,
          next: now + 12 * 3600000,
        },
      }),
    );
  await continueRenewalPricing(env);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(
    await db
      .prepare('SELECT outcome,failed,remaining FROM renewal_pricing_checks')
      .first(),
  ).toEqual({ outcome: 'unsupported', failed: 0, remaining: 0 });
});
it('protects price changes and sends one private notice per incident transition', async () => {
  const now = Date.now(),
    hour = 3600000;
  const watch = {
    due: false,
    oldest: now,
    total: 7,
    checked: 7,
    unsupported: 7,
    errors: 0,
    next: now + 12 * hour,
    changes: [{ domain: 'private.app', at: now, before: 1530, after: 1620 }],
  };
  const configured = {
    ...env,
    AUTH_PEPPER: 'x'.repeat(36),
    OPS_TELEGRAM_QUEUE: {},
  } as HostedEnv;
  for (const n of [0, 1, 24, 25, 48, 49, 720, 721, 2160, 2161])
    await recordQuoteAlerts(configured, id, watch, now + n * hour);
  await recordQuoteAlerts(
    configured,
    id,
    { ...watch, nearExpiry: true },
    now + 2162 * hour,
  );
  await recordQuoteAlerts(
    configured,
    id,
    { ...watch, oldest: now + 2163 * hour, unsupported: 0 },
    now + 2163 * hour,
  );
  const notices = (
    await db
      .prepare(
        "SELECT id,kind,detail FROM ops_telegram_events WHERE kind LIKE 'quote-%' ORDER BY at",
      )
      .all<{ id: string; kind: string; detail: string }>()
  ).results;
  expect(
    notices
      .filter((x) => x.kind === 'quote-health')
      .map((x) => x.detail.split(' ')[0]),
  ).toEqual(['The', 'Older', 'Verify', 'Check', 'All']);
  const changes = notices.filter((x) => x.kind === 'quote-change');
  expect(changes).toHaveLength(1);
  expect(changes[0].detail).not.toContain('private.app');
  const message = await quoteMessage(configured, changes[0]);
  expect(message).toContain('renewal quote changed');
  expect(message).not.toMatch(/private\.app|USD|15\.30|16\.20/);
  expect(watchDeadline(watch, now + 720 * hour - 100)).toEqual(
    now + 720 * hour,
  );
});

it('continues pricing for a monitored non-Dynadot account but never an empty portfolio', async () => {
  await db.prepare('DELETE FROM sync_monitor_accounts').run();
  await db
    .prepare(
      'INSERT INTO sync_monitor_checks(workspace_id,checked_at,probe_json) VALUES(?,?,?)',
    )
    .bind(
      id,
      Date.now(),
      JSON.stringify({ inventory: { enabled: 0, oldest: null } }),
    )
    .run();
  await continueRenewalPricing(env);
  expect(fetch).not.toHaveBeenCalled();
  await db
    .prepare('UPDATE sync_monitor_checks SET probe_json=?')
    .bind(JSON.stringify({ inventory: { enabled: 1, oldest: Date.now() } }))
    .run();
  pending = 1;
  await continueRenewalPricing(env);
  expect(pending).toBe(0);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('summarizes due dashboard fees and conflicts across registrars without exposing names or repeating an alert', async () => {
  const { notifyRenewalReview } = await import('./quote-alerts');
  const { summarizeRenewals } = await import('./renewal-review-summary');
  const now = Date.now(),
    day = 86400000;
  const rows = ['gandi', 'namecheap', 'dynadot', 'godaddy'].map(
    (registrar, i) => ({
      domainName: 'test' + i + '.org',
      registrar,
      expirationDate: new Date(now + (i === 0 ? 5 : 60) * day),
    }),
  );
  const prices = Object.fromEntries(
    rows.map((r, i) => [
      r.registrar + ':' + r.domainName,
      {
        source: i === 3 ? 'api' : 'snapshot',
        renewal: 15,
        currency: 'USD',
        domain: r.domainName,
        registrar: r.registrar,
        conflict: i === 3,
        observedAt: now - [8, 31, 95, 1][i] * day,
      },
    ]),
  );
  const data = summarizeRenewals(
    rows as Parameters<typeof summarizeRenewals>[0],
    prices as Parameters<typeof summarizeRenewals>[1],
    now,
  );
  expect(data).toEqual({ near: 1, older: 1, expired: 1, conflicts: 1 });
  const configured = { ...env, OPS_TELEGRAM_QUEUE: {} } as HostedEnv;
  await db
    .prepare('INSERT OR IGNORE INTO ops_telegram_settings(id) VALUES(1)')
    .run();
  await notifyRenewalReview(configured, id, data, now);
  await notifyRenewalReview(configured, id, data, now + 1);
  await notifyRenewalReview(
    configured,
    id,
    { near: 0, older: 0, expired: 0, conflicts: 0 },
    now + 2,
  );
  const events = (
    await db
      .prepare(
        "SELECT detail FROM ops_telegram_events WHERE kind='evidence-review' ORDER BY at",
      )
      .all()
  ).results;
  expect(events).toHaveLength(2);
  expect(JSON.stringify(events)).not.toContain('.org');
  expect(events[1].detail).toBe('Review cleared');
});
