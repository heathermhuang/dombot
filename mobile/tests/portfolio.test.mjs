import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sample, forecast, renewalRows, attention } from '../src/portfolio.ts';
test('forecast separates currencies, excludes conflicting names, unknown and stale estimates', () => {
  const row = sample().rows[0];
  const result = forecast([
    row,
    row,
    { ...row, name: 'second.net', price: { ...row.price, currency: 'HKD' } },
    { ...row, name: 'third.net', price: null },
    { ...row, name: 'fourth.net', price: { ...row.price, age: 'stale' } },
    { ...row, name: 'fifth.com' },
  ]);
  assert.deepEqual(result, {
    totals: [
      ['HKD', 18.99],
      ['USD', 18.99],
    ],
    unpriced: 4,
    duplicates: 1,
  });
});
test('renewal window starts today, includes the last day, and excludes sold or undated names', () => {
  const base = sample().rows[0];
  const rows = [
    null,
    '2026-12-25',
    '2026-12-26',
    '2027-01-25',
    '2027-01-26',
  ].map((expires) => ({ ...base, expires }));
  assert.deepEqual(
    renewalRows(
      [...rows, { ...rows[2], renewing: false }],
      30,
      '2026-12-26',
    ).map((r) => r.expires),
    ['2026-12-26', '2027-01-25'],
  );
});
test('handled reminders leave the queue and past expiry overrides auto-renew', () => {
  const p = sample();
  p.reminders[0].decision = { value: 'handled' };
  p.reminders[2].stage = 'past-expiry';
  assert.deepEqual(
    attention(p).map((r) => r.domain),
    ['mail.app', 'sdk.io'],
  );
});
