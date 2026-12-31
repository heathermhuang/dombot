import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { aesGcmCipher } from '../core/storage/encrypted';
import { deriveEncryptionKey, parseRootSecret } from './keys';
import { readMaintenanceState } from './maintenance';

let sqlite: DatabaseSync;
let env: Env;
beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  for (const f of readdirSync('migrations')
    .filter((f) => f.endsWith('.sql'))
    .sort())
    sqlite.exec(readFileSync('migrations/' + f, 'utf8'));
  const prepare = (sql: string) => {
    const query = sqlite.prepare(sql);
    const bind = (...params: (string | number)[]) => ({
      async all() {
        return { results: query.all(...params) };
      },
      async first() {
        return query.get(...params) ?? null;
      },
    });
    return { ...bind(), bind };
  };
  env = {
    DOMBOT_AUTH: 'gateway',
    DOMBOT_SECRET: btoa('x'.repeat(32)),
    DB: {
      prepare,
      batch: async (statements: { all(): Promise<unknown> }[]) =>
        Promise.all(statements.map((s) => s.all())),
    },
  } as unknown as Env;
});
afterEach(() => sqlite.close());

it('reminder choices and mail ledgers do not restart registrar polling for an empty portfolio', async () => {
  for (let i = 0; i < 150; i++)
    sqlite
      .prepare('INSERT INTO docs(ns,key,value,updated_at) VALUES(?,?,?,0)')
      .run(
        'renewal-decisions',
        `private${i}.example|2026-11-30`,
        JSON.stringify({ value: 'expire', revision: crypto.randomUUID() }),
      );
  const result = await readMaintenanceState(env);
  expect(result.state).toBe('empty');
});
it('keeps an account with Lander review and recovery records out of registrar maintenance', async () => {
  sqlite.exec(`
    INSERT INTO lander_jobs(id,selection_hash,state,total,expires_at,created_at,updated_at)
      VALUES('job','selection','finished',1,0,0,0);
    INSERT INTO lander_items(job_id,ordinal,domain_hash,listing_id,state,sealed,digest,generation)
      VALUES('job',0,'domain','listing','held','fixture','digest','generation');
    INSERT INTO lander_listing_retirements(job_id,ordinal,generation,listing_id,domain_hash)
      VALUES('job',0,'generation','listing','domain');
    INSERT INTO lander_reviewed_listings(job_id,ordinal,generation,item_digest,listing_id,draft_revision,publication_revision)
      VALUES('job',0,'generation','digest','listing','draft','publication');
  `);
  expect(await readMaintenanceState(env)).toMatchObject({
    state: 'empty',
    reason: 'no-maintenance-work',
  });
});

it('keeps an empty account asleep when it retains a DNS attempt', async () => {
  sqlite.exec(`
    INSERT INTO sale_dns_attempts (listing_id,attempt_id,record_key,state)
      VALUES('fixture-listing','fixture-attempt','fixture-key','uncertain');
  `);
  expect(await readMaintenanceState(env)).toMatchObject({
    state: 'empty',
    reason: 'no-maintenance-work',
  });
});

it('keeps every non-work namespace out of the bounded read and empty revision', async () => {
  const empty = await readMaintenanceState(env);
  expect(empty.state).toBe('empty');
  const ignored = [
    'single-renewals',
    'settings',
    'folders',
    'mcp',
    'sync-monitor',
    'renewal-decisions',
    'notification-preference-drafts',
  ];
  const write = sqlite.prepare(
    'INSERT INTO docs(ns,key,value,updated_at) VALUES(?,?,?,0)',
  );
  for (const name of ignored)
    for (let index = 0; index < 101; index++)
      write.run(name, 'fixture:' + index, '{}');
  expect(await readMaintenanceState(env)).toEqual(empty);
});

