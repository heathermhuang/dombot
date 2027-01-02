import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readdirSync, readFileSync } from 'node:fs';
import {
  deliverSyncAlerts,
  ingestSyncEvent,
  monitorDynadotSync,
} from './sync-monitor';
import type { SyncEvent } from '../shared/sync-monitor';
const SYNC_ALERT_RECIPIENT = 'admin@fixture.example';
let mf: Miniflare, db: D1Database, env: HostedEnv;
const workspace = '11111111-1111-4111-8111-111111111111';
const send = vi.fn(async (message: EmailMessageBuilder) => {
  void message;
  return { messageId: 'synthetic-accepted' };
});
const fetch = vi.fn();
const event = (
  seq: number,
  ok = false,
  code: SyncEvent['code'] = 'queue_timeout',
): SyncEvent => ({
  id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
  seq,
  accountId: 'dynadot',
  trigger: 'scheduled',
  at: Date.now() + seq,
  startedAt: Date.now() - 2000,
  durationMs: 2000,
  ok,
  lastGoodAt: ok ? Date.now() : null,
  domains: 3,
  route: 'managed',
  code: ok ? 'none' : code,
  httpStatus: null,
  engine: '1.5.2-hosted.14',
  source: 'a'.repeat(64),
});
beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default {fetch(){return new Response("ok")}}',
      d1Databases: { CONTROL_DB: 'monitor-test' },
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
    .bind(workspace, 'Synthetic monitor')
    .run();
  await db
    .prepare(
      'INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,?,?)',
    )
    .bind(
      'admin',
      SYNC_ALERT_RECIPIENT,
      workspace,
      'synthetic-unused',
      Date.now(),
    )
    .run();
}, 30000);
afterAll(async () => {
  await mf?.dispose();
});
beforeEach(async () => {
  for (const table of [
    'sync_monitor_deliveries',
    'sync_monitor_alerts',
    'sync_monitor_events',
    'sync_monitor_accounts',
    'sync_monitor_checks',
  ])
    await db.prepare('DELETE FROM ' + table).run();
  await db
    .prepare(
      'UPDATE sync_monitor_control SET lease_until=0,lease=NULL,completed_at=NULL',
    )
    .run();
  send.mockReset().mockResolvedValue({ messageId: 'synthetic-accepted' });
  fetch.mockReset();
  env = {
    CONTROL_DB: db,
    SYNC_MONITOR_ENABLED: 'true',
    AUTH_PEPPER: 'synthetic',
    EMAIL: { send },
    EMAIL_FROM: 'accounts@mail.domains.domains',
    EMAIL_DELIVERY_VERIFIED: 'true',
    ADMIN_USER_IDS: '["admin"]',
    WORKSPACES: JSON.stringify([
      { id: workspace, binding: 'WORKSPACE_0', label: 'Synthetic' },
    ]),
    GATEWAY_KEYS: JSON.stringify({
      [workspace]: 'synthetic-monitor-key-'.repeat(3),
    }),
    WORKSPACE_0: { fetch },
  } as unknown as HostedEnv;
});
describe('production Dynadot collector and email outbox', () => {
  it('keeps a continuing 429 in one incident across deployments and legacy fingerprints', async () => {
    const first = { ...event(1, false, 'rate_limit'), httpStatus: 429 };
    await ingestSyncEvent(env, workspace, first);
    // Simulate a row written by the previously deployed collector.
    await db
      .prepare('UPDATE sync_monitor_accounts SET fingerprint=?')
      .bind(
        [
          first.code,
          first.httpStatus,
          first.route,
          first.engine,
          first.source,
        ].join(':'),
      )
      .run();
    await deliverSyncAlerts(env);
    for (let seq = 2; seq <= 3; seq++)
      await ingestSyncEvent(env, workspace, {
        ...first,
        ...event(seq, false, 'rate_limit'),
        httpStatus: 429,
        engine: `1.5.2-hosted.${20 + seq}`,
        source: String(seq).repeat(64),
        rateLimit: {
          reason: 'failed_request_ip',
          endpoint: 'inventory',
          format: 'json',
          retryAfterSeconds: 60,
          retryAfterSource: 'fallback',
          circuit: {
            state: 'open',
            reason: 'failed_request_ip',
            scope: 'global',
            probes: seq - 2,
            notBefore: Date.now() + 7200000,
          },
        },
      });
    await db
      .prepare('UPDATE sync_monitor_deliveries SET at=?')
      .bind(Date.now() - 31 * 60_000)
      .run();
    await deliverSyncAlerts(env);
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      await db
        .prepare(
          'SELECT fingerprint,incident_id,failures FROM sync_monitor_accounts',
        )
        .first(),
    ).toMatchObject({
      fingerprint: 'rate_limit:429:managed',
      incident_id: first.id,
      failures: 3,
    });
    expect(
      (await db.prepare('SELECT * FROM sync_monitor_events').all()).results,
    ).toHaveLength(3);
    expect(
      (
        await db
          .prepare("SELECT * FROM sync_monitor_alerts WHERE kind='failure'")
          .all()
      ).results,
    ).toHaveLength(1);
    // A real route/cause change and a failure after recovery remain new incidents.
    await ingestSyncEvent(env, workspace, {
      ...event(4, false, 'rate_limit'),
      httpStatus: 429,
      route: 'custom',
    });
    await ingestSyncEvent(env, workspace, event(5, true));
    await ingestSyncEvent(env, workspace, event(6, false, 'rate_limit'));
    expect(
      (
        await db
          .prepare("SELECT * FROM sync_monitor_alerts WHERE kind='failure'")
          .all()
      ).results,
    ).toHaveLength(3);
  });

  it('retains failure followed by recovery before polling; quiet on unchanged/repeated cause', async () => {
    const a = event(1),
      b = event(2),
      c = event(3, true);
    fetch.mockResolvedValueOnce(
      Response.json({
        diagnostics: {
          revision: crypto.randomUUID(),
          seq: 3,
          prunedThrough: 0,
          events: [a, b, c],
        },
      }),
    );
    await monitorDynadotSync(env);
    expect(
      (
        await db
          .prepare('SELECT kind FROM sync_monitor_alerts ORDER BY at')
          .all<{ kind: string }>()
      ).results.map((r) => r.kind),
    ).toEqual(['failure', 'recovery']);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ to: SYNC_ALERT_RECIPIENT });
    fetch.mockResolvedValueOnce(Response.json({ unchanged: true }));
    await monitorDynadotSync(env);
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      (
        await db
          .prepare('SELECT COUNT(*) n FROM sync_monitor_events')
          .first<{ n: number }>()
      )?.n,
    ).toBe(3);
    await ingestSyncEvent(env, workspace, a);
    await deliverSyncAlerts(env);
    expect(send).toHaveBeenCalledTimes(1);
    await ingestSyncEvent(env, workspace, event(4));
    await deliverSyncAlerts(env);
    expect(send).toHaveBeenCalledTimes(1);
    await ingestSyncEvent(env, workspace, event(5, false, 'tls'));
    await deliverSyncAlerts(env);
    expect(send).toHaveBeenCalledTimes(1);
    await db
      .prepare('UPDATE sync_monitor_deliveries SET at=?')
      .bind(Date.now() - 31 * 60_000)
      .run();
    await deliverSyncAlerts(env);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('records missing diagnostics, recovery and retention gaps without health emails', async () => {
    fetch.mockResolvedValue(new Response('unavailable', { status: 503 }));
    await monitorDynadotSync(env);
    expect(send).not.toHaveBeenCalled();
    await monitorDynadotSync(env);
    expect(send).not.toHaveBeenCalled();
    await monitorDynadotSync(env);
    expect(send).not.toHaveBeenCalled();
    const failure = await db
      .prepare(
        "SELECT diagnostic FROM sync_monitor_alerts WHERE kind='unavailable'",
      )
      .first<{ diagnostic: string }>();
    expect(JSON.parse(failure!.diagnostic)).toMatchObject({
      code: 'observation_http_error',
      phase: 'response',
      httpStatus: 503,
    });
    expect(failure!.diagnostic).not.toContain('unavailable');
    fetch.mockResolvedValue(
      Response.json({
        diagnostics: {
          revision: crypto.randomUUID(),
          seq: 5,
          prunedThrough: 4,
          events: [event(5)],
        },
      }),
    );
    await monitorDynadotSync(env);
    expect(
      (
        await db
          .prepare('SELECT kind FROM sync_monitor_alerts ORDER BY kind')
          .all<{ kind: string }>()
      ).results.map((r) => r.kind),
    ).toEqual(['available', 'failure', 'gap', 'unavailable']);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('claims sends once concurrently, keeps ambiguous delivery, retries at most three times', async () => {
    await ingestSyncEvent(env, workspace, event(1));
    send.mockRejectedValue(new Error('transport timeout'));
    await Promise.all([deliverSyncAlerts(env), deliverSyncAlerts(env)]);
    expect(send).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 3; i++) {
      await db
        .prepare('UPDATE sync_monitor_alerts SET attempted_at=?')
        .bind(Date.now() - 31 * 60_000)
        .run();
      await db
        .prepare('UPDATE sync_monitor_deliveries SET at=?')
        .bind(Date.now() - 31 * 60_000)
        .run();
      await deliverSyncAlerts(env);
    }
    expect(send).toHaveBeenCalledTimes(3);
    expect(
      await db
        .prepare('SELECT status,attempts FROM sync_monitor_alerts')
        .first(),
    ).toMatchObject({ status: 'uncertain', attempts: 3 });
    send.mockResolvedValue({ messageId: 'synthetic-accepted' });
  });
  it('records one digest receipt for all included failures', async () => {
    for (let seq = 1; seq <= 12; seq++)
      await ingestSyncEvent(env, workspace, {
        ...event(seq),
        accountId: 'account-' + seq,
      });
    await deliverSyncAlerts(env);
    expect(send).toHaveBeenCalledTimes(1);
    const { html, text } = send.mock.calls[0][0];
    expect(text).toContain('30 minutes');
    expect(text).toContain('Queue timeout: 12');
    expect(text).not.toContain('account-1');
    expect(html).toContain('Latest failure');
    expect(html!.indexOf('Review sync incidents')).toBeLessThan(
      html!.indexOf('Queue timeout'),
    );
    const receipts = (
      await db
        .prepare(
          "SELECT message_id FROM sync_monitor_alerts WHERE status='sent'",
        )
        .all<{ message_id: string }>()
    ).results;
    expect(receipts).toHaveLength(12);
    expect(new Set(receipts.map((r) => r.message_id))).toEqual(
      new Set(['synthetic-accepted']),
    );
  });
  it('keeps a fleet monitoring outage and recovery dashboard-only instead of flooding email', async () => {
    for (let i = 0; i < 39; i++) {
      await db
        .prepare(
          "INSERT INTO sync_monitor_alerts(id,workspace_id,at,kind,diagnostic) VALUES(?,?,?,'unavailable',?)",
        )
        .bind(
          'outage-' + i,
          workspace,
          Date.now(),
          JSON.stringify({ code: 'diagnostics_unavailable' }),
        )
        .run();
      await db
        .prepare(
          "INSERT INTO sync_monitor_alerts(id,workspace_id,at,kind,diagnostic) VALUES(?,?,?,'available',?)",
        )
        .bind(
          'restored-' + i,
          workspace,
          Date.now(),
          JSON.stringify({ checkedAt: Date.now() }),
        )
        .run();
    }
    await deliverSyncAlerts(env);
    expect(send).not.toHaveBeenCalled();
    expect(
      (
        await db
          .prepare('SELECT COUNT(*) n FROM sync_monitor_alerts')
          .first<{ n: number }>()
      )?.n,
    ).toBe(78);
  });
  it('groups a burst of actual Dynadot failures into one email and enforces a rolling 30-minute cooldown', async () => {
    for (let seq = 1; seq <= 12; seq++)
      await ingestSyncEvent(env, workspace, {
        ...event(seq),
        accountId: 'account-' + seq,
      });
    await Promise.all([deliverSyncAlerts(env), deliverSyncAlerts(env)]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      (
        await db
          .prepare(
            "SELECT COUNT(*) n FROM sync_monitor_alerts WHERE status='sent'",
          )
          .first<{ n: number }>()
      )?.n,
    ).toBe(12);
    await ingestSyncEvent(env, workspace, {
      ...event(13),
      accountId: 'account-13',
    });
    await deliverSyncAlerts(env);
    expect(send).toHaveBeenCalledTimes(1);
    await db
      .prepare('UPDATE sync_monitor_deliveries SET at=?')
      .bind(Date.now() - 31 * 60_000)
      .run();
    await deliverSyncAlerts(env);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('refuses delivery to a non-admin and respects the monitor switch and active lease', async () => {
    await ingestSyncEvent(env, workspace, event(1));
    env.ADMIN_USER_IDS = '[]';
    await expect(deliverSyncAlerts(env)).rejects.toThrow('administrator');
    expect(send).not.toHaveBeenCalled();
    env.SYNC_MONITOR_ENABLED = 'false';
    await monitorDynadotSync(env);
    expect(fetch).not.toHaveBeenCalled();
    env.SYNC_MONITOR_ENABLED = 'true';
    await db
      .prepare('UPDATE sync_monitor_control SET lease_until=?')
      .bind(Date.now() + 100000)
      .run();
    await monitorDynadotSync(env);
    expect(fetch).not.toHaveBeenCalled();
  });
});

it('retains a brief first probe failure even when retry and later checks succeed', async () => {
  fetch
    .mockResolvedValueOnce(
      new Response('private upstream payload', { status: 503 }),
    )
    .mockResolvedValueOnce(Response.json({ diagnostics: null }));
  await monitorDynadotSync(env);
  const row = await db
    .prepare(
      'SELECT errors,probe_json,last_failure_json FROM sync_monitor_checks WHERE workspace_id=?',
    )
    .bind(workspace)
    .first<{ errors: number; probe_json: string; last_failure_json: string }>();
  expect(row?.errors).toBe(0);
  expect(JSON.parse(row!.probe_json)).toMatchObject({ attempts: 2 });
  expect(JSON.parse(row!.last_failure_json)).toMatchObject({
    code: 'observation_http_error',
    httpStatus: 503,
  });
  fetch.mockResolvedValueOnce(Response.json({ diagnostics: null }));
  await monitorDynadotSync(env);
  const next = await db
    .prepare(
      'SELECT last_failure_json FROM sync_monitor_checks WHERE workspace_id=?',
    )
    .bind(workspace)
    .first<{ last_failure_json: string }>();
  expect(next?.last_failure_json).toBe(row?.last_failure_json);
  expect(JSON.stringify(next)).not.toContain('private upstream payload');
  expect(send).not.toHaveBeenCalled();
});

import { watchCollector } from './inventory-watchdog';
import { summarizeInventory } from '../shared/inventory-health';
it('warns at 26h, escalates at 36h, flags stale imminent expiries and clears once', async () => {
  const now = Date.now(),
    hour = 3600000;
  const sample = (age: number, days = 15, failures = 0) =>
    summarizeInventory(
      [
        {
          lastSyncedAt: now - age * hour,
          expiry: now + days * 24 * hour,
          failures,
        },
      ],
      24 * hour,
      now,
    );
  expect(sample(24, 7)).toMatchObject({ overdue: 1, expiring: 1, warning: 0 });
  expect(sample(1, 1, 2)).toMatchObject({
    overdue: 0,
    failing: 1,
    expiring: 0,
  });
  const wake = vi.fn();
  Object.assign(env, { OPS_TELEGRAM_QUEUE: { sendBatch: wake } });
  for (const age of [18, 26, 26, 36, 36, 0, 0]) {
    fetch.mockImplementation(async () =>
      Response.json({ diagnostics: null, inventory: sample(age) }),
    );
    await monitorDynadotSync(env);
  }
  const rows = await db
    .prepare(
      "SELECT detail FROM ops_telegram_events WHERE kind='inventory' ORDER BY at",
    )
    .all<{ detail: string }>();
  expect(rows.results).toHaveLength(3);
  expect(rows.results[0].detail).toContain(
    'Sync behind schedule on 1 registrar account',
  );
  expect(rows.results[1].detail).toContain(
    'Critical sync delay on 1 registrar account',
  );
  expect(rows.results[2].detail).toContain('cleared');
  expect(wake).toHaveBeenCalled();
});
it('keeps the cached-expiry alert quiet when only the ordinary delay warning changes', async () => {
  const base = {
    enabled: 2,
    overdue: 1,
    warning: 0,
    critical: 0,
    expiring: 1,
    failing: 0,
    oldest: Date.now() - 86400000,
  };
  const wake = vi.fn();
  Object.assign(env, { OPS_TELEGRAM_QUEUE: { sendBatch: wake } });
  const before = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM ops_telegram_events WHERE kind='inventory'",
    )
    .first<number>('n');
  for (const inventory of [base, { ...base, warning: 1 }]) {
    fetch.mockResolvedValueOnce(
      Response.json({ diagnostics: null, inventory }),
    );
    await monitorDynadotSync(env);
  }
  const rows = await db
    .prepare(
      "SELECT detail FROM ops_telegram_events WHERE kind='inventory' ORDER BY at DESC",
    )
    .all<{ detail: string }>();
  expect(rows.results).toHaveLength((before ?? 0) + 1);
  expect(rows.results[0].detail).toContain(
    '1 registrar account overdue for sync with cached domain expiry',
  );
  const stored = await db
    .prepare('SELECT probe_json FROM sync_monitor_checks WHERE workspace_id=?')
    .bind(workspace)
    .first<string>('probe_json');
  expect(JSON.parse(stored ?? '{}').inventory.warning).toBe(1);
});
it('uses a separate scheduled producer when the collector stops and deduplicates recovery', async () => {
  const now = Date.now(),
    send = vi.fn();
  const watchdog = {
    CONTROL_DB: db,
    OPS_TELEGRAM_QUEUE: { send } as unknown as Queue<{ id: string }>,
  };
  await db
    .prepare('INSERT OR IGNORE INTO ops_telegram_settings(id) VALUES(1)')
    .run();
  await watchCollector(watchdog, now);
  await watchCollector(watchdog, now + 1);
  expect(send).toHaveBeenCalled();
  await db
    .prepare('UPDATE sync_monitor_control SET completed_at=?')
    .bind(now + 2)
    .run();
  await watchCollector(watchdog, now + 3);
  await watchCollector(watchdog, now + 4);
  expect(
    await db
      .prepare(
        "SELECT count(*) n FROM ops_telegram_events WHERE kind='watchdog'",
      )
      .first('n'),
  ).toBe(2);
});

