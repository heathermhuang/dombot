import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

const runFile = promisify(execFile);
const lineageTestTimeoutMs = 15_000;

async function readLineage(cwd) {
  // The CLI builds a TypeScript program from disk before emitting the report.
  const { stdout } = await runFile(
    process.execPath,
    ['scripts/d1-lineage.mjs'],
    {
      cwd,
      encoding: 'utf8',
      timeout: 12_000,
    },
  );
  return JSON.parse(stdout);
}

it(
  'traces physical tables, historical replacements and trigger writers',
  async () => {
    const report = await readLineage(process.cwd());
    const tenant = report.databases.migrations.tables;
    expect(tenant.find(({ name }) => name === 'sales_leads')).toMatchObject({
      firstDefinition: 'migrations/0005_sales_inquiries.sql',
      lastDefinition: 'migrations/0013_unlisted_domain_inquiries.sql',
    });
    expect(tenant.some(({ name }) => name.endsWith('_with_unlisted'))).toBe(
      false,
    );
    expect(
      tenant.find(({ name }) => name === 'docs').possibleReaders,
    ).toContain('src/worker/renewal-pricing-lease.ts');
    expect(
      tenant.find(({ name }) => name === 'sales_outbox').possibleReaders,
    ).toContain('src/worker/maintenance.ts');
    for (const table of ['published_sales', 'sales_job_items', 'sales_tokens'])
      expect(
        tenant.find(({ name }) => name === table).possibleReaders,
      ).toContain('src/worker/sales-backup.ts');
    for (const table of ['lander_domain_locks', 'sales_reviews', 'sales_jobs'])
      expect(
        tenant.find(({ name }) => name === table).possibleWriters,
      ).toContain('src/worker/sales-restore-batch.ts');

    const generation = tenant.find(
      ({ name }) => name === 'publication_dependencies',
    );
    expect(generation.writers).toEqual([]);
    expect(generation.readers).toContain(
      'src/worker/publication-change-sets.ts',
    );
    expect(generation.triggerWriters).toContain(
      'publication_fence_sales_shop_update',
    );

    const control = report.databases['hosted/migrations'].tables;
    expect(
      control.find(({ name }) => name === 'agent_catalog_search').type,
    ).toBe('virtual');
    expect(
      control.find(({ name }) => name === 'agent_catalog_search_data').type,
    ).toBe('shadow');
    for (const ledger of ['email_budgets', 'sales_email_budgets'])
      expect(
        control.find(({ name }) => name === ledger).possibleReaders,
      ).toContain('src/hosted/email-campaign.ts');
    for (const table of [
      'admin_snapshots',
      'sync_monitor_checks',
      'sync_monitor_events',
      'sync_monitor_accounts',
      'sync_monitor_alerts',
      'renewal_pricing_checks',
      'sales_dispatch_checkpoints',
    ])
      expect(
        control.find(({ name }) => name === table).possibleWriters,
      ).toContain('src/hosted/production-import-qa-control.ts');
  },
  lineageTestTimeoutMs,
);

