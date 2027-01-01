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
