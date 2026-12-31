import { clearRegistrarCaches, clearAll } from './cache';
import { vi, it, expect, beforeEach, afterEach } from 'vitest';
import { MemoryDocStore } from '../storage/doc-store';
import {
  configureStore,
  flushWrites,
  hydrateStores,
  exportNamespaces,
} from '../storage/namespace';
import {
  configureTianhu,
  manageEvidence,
  withEvidence,
  refreshComparisons,
} from './renewal-evidence';
import { reconcile } from '../../shared/renewal-selection';
import type { RenewalPricing } from '../../shared/ipc';
const p: RenewalPricing = {
  domain: 'sample.app',
  accountId: 'a',
  registrar: 'dynadot',
  source: 'base',
  currency: 'USD',
  renewal: 14,
};
const key = 'a:sample.app',
  prices = () => ({ [key]: p }),
  now = Date.now(),
  day = 86400000;
const quote = { premium: true, renewal: 150, checked: now };
const checked = { ...p, tianhu: { quote, attempted: now } };
const toggle = (enable: boolean) =>
  manageEvidence({ action: 'tianhu', key, enable }, prices);
beforeEach(async () => {
  configureStore(new MemoryDocStore());
  await hydrateStores();
});
afterEach(async () => {
  configureTianhu(undefined);
  vi.useRealTimers();
  await flushWrites();
});
it('keeps individual registrar and manual prices, original dates, currencies and confirmed records', () => {
  for (const source of ['manual', 'api', 'portal'] as const)
    for (const observedAt of [now - 1, now - day * 96]) {
      const input = {
        ...checked,
        source,
        observedAt,
        currency: 'EUR',
        renewal: 40,
      };
      expect(reconcile(input, [], undefined, now)).toMatchObject(input);
    }
  expect(
    reconcile(
      checked,
      [{ kind: 'paid', at: now - 1, currency: 'GBP', amount: 78 }],
      undefined,
      now,
    ),
  ).toMatchObject({ source: 'paid', renewal: 78 });
});
it('uses only a fresh estimate and blocks generic rates on premium, missing amount or disagreement', () => {
  for (const source of ['unavailable', 'base', 'tld'] as const) {
    const current = {
      ...checked,
      source,
      renewal: source === 'unavailable' ? null : 14,
    };
    expect(reconcile(current, [], undefined, now)).toMatchObject({
      source: 'external',
      currency: 'USD',
      renewal: 150,
      tianhuEstimate: true,
      priceAge: 'estimate',
      confidence: 'estimated',
    });
    expect(reconcile(current, [], undefined, now + day)).toMatchObject({
      source: 'unavailable',
      renewal: null,
    });
  }
  expect(
    reconcile(
      {
        ...checked,
        tianhu: { attempted: now, quote: { ...quote, renewal: null } },
      },
      [],
      undefined,
      now,
    ).renewal,
  ).toBeNull();
  const standard = {
    ...checked,
    tianhu: { attempted: now, quote: { ...quote, premium: false } },
  };
  expect(
    reconcile({ ...standard, source: 'tld' }, [], undefined, now).renewal,
  ).toBe(14);
  expect(
    reconcile(standard, [], { premium: true, checked: now }, now),
  ).toMatchObject({ renewal: null, conflict: true });
  expect(reconcile(standard, [], undefined, now).renewal).toBe(150);
});
it('requires a current selection, scopes by account, skips backups, cools down and forgets on stop', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  const lookup = vi
    .fn()
    .mockResolvedValueOnce({ premium: true, renewal: 150 })
    .mockRejectedValue(Error('offline'));
  configureTianhu(lookup);
  await expect(
    manageEvidence({ action: 'tianhu', key: 'other', enable: true }, prices),
  ).rejects.toThrow();
  await refreshComparisons(prices);
  expect(lookup).not.toHaveBeenCalled();
  await toggle(true);
  expect(lookup).toHaveBeenCalledWith('sample.app');
  await toggle(true);
  await refreshComparisons(prices);
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(withEvidence(p).renewal).toBe(150);
  expect(withEvidence({ ...p, accountId: 'b' }).renewal).toBe(14);
  expect(Object.keys(exportNamespaces())).not.toContain('renewal-tianhu');
  vi.setSystemTime(now + day);
  await refreshComparisons(prices);
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(withEvidence(p)).toMatchObject({
    renewal: null,
    tianhu: { error: true, quote: { checked: now } },
  });
  await toggle(false);
  expect(withEvidence(p)).toEqual(p);
  vi.setSystemTime(now + day * 2);
  await refreshComparisons(prices);
  expect(lookup).toHaveBeenCalledTimes(2);
});

it('keeps an imported name’s estimate through startup without registrar credentials, but clears it on explicit cache reset', async () => {
  configureTianhu(async () => ({ premium: true, renewal: 150 }));
  const imported = {
    ...p,
    accountId: undefined,
    registrar: '',
    source: 'unavailable' as const,
    renewal: null,
  };
  await manageEvidence(
    { action: 'tianhu', enable: true, key: ':sample.app' },
    () => ({ ':sample.app': imported }),
  );
  clearRegistrarCaches();
  await flushWrites();
  await hydrateStores();
  expect(withEvidence(imported).renewal).toBe(150);
  clearAll();
  expect(withEvidence(imported).renewal).toBeNull();
});
