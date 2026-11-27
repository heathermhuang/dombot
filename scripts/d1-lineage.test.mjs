import { execFileSync } from 'node:child_process';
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
