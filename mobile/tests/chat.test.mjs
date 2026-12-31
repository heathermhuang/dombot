import test from 'node:test';
import assert from 'node:assert/strict';
import { sample, prompts } from '../src/portfolio.ts';
import { sampleAnswer, describe } from '../src/chat.ts';

test('chat refines the last selection and starts a fresh search independently', () => {
  const { rows } = sample();
  const first = sampleAnswer(prompts[0], rows);
  assert.equal(first.total, 5);
  const second = sampleAnswer(
    'Only those with auto-renew off?',
    rows,
    first.criteria,
  );
  assert.deepEqual(second.criteria, { days: 30, autoRenew: false });
  assert.match(
    describe(second),
    /2 domains expiring in the next 30 days with auto-renew off.*33\.24/,
  );
  assert.equal(sampleAnswer('Only .io?', rows, second.criteria).total, 0);
  assert.equal(
    sampleAnswer('Show my .io domains', rows, second.criteria).total,
    3,
  );
  assert.throws(() => sampleAnswer('buy them', rows));
});
test('no misleading combined cost for pages, unresolved duplicate holdings, stale prices or mixed currencies', () => {
  const a = sampleAnswer(prompts[0], sample().rows);
  assert.match(describe(a), /4 of 5/);
  assert.doesNotMatch(describe({ ...a, total: 41 }), /USD/);
  a.rows[1].renewalPrice.currency = 'EUR';
  assert.match(describe(a), /USD.*EUR/);
  a.rows[1].renewalPrice.priceAge = 'stale';
  a.rows[4].domainName = a.rows[2].domainName;
  assert.match(describe(a), /3 of 5.*104\.99/);
  a.rows[4].accountId = a.rows[2].accountId;
  assert.match(describe(a), /1 of 5.*18\.99/);
  assert.doesNotMatch(describe(a), /EUR/);
});
