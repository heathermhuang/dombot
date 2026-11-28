import {
  beforeAll,
  beforeEach,
  afterAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync } from 'node:fs';
import { aesGcmCipher } from '../core/storage/encrypted';
import { deriveEncryptionKey } from './keys';
import { NotificationStore } from './notification-store';
import { SQLITE_NOW_MS } from './storage/sqlite-clock';
import {
  notificationDefaults,
  type RenewalNoticeRow,
} from '../shared/notification-policy';
const fixture = vi.hoisted(() => ({
  rows: [] as RenewalNoticeRow[],
  decisions: {} as Record<string, 'expire' | 'handled'>,
}));
vi.mock('../core/services/renewal-notifications', () => ({
  renewalNotificationRows: () => fixture.rows,
  renewalDecisions: () => fixture.decisions,
}));
let mf: Miniflare, db: D1Database, store: NotificationStore;
const now = Date.parse('2026-11-09T09:00:00Z'),
  prefs = { ...notificationDefaults, renewalReminders: true };
beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch(){return new Response("ok")} }',
      d1Databases: { DB: 'notifications' },
    }),
  );
  db = (await mf.getD1Database('DB')) as unknown as D1Database;
  await db.exec(
    'CREATE TABLE docs(ns TEXT,key TEXT,value TEXT);' +
      readFileSync('migrations/0011_notifications.sql', 'utf8').replace(
        /\n/g,
        ' ',
      ),
  );
  const root = new Uint8Array(32).fill(8);
  store = new NotificationStore(
    db,
    await aesGcmCipher(await deriveEncryptionKey(root)),
    root,
  );
});
afterAll(async () => {
  vi.restoreAllMocks();
  await mf?.dispose();
});
beforeEach(async () => {
  vi.spyOn(Date, 'now').mockReturnValue(now);
  fixture.decisions = {};
  fixture.rows = [
    {
      domain: 'sample.example',
      account: 'Sample',
      date: '2026-11-30',
      autoRenew: false,
      stale: false,
      imported: false,
      observedAt: now,
      price: null,
      failure: null,
    },
  ];
  await db.batch(
    ['notification_events', 'notification_outbox', 'docs'].map((name) =>
      db.prepare(`DELETE FROM ${name}`),
    ),
  );
});
async function expireLease(id: string) {
  await db
    .prepare('UPDATE notification_outbox SET lease_expires_at=0 WHERE id=?')
    .bind(id)
    .run();
}
async function makeRetryDue(id: string) {
  await db
    .prepare(
      "UPDATE notification_outbox SET due_at=0 WHERE id=? AND state='retryable'",
    )
    .bind(id)
    .run();
}
describe('durable portfolio email lifecycle', () => {
  it('baselines past-expiry checks after restore instead of replaying email', async () => {
    fixture.rows = [
      { ...fixture.rows[0], date: '2026-11-01', expiryDate: '2026-11-01' },
    ];
    await store.baselineAfterRestore();
    expect(await store.prepare(prefs, null, now)).toBeNull();
  });
  it('atomically deduplicates concurrent preparation and send claims', async () => {
    await Promise.all([
      store.prepare(prefs, null, now),
      store.prepare(prefs, null, now),
    ]);
    expect(
      (await db
        .prepare('SELECT count(*) AS n FROM notification_outbox')
        .first<{ n: number }>())!.n,
    ).toBe(1);
    const item = (await store.lease())!;
    const claims = await Promise.all([
      store.claim(item.id, item.lease, prefs),
      store.claim(item.id, item.lease, prefs),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(
      await store.ack(item.id, item.lease, 'accepted', 'provider-receipt'),
    ).toBe(true);
    expect(
      await store.ack(item.id, item.lease, 'accepted', 'provider-receipt'),
    ).toBe(true);
    expect(await store.prepare(prefs, null, now)).toBeNull();
  });
  it('rejects stale content after a renewal decision and rebuilds only unsent work', async () => {
    await store.prepare(prefs, null, now);
    const item = (await store.lease())!;
    fixture.decisions = { 'sample.example|2026-11-30': 'expire' };
    await db
      .prepare(
        "INSERT INTO docs(ns,key,value) VALUES('renewal-decisions','choice','{}')",
      )
      .run();
    expect(await store.claim(item.id, item.lease, prefs)).toBe(false);
    expect(await store.prepare(prefs, null, now)).toBeNull();
    fixture.decisions = {};
    await db.prepare("DELETE FROM docs WHERE ns='renewal-decisions'").run();
    expect(await store.prepare(prefs, null, now)).not.toBeNull();
  });
  it('reclaims only an unclaimed expired lease; a claimed expiry stays unknown', async () => {
    await store.prepare(prefs, null, now);
    const first = (await store.lease())!;
    await expireLease(first.id);
    expect(await store.ack(first.id, first.lease, 'retryable', 'quota')).toBe(
      false,
    );
    const retry = (await store.lease())!;
    expect(retry.id).toBe(first.id);
    expect(retry.lease).not.toBe(first.lease);
    expect(
      await store.claim(first.id, first.lease, {
        ...prefs,
        weeklyOverview: true,
      }),
    ).toBe(false);
    expect(await store.claim(retry.id, retry.lease, prefs)).toBe(true);
    await expireLease(retry.id);
    expect(await store.lease()).toBeNull();
    expect(await store.prepare(prefs, null, now + 122_000)).toBeNull();
    expect((await store.health()).some((r) => r.state === 'unknown')).toBe(
      true,
    );
    // A late provider acceptance receipt reconciles the original claim without sending again.
    expect(
      await store.ack(retry.id, retry.lease, 'accepted', 'late-receipt'),
    ).toBe(true);
  });
  it('rejects a send claim that reaches D1 after its lease deadline', async () => {
    await store.prepare(prefs, null, now);
    const item = (await store.lease())!;
    let writes = 0;
    const delayedDb = {
      prepare(sql: string) {
        const statement = db.prepare(sql);
        if (!sql.startsWith('UPDATE notification_outbox SET claimed_at'))
          return statement;
        return {
          bind(...values: unknown[]) {
            const bound = statement.bind(...values);
            return {
              first: async () => {
                writes++;
                const { deadline } = (await db
                  .prepare(`SELECT ${SQLITE_NOW_MS}+100 AS deadline`)
                  .first<{ deadline: number }>())!;
                await db
                  .prepare(
                    'UPDATE notification_outbox SET lease_expires_at=? WHERE id=?',
                  )
                  .bind(deadline, item.id)
                  .run();
                await new Promise((resolve) => setTimeout(resolve, 150));
                expect(
                  await db
                    .prepare(`SELECT ${SQLITE_NOW_MS} AS current`)
                    .first('current'),
                ).toBeGreaterThanOrEqual(deadline);
                return bound.first();
              },
            };
          },
        } as D1PreparedStatement;
      },
      batch: db.batch.bind(db),
    } as D1Database;
    const claimant = new NotificationStore(delayedDb, store.cipher, store.root);
    expect(await claimant.claim(item.id, item.lease, prefs)).toBe(false);
    expect(writes).toBe(1);
    expect(
      await db
        .prepare('SELECT state,claimed_at FROM notification_outbox WHERE id=?')
        .bind(item.id)
        .first(),
    ).toEqual({ state: 'leased', claimed_at: null });
  });
  it('rolls back the provider acknowledgement if updating its events fails', async () => {
    await store.prepare(prefs, null, now);
    const item = (await store.lease())!;
    expect(await store.claim(item.id, item.lease, prefs)).toBe(true);
    const outbox = () =>
      db
        .prepare(
          'SELECT state,provider_receipt FROM notification_outbox WHERE id=?',
        )
        .bind(item.id)
        .first();
    const events = () =>
      db
        .prepare(
          'SELECT DISTINCT state FROM notification_events WHERE envelope_id=?',
        )
        .bind(item.id)
        .all();
    await db.exec(
      "CREATE TRIGGER fail_fixture_event_state BEFORE UPDATE OF state ON notification_events BEGIN SELECT RAISE(ABORT,'fixture event write failure'); END;",
    );
    try {
      await expect(
        store.ack(item.id, item.lease, 'accepted', 'fixture-receipt'),
      ).rejects.toThrow('fixture event write failure');
      expect(await outbox()).toEqual({
        state: 'leased',
        provider_receipt: null,
      });
      expect(await events()).toMatchObject({ results: [{ state: 'pending' }] });
    } finally {
      await db.exec('DROP TRIGGER fail_fixture_event_state');
    }
    expect(
      await store.ack(item.id, item.lease, 'accepted', 'fixture-receipt'),
    ).toBe(true);
    expect(await outbox()).toEqual({
      state: 'accepted',
      provider_receipt: 'fixture-receipt',
    });
    expect(await events()).toMatchObject({ results: [{ state: 'accepted' }] });
  });
  it('repairs legacy pending events when their exact persisted receipt is retried', async () => {
    await store.prepare(prefs, null, now);
    const item = (await store.lease())!;
    expect(await store.claim(item.id, item.lease, prefs)).toBe(true);
    await db
      .prepare(
        "UPDATE notification_outbox SET state='accepted',provider_receipt='legacy-receipt' WHERE id=?",
      )
      .bind(item.id)
      .run();
    const events = () =>
      db
        .prepare(
          'SELECT DISTINCT state FROM notification_events WHERE envelope_id=?',
        )
        .bind(item.id)
        .all();
    expect(
      await store.ack(item.id, item.lease, 'accepted', 'different-receipt'),
    ).toBe(false);
    expect(await events()).toMatchObject({ results: [{ state: 'pending' }] });
    expect(
      await store.ack(item.id, item.lease, 'accepted', 'legacy-receipt'),
    ).toBe(true);
    expect(await events()).toMatchObject({ results: [{ state: 'accepted' }] });
  });
  it('keeps full counts while bounding a 1,000-name email to twenty rows', async () => {
    fixture.rows = Array.from({ length: 1000 }, (_, i) => ({
      ...fixture.rows[0],
      domain: `name${i}.example`,
    }));
    await store.prepare(prefs, null, now);
    const item = (await store.lease())!;
    expect(item.mail.count).toBe(1000);
    expect(item.mail.rows).toHaveLength(20);
  });
  it('does not treat missing decrypted decisions as an empty healthy portfolio', async () => {
    await db
      .prepare(
        "INSERT INTO docs(ns,key,value) VALUES('renewal-decisions','unreadable','{}')",
      )
      .run();
    await expect(store.prepare(prefs, null, now)).rejects.toThrow(
      'could not be read completely',
    );
  });
  it('keeps quota deferral separate from five actual provider attempts', async () => {
    await store.prepare(prefs, null, now);
    for (let i = 0; i < 6; i++) {
      const item = (await store.lease())!;
      expect(await store.ack(item.id, item.lease, 'retryable', 'quota')).toBe(
        true,
      );
      expect(
        await db
          .prepare(
            'SELECT due_at-updated_at AS delay FROM notification_outbox WHERE id=?',
          )
          .bind(item.id)
          .first('delay'),
      ).toBe(3600_000);
      expect(await store.lease()).toBeNull();
      await makeRetryDue(item.id);
    }
    for (let i = 0; i < 5; i++) {
      const item = (await store.lease())!;
      expect(await store.claim(item.id, item.lease, prefs)).toBe(true);
      expect(await store.ack(item.id, item.lease, 'retryable', null)).toBe(
        true,
      );
      await makeRetryDue(item.id);
    }
    expect(await store.lease()).toBeNull();
    expect((await store.health()).some((s) => s.state === 'failed')).toBe(true);
    expect(
      await db.prepare('SELECT DISTINCT state FROM notification_events').all(),
    ).toMatchObject({ results: [{ state: 'failed' }] });
  });
});
