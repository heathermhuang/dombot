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

const dynadot =
  '\uFEFFDomain,Renewal Status,Punycode,Expiration Date,Expiration Date Timestamp,Name Server,Locked,Privacy,Registration Date,Registration Date,Folder,Admin Email,Domain Note\r\n';
const record =
  'example.io,auto renew,,2021/11/24 11:43 PST,1637783035000,NS: ns1.example.net,yes,full,2020/11/24 11:43 PST,1606247035000,Private,owner@example.com,"Private, note"';
test('Dynadot exports preserve calendar expiry and discard unrelated account data', () => {
  const rows = parseList(
    dynadot +
      record +
      '\r\n' +
      record
        .replace('example.io', 'second.net')
        .replace('auto renew', 'do not renew'),
  );
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), [
    { domain: 'example.io', expirationDate: '2021-11-24', autoRenew: true },
    { domain: 'second.net', expirationDate: '2021-11-24', autoRenew: false },
  ]);
  assert.equal(
    parseList(dynadot + record.replace('auto renew', 'manual renew'))[0]
      .autoRenew,
    false,
  );
  assert.equal(
    parseList(dynadot + record.replace('auto renew', ''))[0].autoRenew,
    undefined,
  );
});
test('dedicated file picker accepts only the Dynadot format and checks conflicting fields', () => {
  assert.throws(() => parseList('Domain\nexample.net', true), /Dynadot export/);
  assert.throws(
    () =>
      parseList(
        dynadot + record.replace('auto renew,,', 'auto renew,other.net,'),
        true,
      ),
    /Punycode/,
  );
  assert.equal(parseList(dynadot + record, true)[0].domain, 'example.io');
});
test('Dynadot imports fail closed on ambiguous columns, dates, duplicates and unsupported statuses', () => {
  for (const text of [
    dynadot + record.replace('2021/11/24', '2021/02/31'),
    dynadot + record.replace('auto renew', 'pending'),
    dynadot + record + '\n' + record,
    dynadot.replace('Name Server', 'Domain') + record,
    dynadot + record + ',extra',
    dynadot.replace('Punycode', 'Unexpected') + record,
  ])
    assert.throws(() => parseList(text));
});

test('Dynadot rejects mismatched IDNs and ignores tabs in private notes', () => {
  const idn = record.replace(
    'example.io,auto renew,,',
    'münich.de,auto renew,xn--mnich-kva.de,',
  );
  assert.equal(parseList(dynadot + idn, true)[0].domain, 'xn--mnich-kva.de');
  assert.throws(
    () =>
      parseList(dynadot + idn.replace('xn--mnich-kva.de', 'other.com'), true),
    /Punycode/,
  );
  assert.equal(
    parseList(
      dynadot + record.replace('Private, note', 'Private\tnote'),
      true,
    )[0].domain,
    'example.io',
  );
});