it(
  'attributes an imported constant query to its caller and preserves dynamic holds',
  async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), 'd1-lineage-test-'),
    );
    async function write(file, source) {
      const filename = path.join(directory, file);
      await fs.mkdir(path.dirname(filename), { recursive: true });
      await fs.writeFile(filename, source);
    }
    try {
      execFileSync('git', ['init', '-q', directory]);
      await fs.symlink(
        path.resolve('node_modules'),
        path.join(directory, 'node_modules'),
        'junction',
      );
      for (const file of [
        'scripts/d1-lineage.mjs',
        'scripts/typescript-source-values.mjs',
      ])
        await write(file, await fs.readFile(file, 'utf8'));
      await write(
        'tsconfig.json',
        JSON.stringify({
          compilerOptions: { module: 'ESNext', moduleResolution: 'bundler' },
        }),
      );
      await write(
        'migrations/0001_fixture.sql',
        'CREATE TABLE fixture (id INTEGER);',
      );
      await write(
        'hosted/migrations/0001_fixture.sql',
        `CREATE TABLE audit_fixture (id INTEGER);
         CREATE TRIGGER retain_audit AFTER INSERT ON audit_fixture BEGIN
           SELECT 'UPDATE audit_fixture SET id=0';
           /* DELETE FROM audit_fixture */
           SELECT 1;
         END;`,
      );
      await write(
        'src/shared/query.ts',
        "const TABLE = 'fixture' as const;\n" +
          'export const READ = `SELECT id FROM ${TABLE}`;\n',
      );
      await write(
        'src/worker/fixture.ts',
        "import { READ as statement } from '../shared/query';\n" +
          'declare const db: { prepare(sql: string): void };\n' +
          'db.prepare(statement);\n' +
          "export const dynamic = (table: string) => db.prepare('SELECT id FROM ' + table);\n" +
          "export const bounded = <T extends 'fixture' | 'audit_fixture'>(table: T) => db.prepare(`DELETE FROM ${table}`);\n",
      );
      await write(
        'src/worker/suffix.ts',
        'declare const db: { prepare(sql: string): void };\n' +
          "export const change = (table: 'fixture') => db.prepare(`UPDATE ${table}_archive SET id=0`);\n",
      );
      await write(
        'src/worker/publish-prepare.ts',
        [
          'declare const store: { prepare(items: readonly { id: string }[]): void };',
          'store.prepare([{ id: "sample" }]);',
          'const tuple = [{ id: "sample" }] as const;',
          'store.prepare(tuple);',
          'export const publish = (items: readonly { id: string }[]) => store.prepare(items);',
          'declare const connection: { prepare(workspace: string, listing: string): void };',
          'declare const workspace: string;',
          'connection.prepare(workspace, "sample");',
          'declare const db: { prepare(sql: string): void };',
          'declare const sql: readonly [string];',
          'db.prepare(...sql);',
        ].join('\n'),
      );
      await write(
        'src/worker/sql-quoting.ts',
        [
          'declare const db: { prepare(sql: string): void };',
          "db.prepare(\"SELECT 'don''t UPDATE fixture SET id=0' AS note\");",
          'db.prepare("SELECT 1 /* DELETE FROM fixture */");',
          'db.prepare("SELECT 1 -- UPDATE fixture SET id=0\\n");',
          'db.prepare(\'SELECT "UPDATE fixture SET id=0" AS note\');',
          "db.prepare('/* a read */ SELECT id FROM /* source */ [audit_fixture]');",
          'db.prepare("SELECT id FROM \'audit_fixture\'");',
          "db.prepare('SELECT id FROM `audit_fixture`');",
          'db.prepare(\'UPDATE OR IGNORE "audit_fixture" SET id=1\');',
          'db.prepare(\'DELETE /* verb gap */ FROM "audit_fixture" WHERE id=1\');',
          'export const quoted = (table: \'fixture\') => db.prepare(`SELECT id FROM "${table}"`);',
          "export const data = (table: 'audit_fixture') => db.prepare(`SELECT 'UPDATE ${table} SET id=0'`);",
        ].join('\n'),
      );
      await write(
        'src/worker/concatenated.ts',
        [
          'declare const db: { prepare(sql: string): void };',
          "const tables = ['fixture', 'audit_fixture'] as const;",
          `for (const table of tables) db.prepare('DE' + \`LETE FROM "\${table}\` + '" WHERE id=?');`,
          'export {};',
        ].join('\n'),
      );
      await write(
        'src/worker/concatenated-data.ts',
        [
          'declare const db: { prepare(sql: string): void };',
          "export const extended = (table: 'fixture', suffix: string) => db.prepare('UPDATE ' + table + suffix + ' SET id=0');",
          'export const literal = (table: \'fixture\') => db.prepare("SELECT \'UPDATE " + table + " SET id=0\'");',
        ].join('\n'),
      );
      await write(
        'src/hosted/quota.ts',
        [
          'declare const db: { prepare(sql: string): void };',
          "declare const buckets: readonly { ledger: 'fixture' | 'audit_fixture' }[];",
          "const availability = buckets.map(({ ledger }) => { return `COALESCE((SELECT id FROM ${ledger}),0)<?`; }).join(' AND ');",
          'db.prepare(`UPDATE audit_fixture SET id=1 WHERE ${availability}`);',
          'export {};',
        ].join('\n'),
      );
      await write(
        'src/hosted/opaque-quota.ts',
        [
          'declare const db: { prepare(sql: string): void };',
          "declare const custom: { map(cb: (row: { ledger: 'fixture' }) => string): { join(separator: string): string } };",
          "db.prepare(`SELECT 1 WHERE ${custom.map(({ ledger }) => `(SELECT id FROM ${ledger})`).join(' AND ')}`);",
          "const unused = (ledger: 'fixture') => `(SELECT id FROM ${ledger})`;",
          "declare const buckets: readonly { ledger: 'fixture' }[];",
          "db.prepare(`SELECT 1 WHERE ${buckets.map(async ({ ledger }) => `(SELECT id FROM ${ledger})`).join(' AND ')}`);",
          "db.prepare(`SELECT '${buckets.map(({ ledger }) => `(SELECT id FROM ${ledger})`).join(' AND ')}'`);",
          'export {};',
        ].join('\n'),
      );
      execFileSync('git', ['add', 'src', 'hosted'], { cwd: directory });
      const report = await readLineage(directory);
      expect(report.databases.migrations.tables[0].readers).toEqual([
        'src/shared/query.ts',
        'src/worker/fixture.ts',
      ]);
      expect(report.databases.migrations.tables[0].writers).toEqual([]);
      expect(report.databases.migrations.tables[0].possibleWriters).toEqual([
        'src/worker/concatenated.ts',
        'src/worker/fixture.ts',
      ]);
      expect(
        report.databases['hosted/migrations'].tables[0].possibleWriters,
      ).toEqual(['src/worker/concatenated.ts', 'src/worker/fixture.ts']);
      expect(report.databases.migrations.tables[0].possibleReaders).toEqual([
        'src/hosted/quota.ts',
        'src/worker/sql-quoting.ts',
      ]);
      expect(report.databases['hosted/migrations'].tables[0]).toMatchObject({
        readers: ['src/worker/sql-quoting.ts'],
        writers: ['src/hosted/quota.ts', 'src/worker/sql-quoting.ts'],
        possibleReaders: ['src/hosted/quota.ts'],
        triggerWriters: [],
      });
      expect(report.computedPrepareSites).toEqual([
        'src/hosted/opaque-quota.ts:3',
        'src/hosted/opaque-quota.ts:6',
        'src/hosted/opaque-quota.ts:7',
        'src/hosted/quota.ts:4',
        'src/worker/concatenated-data.ts:2',
        'src/worker/concatenated-data.ts:3',
        'src/worker/concatenated.ts:3',
        'src/worker/fixture.ts:4',
        'src/worker/fixture.ts:5',
        'src/worker/publish-prepare.ts:11',
        'src/worker/sql-quoting.ts:11',
        'src/worker/sql-quoting.ts:12',
        'src/worker/suffix.ts:2',
      ]);
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  },
  lineageTestTimeoutMs,
);
