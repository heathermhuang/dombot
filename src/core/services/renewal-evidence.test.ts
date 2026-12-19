import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryDocStore } from '../storage/doc-store';
import {
  configureStore,
  flushWrites,
  hydrateStores,
  exportNamespaces,
} from '../storage/namespace';
import {
  manageEvidence,
  withEvidence,
  comparePrice,
  refreshComparisons,
  trackRenewalRates,
} from './renewal-evidence';
import {
  parseRenewalLines,
  evidenceSchema,
} from '../../shared/renewal-evidence';
import { reconcile } from '../../shared/renewal-selection';
import type { RenewalPricing } from '../../shared/ipc';
import { buildBundle, parseBundle } from '../storage/bundle';
const now = Date.now(),
  day = 86400000,
  receipt = {
    kind: 'paid' as const,
    amount: 89,
    currency: 'USD' as const,
    at: now - 30 * day,
  };
const p: RenewalPricing = {
  domain: 'sample.app',
  accountId: 'a',
  registrar: 'dynadot',
  source: 'api',
  renewal: 74,
  currency: 'USD',
  observedAt: now - 1000,
};
const key = 'a:sample.app';
const prices = () => ({ [key]: p });
beforeEach(async () => {
  configureStore(new MemoryDocStore());
  await hydrateStores();
});
afterEach(async () => {
  await flushWrites();
  vi.unstubAllGlobals();
});
it('separates exactly matched historical fees, manual overrides, upcoming notices and stale observations', () => {
  const notice = {
    ...receipt,
    kind: 'notice' as const,
    amount: 95,
    at: now - 1,
    until: now + day,
  };
  expect(reconcile(p, [receipt, notice])).toMatchObject({
    source: 'api',
    renewal: 74,
    lastPaid: receipt,
    upcoming: notice,
    conflict: true,
    priceAge: 'current',
  });
  expect(reconcile({ ...p, source: 'manual' }, [receipt])).toMatchObject({
    source: 'manual',
    renewal: 74,
  });
  const stale = { ...p, observedAt: now - day * 31 };
  expect(reconcile(stale, [receipt, notice])).toMatchObject({
    source: 'notice',
    renewal: 95,
    savedQuote: { amount: 74 },
    priceAge: 'estimate',
  });
  expect(
    reconcile(stale, [receipt, notice], undefined, now + 2 * day),
  ).toMatchObject({
    source: 'paid',
    renewal: 89,
    observedAt: receipt.at,
    priceAge: 'estimate',
  });
  expect(
    reconcile({ ...p, source: 'portal', observedAt: now - 2 * day }, [receipt]),
  ).toMatchObject({ source: 'portal', priceAge: 'stale' });
  expect(
    reconcile({ ...p, source: 'base' }, [], {
      premium: true,
      checked: now,
      standard: 15,
      fetched: now,
    }),
  ).toMatchObject({ source: 'unavailable', renewal: null });
  expect(
    reconcile({ ...p, source: 'base' }, [], {
      premium: false,
      checked: now,
      standard: 15,
      fetched: now,
    }),
  ).toMatchObject({ source: 'external', renewal: 15, priceAge: 'estimate' });
});
it('validates amounts, periods and dated receipts, ignoring ambiguous notices, privacy charges and transfers', () => {
  for (const v of [0, -1, NaN, Infinity, 1.123])
    expect(evidenceSchema.safeParse({ ...receipt, amount: v }).success).toBe(
      false,
    );
  expect(evidenceSchema.safeParse({ ...receipt, at: now + day }).success).toBe(
    false,
  );
  expect(evidenceSchema.safeParse({ ...receipt, kind: 'notice' }).success).toBe(
    false,
  );
  for (const line of [
    'sample.app - Domain Renewal 1 year ($89.00)$89.00',
    'Domain Renewal sample.app 1 1 year $89.00 $89.00',
    'Final Cost Product Renewal Duration Price sample.app 1 year $89.00 ICANN Fee $0.00',
    'renewal, sample.app, 1, USD, 89.00',
  ])
    expect(parseRenewalLines(line, receipt.at)).toEqual([
      { name: 'sample.app', record: receipt },
    ]);
  for (const line of [
    'Domain Privacy for sample.app 1 year $89.00',
    'sample.app - Domain transfer extend 1 year ($89.00)$89.00',
    'domain(s) - one.app, two.app The total price to renew is: $99.00 within 5 days',
    'sample.app - Domain Renewal 2 years ($89.00)$89.00',
    'sample.app - Domain Renewal 1 year ($8,9)$8,9',
  ])
    expect(parseRenewalLines(line, now)).toEqual([]);
  expect(
    parseRenewalLines(
      'within 5 days for domain(s) - sample.app The total price to renew is: $89.00',
      now,
    )[0].record.kind,
  ).toBe('notice');
});
it('keeps data scoped across accounts, deduplicates inputs, checks backups, and supports removal', async () => {
  for (let i = 0; i < 2; i++)
    await manageEvidence({ action: 'add', key, record: receipt }, prices);
  await hydrateStores();
  expect(withEvidence(p).records).toEqual([receipt]);
  expect(withEvidence({ ...p, accountId: 'b' }).records).toBeUndefined();
  await expect(
    manageEvidence({ action: 'add', key: 'other', record: receipt }, prices),
  ).rejects.toThrow();
  const b = buildBundle({ version: '1', platform: 'web' });
  expect(parseBundle(JSON.stringify(b)).version).toBe(21);
  expect(parseBundle(JSON.stringify({ ...b, version: 20 })).version).toBe(21);
  const data = Object.values(
    b.namespaces['renewal-evidence'],
  )[0] as (typeof receipt)[];
  data[0] = { ...receipt, amount: -1 };
  expect(() => parseBundle(JSON.stringify(b))).toThrow();
  await hydrateStores();
  await manageEvidence({ action: 'remove', key, record: receipt }, prices);
  await hydrateStores();
  expect(withEvidence(p).records).toBeUndefined();
});
it('only stages matched inbound rows, supports revocation and never exports capabilities', async () => {
  const { token } = await manageEvidence(
    { action: 'inbox', enable: true },
    prices,
  );
  const row = { name: 'sample.app', record: receipt },
    action = {
      action: 'receive' as const,
      token: token!,
      rows: [row, { ...row, name: 'other.app' }],
    };
  await expect(
    manageEvidence({ ...action, token: 'wrong' }, prices),
  ).rejects.toThrow();
  for (let i = 0; i < 2; i++) await manageEvidence(action, prices);
  expect((await manageEvidence({ action: 'list' }, prices)).pending).toEqual([
    row,
  ]);
  expect(withEvidence(p).records).toBeUndefined();
  expect(JSON.stringify(exportNamespaces())).not.toContain(token);
  await manageEvidence({ action: 'inbox', enable: false }, prices);
  await expect(manageEvidence(action, prices)).rejects.toThrow();
});
it('only compares opted-in names and declines expired, sampled and mismatched standard prices', async () => {
  const external = vi.fn(async (url: string) =>
    url.includes('availability')
      ? Response.json({
          domain: 'sample.app',
          premium: false,
          checkedAt: new Date(now),
        })
      : Response.json({
          offers: [
            {
              tld: 'app',
              registrarId: 'dynadot',
              currency: 'USD',
              minimumTermYears: 1,
              stale: false,
              pricingBasis: 'sampled_standard',
              fetchedAt: new Date(now),
              renewalCents: 1450,
            },
          ],
        }),
  );
  vi.stubGlobal('fetch', external);
  await refreshComparisons(prices);
  expect(external).not.toHaveBeenCalled();
  await manageEvidence({ action: 'compare', key, enable: true }, prices);
  expect(external).toHaveBeenCalledTimes(2);
  expect(withEvidence(p).reference?.standard).toBeUndefined();
  await manageEvidence({ action: 'compare', key, enable: false }, prices);
  expect(withEvidence(p).reference).toBeUndefined();
  external.mockResolvedValueOnce(
    Response.json({
      domain: 'other.app',
      premium: true,
      checkedAt: new Date(now),
    }),
  );
  await expect(comparePrice(p)).rejects.toThrow();
});
it('retains the previous extension rate on change, independently per account', async () => {
  const first = { ...p, source: 'tld' as const, renewal: 20 };
  await trackRenewalRates({ [key]: first });
  await trackRenewalRates({ [key]: { ...first, renewal: 35 } });
  expect(withEvidence({ ...first, renewal: 35 })).toMatchObject({
    previousQuote: { amount: 20 },
    conflict: true,
  });
  expect(
    withEvidence({ ...first, accountId: 'sibling', renewal: 35 }).previousQuote,
  ).toBeUndefined();
});