it('reports a confirmed scheduler pause before inventory becomes overdue and reports recovery once', async () => {
  const clock = vi.spyOn(Date, 'now');
  let now = new Date().getTime();
  let paused = true;
  let healthReads = 0;
  clock.mockImplementation(() => now);
  const inventory = summarizeInventory(
    [{ lastSyncedAt: now, expiry: null, failures: 0 }],
    86400000,
    now,
  );
  Object.assign(env, {
    REGISTRAR_SCHEDULE_WATCH_WORKSPACES: JSON.stringify([workspace]),
    OPS_TELEGRAM_QUEUE: { sendBatch: vi.fn() },
  });
  fetch.mockImplementation(async (request: Request) => {
    if (new URL(request.url).pathname.endsWith('/health')) {
      healthReads++;
      expect(request.method).toBe('GET');
      return Response.json({
        workspace,
        alarmAt: paused ? null : now + 300000,
        maintenance: { paused, inspection: { state: 'work' } },
      });
    }
    return Response.json({ diagnostics: null, inventory });
  });
  const alerts = async () =>
    (
      await db
        .prepare(
          "SELECT detail FROM ops_telegram_events WHERE kind='registrar-schedule' ORDER BY at",
        )
        .all<{ detail: string }>()
    ).results.map((row) => row.detail);
  try {
    await monitorDynadotSync(env);
    expect(await alerts()).toEqual([
      'Portfolio 11111111 · Scheduled registrar jobs are paused',
    ]);
    now += 120000;
    await monitorDynadotSync(env);
    expect(healthReads).toBe(1);
    now += 600000;
    await monitorDynadotSync(env);
    expect(await alerts()).toHaveLength(1);
    paused = false;
    now += 600000;
    await monitorDynadotSync(env);
    expect(await alerts()).toEqual([
      'Portfolio 11111111 · Scheduled registrar jobs are paused',
      'Portfolio 11111111 · Scheduled registrar jobs can run again',
    ]);
    now += 600000;
    env.REGISTRAR_SCHEDULE_WATCH_WORKSPACES = '[]';
    await monitorDynadotSync(env);
    expect(healthReads).toBe(3);
    expect(await alerts()).toHaveLength(2);
  } finally {
    clock.mockRestore();
    await db
      .prepare(
        "DELETE FROM ops_telegram_events WHERE kind='registrar-schedule'",
      )
      .run();
  }
});

