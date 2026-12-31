import { it, expect } from 'vitest';
import { inspectQaTenant } from './production-import-qa-tenant';
const run = {
  domain: 'qa-import-11111111-1111-4111-8111-111111111111.invalid',
  created_at: Date.UTC(2026, 11, 19, 10),
  expires_at: Date.UTC(2026, 11, 19, 11),
  worker_delete_attempted_at: null,
};
const record = {
  amount: 18.95,
  kind: 'paid',
  currency: 'USD',
  at: Date.UTC(2026, 11, 19),
};
const key = JSON.stringify([null, '', run.domain]);
function inspect(
  value: unknown = record,
  options: unknown = { pending: [], watching: [] },
  k = key,
) {
  return inspectQaTenant(
    run,
    true,
    async (sql) =>
      sql.includes('sqlite_schema')
        ? [{ name: 'docs' }]
        : [
            { ns: 'renewal-evidence', key: k },
            { ns: 'renewal-evidence-options', key: 'options' },
          ],
    async (method) =>
      method === 'renewalEvidence'
        ? options
        : method === 'exportData'
          ? JSON.stringify({
              namespaces: { 'renewal-evidence': { [k]: [value] } },
            })
          : method === 'getDomainEvents'
            ? []
            : {},
  );
}
it('accepts only the run-specific synthetic payment after inbox revocation', async () => {
  await expect(inspect()).resolves.toBeUndefined();
  for (const value of [
    { ...record, amount: 21.76 },
    { ...record, at: 1 },
    { ...record, domain: 'elsewhere.com' },
    { ...record, currency: 'EUR' },
  ])
    await expect(inspect(value)).rejects.toThrow();
  await expect(
    inspect(record, undefined, JSON.stringify([null, '', 'elsewhere.org'])),
  ).rejects.toThrow();
  for (const options of [
    { pending: [], watching: [], token: 'active' },
    { pending: ['mail'], watching: [] },
    { pending: [], watching: ['record'] },
  ])
    await expect(inspect(record, options)).rejects.toThrow();
});

it('recognizes the renderer’s tenant-local MCP minimum during QA cleanup', async () => {
  async function inspectGeneration(name: string, key: string) {
    await inspectQaTenant(run, true, async (sql) =>
      sql.includes('sqlite_schema') ? [{ name: 'docs' }] : [{ ns: name, key }],
    );
  }
  await expect(
    inspectGeneration('mcp-generation', 'minimum'),
  ).resolves.toBeUndefined();
  await expect(
    inspectGeneration('mcp-generation', 'unexpected'),
  ).rejects.toThrow();
  await expect(inspectGeneration('mcp', 'minimum')).rejects.toThrow();
});
