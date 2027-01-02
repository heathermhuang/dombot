import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sample,
  forecast,
  renewalRows,
  gaps,
  matchesView,
  priceExclusion,
  ambiguousNames,
  emptyView,
  restoreViews,
} from '../src/portfolio.ts';
import { warningTime, savedSummary } from '../src/reminder-plan.ts';
const [a, b, c] = sample().rows;
test('undated imports stay visible outside the forecast and out of Manual', () => {
  const row = {
    ...a,
    expires: null,
    renewal: null,
    auto: null,
    imported: true,
  };
  assert.equal(renewalRows([row], 30).length, 0);
  assert.equal(gaps([row]).length, 1);
  assert.equal(matchesView(row, { ...emptyView, auto: 'Off' }), false);
  assert.equal(matchesView(row, { ...emptyView, auto: 'Unknown' }), true);
  assert.equal(matchesView(row, { ...emptyView, when: 'Undated' }), true);
});
test('calendar explains exactly what was excluded', () => {
  const old = { ...b, price: { ...b.price, age: 'stale' } };
  const due = [a, old, c, c, { ...a, name: 'missing.io', price: null }];
  const conflict = ambiguousNames(due);
  assert.deepEqual(
    due.map((r) => priceExclusion(r, conflict)),
    [null, 'Outdated', 'Duplicate', 'Duplicate', 'No quote'],
  );
  assert.equal(forecast(due).unpriced, 4);
});
test('filters intersect across time, status, listing and currency without converting', () => {
  const view = {
    ...emptyView,
    auto: 'Off',
    when: '30 days',
    listing: 'Unlisted',
    min: '15',
    currency: 'USD',
  };
  assert.deepEqual(
    sample()
      .rows.filter((r) => matchesView(r, view))
      .map((r) => r.name),
    [a.name],
  );
  assert.equal(
    matchesView({ ...a, price: { ...a.price, currency: 'HKD' } }, view),
    false,
  );
  assert.equal(
    matchesView({ ...a, price: { ...a.price, age: 'stale' } }, view),
    false,
  );
  assert.deepEqual(restoreViews(JSON.stringify([view])), [view]);
  assert.deepEqual(restoreViews('broken'), []);
  assert.deepEqual(restoreViews('[{"when":"yesterday"}]'), []);
});
test('alert warning is delivered in waking hours before expiry, never after or repeatedly rescheduled', () => {
  const now = new Date(2027, 0, 1, 12).getTime();
  const end = new Date(2027, 0, 8, 3).getTime();
  const at = warningTime(end, now);
  assert.equal(new Date(at).getHours(), 9);
  assert.ok(at > now && at < end);
  assert.equal(warningTime(end, at + 1), null);
  assert.equal(warningTime(now, now), null);
  assert.equal(warningTime(undefined, now), null);
});
test('only a recent unexpired aggregate is available on startup', () => {
  const now = 200000000;
  const value = { total: 3, at: now - 1000, expires: now + 1000 };
  assert.deepEqual(savedSummary(JSON.stringify(value), now), value);
  for (const bad of [
    { ...value, expires: now },
    { ...value, at: now + 1 },
    { ...value, at: 1 },
    { ...value, total: -1 },
  ])
    assert.equal(savedSummary(JSON.stringify(bad), now), null);
});

test('imported registrars stay selectable without creating connected accounts', async () => {
  const { importedRegistrars } = await import('../src/portfolio.ts');
  const connected = {
    ...a,
    registrar: '101domain',
    accountId: '101domain',
    label: '101domain',
  };
  const imported = { ...connected, imported: true };
  const rows = [
    connected,
    imported,
    { ...imported, label: ' 101Domain ' },
    { ...imported, label: 'Imported', registrar: '' },
  ];
  const groups = importedRegistrars(rows);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].title, '101domain · Imported');
  assert.equal(groups[0].count, 2);
  const view = { ...emptyView, account: groups[0].id };
  assert.deepEqual(
    rows.map((r) => matchesView(r, view)),
    [false, true, true, false],
  );
  assert.deepEqual(
    rows.map((r) => matchesView(r, { ...emptyView, account: '101domain' })),
    [true, false, false, false],
  );
  assert.deepEqual(restoreViews(JSON.stringify([view])), [view]);
  assert.equal(groups[1].title, 'Imported · Registrar unknown');
});

test('a saved Home overview only restores validated counts for a large portfolio', async () => {
  const { homeCounts } = await import('../src/portfolio.ts');
  const rows = Array.from({ length: 995 }, (_, i) => ({
    ...a,
    name: 'test' + i + '.invalid',
    expires: i < 11 ? null : a.expires,
  }));
  const counts = homeCounts(rows);
  assert.deepEqual(counts, { due: 984, undated: 11, listed: 0 });
  const value = { at: 1000, expires: 3000, total: 995, counts };
  assert.deepEqual(
    savedSummary(JSON.stringify({ ...value, rows }), 2000),
    value,
  );
  assert.equal(
    savedSummary(
      JSON.stringify({ ...value, counts: { ...counts, due: 996 } }),
      2000,
    ).counts,
    undefined,
  );
  assert.equal(savedSummary(JSON.stringify(value), 3000), null);
});

test('quick filters keep imported or connected registrar scope, including activity', async () => {
  const { quickView, scopedActivity } = await import('../src/portfolio.ts');
  const rows = [
    {
      ...a,
      name: 'one.invalid',
      imported: true,
      label: '101domain',
      accountId: '101domain',
    },
    {
      ...b,
      name: 'two.invalid',
      imported: false,
      accountId: '101domain',
      label: '101domain',
    },
  ];
  const activity = [
    { domain: 'one.invalid', accountId: null },
    { domain: 'two.invalid', accountId: '101domain' },
    { domain: 'one.invalid', accountId: 'other' },
  ];
  for (const [account, index] of [
    ['import:101domain', 0],
    ['101domain', 1],
  ]) {
    const view = quickView({ ...emptyView, account, when: 'Undated' });
    assert.deepEqual(view, { ...emptyView, account });
    assert.deepEqual(
      rows.filter((row) => matchesView(row, view)),
      [rows[index]],
    );
    assert.deepEqual(scopedActivity({ rows, activity }, account), [
      activity[index],
    ]);
  }
  assert.deepEqual(scopedActivity({ rows, activity }, ''), activity);
  assert.deepEqual(scopedActivity({ rows, activity }, 'missing'), []);
});

test('Home keeps renewal counts when the public listing read is incomplete', async () => {
  const { homeCounts } = await import('../src/portfolio.ts');
  const counts = homeCounts([a, { ...b, expires: null }], true);
  assert.deepEqual(counts, { due: 1, undated: 1 });
  const value = { total: 2, at: 100, expires: 300, counts };
  assert.deepEqual(savedSummary(JSON.stringify(value), 200), value);
});