it('confirms a missing alarm on a later pass and never reports a failed read as healthy', async () => {
  const clock = vi.spyOn(Date, 'now');
  let now = new Date().getTime();
  clock.mockImplementation(() => now);
  const inventory = summarizeInventory(
    [{ lastSyncedAt: now, expiry: null, failures: 0 }],
    86400000,
    now,
  );
  let unavailable = false;
  Object.assign(env, {
    REGISTRAR_SCHEDULE_WATCH_WORKSPACES: JSON.stringify([workspace]),
    OPS_TELEGRAM_QUEUE: { sendBatch: vi.fn() },
  });
  fetch.mockImplementation(async (request: Request) => {
    if (!new URL(request.url).pathname.endsWith('/health'))
      return Response.json({ diagnostics: null, inventory });
    return unavailable
      ? new Response(null, { status: 503 })
      : Response.json({
          workspace,
          alarmAt: null,
          maintenance: { paused: false, inspection: { state: 'work' } },
        });
  });
  const alerts = async () =>
    (
      await db
        .prepare(
          "SELECT detail FROM ops_telegram_events WHERE kind='registrar-schedule' ORDER BY at",
        )
        .all<{ detail: string }>()
    ).results.map((row) => row.detail);
  try {
    await monitorDynadotSync(env);
    expect(await alerts()).toHaveLength(0);
    now += 600000;
    await monitorDynadotSync(env);
    expect(await alerts()).toEqual([
      'Portfolio 11111111 · Scheduled registrar jobs have no current alarm',
    ]);
    unavailable = true;
    now += 600000;
    await monitorDynadotSync(env);
    expect(await alerts()).toHaveLength(1);
    now += 600000;
    await monitorDynadotSync(env);
    expect(await alerts()).toEqual([
      'Portfolio 11111111 · Scheduled registrar jobs have no current alarm',
      'Portfolio 11111111 · Scheduled registrar jobs could not be verified',
    ]);
    const report = await db
      .prepare('SELECT errors,probe_json FROM sync_monitor_checks')
      .first<{ errors: number; probe_json: string }>();
    expect(report?.errors).toBe(0);
    expect(JSON.parse(report!.probe_json).inventory.overdue).toBe(0);
  } finally {
    clock.mockRestore();
    await db
      .prepare(
        "DELETE FROM ops_telegram_events WHERE kind='registrar-schedule'",
      )
      .run();
  }
});

