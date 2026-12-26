import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRows, parseList } from '../src/setup-input.ts';
import { localDates } from '../src/reminder-plan.ts';

test('manual setup validates dates and renewal details without silently changing a name', () => {
  assert.equal(
    checkRows([{ domain: ' Example.NET ' }])[0].domain,
    'example.net',
  );
  for (const row of [
    { domain: 'https://example.net' },
    { domain: 'example.net', expirationDate: '2027-02-29' },
    { domain: 'example.net', amount: '5' },
    { domain: 'example.net', amount: '-2', currency: 'USD' },
  ])
    assert.throws(() => checkRows([row]));
});
test('list review supports paste and quoted CSV, refuses unknown fields and duplicates', () => {
  assert.equal(parseList('one.com\n\ntwo.net').length, 2);
  const [record] = parseList(
    'Domain,Expiration date,Registrar,Renewal price,Currency,Auto-renew\r\nexample.net,2027-09-11,"Personal, work",13.50,usd,no',
  );
  assert.equal(record.registrarLabel, 'Personal, work');
  assert.equal(record.autoRenew, false);
  assert.equal(record.currency, 'USD');
  for (const text of [
    'one.com\nONE.com',
    'Domain,Password\ntest.org,value',
    'Domain,Auto-renew\none.com,?',
    'not a domain',
    Array.from({ length: 101 }, (_, i) => i + '.net').join('\n'),
  ])
    assert.throws(() => parseList(text));
});
test('local reminders group by day at 9 am and expire with the session', () => {
  const row = {
    date: '2027-01-04',
    autoRenew: false,
    stale: false,
    decision: null,
  };
  const now = new Date(2027, 0, 1, 10).getTime(),
    end = new Date(2027, 0, 4, 8).getTime();
  assert.deepEqual(
    localDates([row, row], end, now),
    [2, 3].map((d) => new Date(2027, 0, d, 9).getTime()),
  );
  assert.deepEqual(
    localDates(
      [
        { ...row, autoRenew: true },
        { ...row, stale: true },
        { ...row, decision: {} },
      ],
      end,
      now,
    ),
    [],
  );
  assert.deepEqual(localDates([row], now, now), []);
});