async function doc(ns: string, key: string, value: unknown) {
  const cipher = await aesGcmCipher(
    await deriveEncryptionKey(parseRootSecret(env.DOMBOT_SECRET)),
  );
  const sealed = {
    __sealed: 1,
    alg: 'aes-gcm',
    ct: await cipher.seal(JSON.stringify(value)),
  };
  sqlite
    .prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?,?)')
    .run(ns, key, JSON.stringify(sealed), Date.now());
}
it('allows an empty migrated account, settings and identity-only records to sleep', async () => {
  await doc('meta', 'schemaVersion', 6);
  await doc('settings', 'theme', 'light');
  await doc('mcp', 'grant:one', { secret: 'test-grant' });
  await doc('folders', 'folders', [{ id: 'empty', name: 'Empty folder' }]);
  expect(await readMaintenanceState(env)).toMatchObject({
    state: 'empty',
    reason: 'no-maintenance-work',
  });
});
it.each([
  'registrar-credentials',
  'market-accounts',
  'market-credentials',
  'market-sales',
  'imported-domains',
  'domain-events',
  'bulk-jobs',
  'renewal-pricing-jobs',
  'registrar-domains',
])(
  'retains maintenance for %s, independently of cached domain count',
  async (ns) => {
    await doc(ns, 'test', {
      configured: true,
      domains: [],
      enabled: false,
      lastError: 'test',
    });
    expect((await readMaintenanceState(env)).state).toBe('work');
  },
);
it('retains work for SQL publication, inquiry and retention records', async () => {
  sqlite
    .prepare('INSERT INTO portfolio_drafts VALUES(?,?,?)')
    .run('main', 'test', 'sealed');
  expect((await readMaintenanceState(env)).state).toBe('work');
  sqlite.exec('DELETE FROM portfolio_drafts');
  sqlite.prepare('INSERT INTO sales_abuse VALUES(?,?,?)').run('test', 1, 1);
  expect((await readMaintenanceState(env)).state).toBe('work');
});
it('cannot mistake corrupt credentials or an unsupported schema for empty', async () => {
  sqlite
    .prepare('INSERT INTO docs VALUES(?,?,?,?)')
    .run(
      'registrar-credentials',
      'x',
      '{"__sealed":1,"alg":"aes-gcm","ct":"corrupt"}',
      1,
    );
  expect((await readMaintenanceState(env)).state).toBe('unknown');
  sqlite.exec('DELETE FROM docs');
  await doc('meta', 'schemaVersion', 999);
  expect((await readMaintenanceState(env)).state).toBe('unknown');
});
it('retains scheduling when inspection is incomplete or a new responsibility appears', async () => {
  sqlite.exec('DROP TABLE sales_outbox');
  expect((await readMaintenanceState(env)).state).toBe('unknown');
});
it('does not guess about unknown document or SQL schemas', async () => {
  await doc('future-jobs', 'x', {});
  expect((await readMaintenanceState(env)).state).toBe('unknown');
  sqlite.exec('DELETE FROM docs; CREATE TABLE xcf_jobs(id TEXT)');
  expect((await readMaintenanceState(env)).state).toBe('unknown');
});
it('sleeps after the last real work is removed and gives a stable empty revision', async () => {
  await doc('registrar-credentials', 'x', { apiKey: 'test-only' });
  expect((await readMaintenanceState(env)).state).toBe('work');
  await doc('registrar-credentials', 'x', {});
  const first = await readMaintenanceState(env);
  expect(first.state).toBe('empty');
  expect(first.revision).toMatch(/^[a-f0-9]{64}$/);
  expect(await readMaintenanceState(env)).toEqual(first);
});

it('does not keep an otherwise empty account awake for historical journey counts', async () => {
  await doc('meta', 'schemaVersion', 6);
  sqlite
    .prepare(
      'INSERT INTO sales_journey_daily(day,listing_id,event,count) VALUES(?,?,?,1)',
    )
    .run('2026-11-02', 'synthetic-listing', 'page-rendered');
  sqlite
    .prepare('INSERT INTO sales_journey_receipts(event,receipt) VALUES(?,?)')
    .run('inquiry-verified', 'synthetic-receipt');
  expect((await readMaintenanceState(env)).state).toBe('empty');
});
