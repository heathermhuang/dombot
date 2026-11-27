import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';

it('traces physical tables, historical replacements and trigger writers', () => {
  const report = JSON.parse(
    execFileSync(process.execPath, ['scripts/d1-lineage.mjs'], {
      encoding: 'utf8',
    }),
  );
  const tenant = report.databases.migrations.tables;
  expect(tenant.find(({ name }) => name === 'sales_leads')).toMatchObject({
    firstDefinition: 'migrations/0005_sales_inquiries.sql',
    lastDefinition: 'migrations/0013_unlisted_domain_inquiries.sql',
  });
  expect(tenant.some(({ name }) => name.endsWith('_with_unlisted'))).toBe(
    false,
  );

  const generation = tenant.find(
    ({ name }) => name === 'publication_dependencies',
  );
  expect(generation.writers).toEqual([]);
  expect(generation.readers).toContain('src/worker/publication-change-sets.ts');
  expect(generation.triggerWriters).toContain(
    'publication_fence_sales_shop_update',
  );

  const control = report.databases['hosted/migrations'].tables;
  expect(control.find(({ name }) => name === 'agent_catalog_search').type).toBe(
    'virtual',
  );
  expect(
    control.find(({ name }) => name === 'agent_catalog_search_data').type,
  ).toBe('shadow');
});

it('attributes an imported constant query to its caller and preserves dynamic holds', async () => {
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
      'CREATE TABLE audit_fixture (id INTEGER);',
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
    execFileSync('git', ['add', 'src', 'hosted'], { cwd: directory });
    const report = JSON.parse(
      execFileSync(process.execPath, ['scripts/d1-lineage.mjs'], {
        cwd: directory,
        encoding: 'utf8',
      }),
    );
    expect(report.databases.migrations.tables[0].readers).toEqual([
      'src/shared/query.ts',
      'src/worker/fixture.ts',
    ]);
    expect(report.databases.migrations.tables[0].writers).toEqual([]);
    expect(report.databases.migrations.tables[0].possibleWriters).toEqual([
      'src/worker/fixture.ts',
    ]);
    expect(
      report.databases['hosted/migrations'].tables[0].possibleWriters,
    ).toEqual(['src/worker/fixture.ts']);
    expect(report.computedPrepareSites).toEqual([
      'src/worker/fixture.ts:4',
      'src/worker/fixture.ts:5',
      'src/worker/suffix.ts:2',
    ]);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}, 15_000);
