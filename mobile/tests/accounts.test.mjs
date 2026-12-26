import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountRows, belongsTo, checkedLabel } from '../src/accounts.ts';
import { sample } from '../src/portfolio.ts';
test('Default and custom accounts select only their own holdings across providers and exclude imports', () => {
  const p = sample();
  const account = { ...p.accounts[0], id: 'second', label: 'Team' };
  p.accounts.push(account);
  p.rows.push(
    { ...p.rows[0], accountId: 'second', account: 'Team', name: 'team.net' },
    { ...p.rows[0], imported: true },
  );
  const rows = accountRows(p);
  assert.deepEqual(
    rows.map((a) => a.title),
    ['Dynadot', 'GoDaddy', 'GoDaddy · Team', 'Porkbun'],
  );
  assert.deepEqual(
    rows.map((a) => a.count),
    [4, 4, 1, 4],
  );
  assert.deepEqual(
    p.rows.filter((r) => belongsTo(r, account)).map((r) => r.name),
    ['team.net'],
  );
});
test('sync status distinguishes pending, failed, and checked accounts', () => {
  assert.equal(checkedLabel(null, false), 'Waiting for first sync');
  assert.match(checkedLabel(null, true), /Sync failed/);
  assert.equal(checkedLabel(1000, false, 121000), 'Synced 2 min ago');
});