import { drainSecurityNotifications } from './notification-security';
import { recipientEmailHash } from './verified-recipient';
it('notifies a verified owner once per new pause and cancels resolved notices before delivery', async () => {
  const incident = crypto.randomUUID();
  const health = summarizeInventory(
    [{ lastSyncedAt: 1, expiry: 1, failures: 2 }],
    86400000,
    Date.now(),
  );
  Object.assign(env, {
    NOTIFICATION_SECURITY_ENABLED: 'true',
    NOTIFICATION_POLICY_ENABLED: 'true',
    NOTIFICATION_MAIL_ENABLED: 'true',
    CANONICAL_ORIGIN: 'https://domains.domains',
    EMAIL_CAMPAIGN_ID: 'test',
    EMAIL_CAMPAIGN_LIMIT: '1000',
    EMAIL_CAMPAIGN_DAILY_LIMIT: '100',
    NOTIFICATION_MAIL_DAILY_LIMIT: '10',
    NOTIFICATION_MAIL_MONTHLY_LIMIT: '100',
    NOTIFICATION_MAIL_HEADROOM: '20',
  });
  await db
    .prepare(
      'INSERT OR REPLACE INTO sales_verified_recipients(workspace_id,email_hash,verified_at) VALUES(?,?,?)',
    )
    .bind(workspace, recipientEmailHash(env, SYNC_ALERT_RECIPIENT), Date.now())
    .run();
  const observe = (reconnect: string[]) =>
    fetch.mockImplementation(async () =>
      Response.json({
        diagnostics: null,
        inventory: { ...health, paused: 1, reconnect },
      }),
    );
  observe([]);
  await monitorDynadotSync(env);
  await drainSecurityNotifications(env);
  expect(send).not.toHaveBeenCalled();
  observe([incident]);
  await monitorDynadotSync(env);
  await monitorDynadotSync(env);
  await Promise.all([
    drainSecurityNotifications(env),
    drainSecurityNotifications(env),
  ]);
  expect(send).toHaveBeenCalledTimes(1);
  const mail = send.mock.calls[0][0];
  expect(mail.to).toBe(SYNC_ALERT_RECIPIENT);
  expect(mail.text).toContain('Automatic sync paused');
  expect(mail.text).toContain('#/settings?tab=registrars');
  expect(mail.text).not.toContain(incident);
  observe([crypto.randomUUID()]);
  await monitorDynadotSync(env);
  observe([]);
  await drainSecurityNotifications(env);
  expect(send).toHaveBeenCalledTimes(1);
  const states = await db
    .prepare(
      "SELECT state FROM notification_security_outbox WHERE kind='registrar-paused' order by state",
    )
    .all();
  expect(states.results).toEqual([
    { state: 'accepted' },
    { state: 'suppressed' },
  ]);
});
