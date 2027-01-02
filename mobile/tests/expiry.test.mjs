import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestedExpiry } from '../src/expiry.ts';

test('propose a current expiry for the selected name only, preserving source', () => {
  const row = { domain: 'one.example', expirationDate: '2027-05-06' };
  const check = (changes) =>
    suggestedExpiry(
      row.domain,
      { row, status: 'found', ...changes },
      '2027-01-01',
    );
  assert.deepEqual(check({}), { date: '2027-05-06', source: 'RDAP' });
  assert.deepEqual(check({ source: 'WHOIS' }), {
    date: '2027-05-06',
    source: 'WHOIS',
  });
  assert.equal(check({ status: 'notFound' }), undefined);
  assert.equal(check({ row: { ...row, domain: 'other.example' } }), undefined);
  for (const expirationDate of [
    '2026-12-31',
    '2027-02-29',
    'tomorrow',
    null,
    undefined,
  ])
    assert.equal(check({ row: { ...row, expirationDate } }), undefined);
});
