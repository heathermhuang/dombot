import { it, expect } from 'vitest';
import { confirmedImport } from '../../hosted/import-receipt';
const rows = [{ line: 1, domain: 'example.net' }];
const receipt = {
  importId: 'batch-1',
  counts: { new: 1, update: 0, unchanged: 0, history: 0 },
  newFolders: [],
  outcomes: [
    {
      line: 1,
      domain: 'example.net',
      result: 'new',
      warnings: [],
      changes: [],
    },
  ],
};
it('only acknowledges the expected batch and row outcomes', () => {
  const check = (v: unknown) => confirmedImport(v, rows, receipt.importId);
  expect(check(receipt)).toEqual(receipt);
  for (const bad of [
    undefined,
    null,
    {},
    { ...receipt, counts: {} },
    { ...receipt, importId: 'other' },
    { ...receipt, outcomes: [] },
    { ...receipt, outcomes: [{ ...receipt.outcomes[0], line: 2 }] },
  ])
    expect(() => check(bad)).toThrow('unconfirmed');
});
