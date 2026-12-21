import { Namespace } from '../storage/namespace';
import { reconcile } from '../../shared/renewal-selection';
import {
  type EvidenceAction,
  type Candidate,
  type Evidence,
  type Inbox,
  type Reference,
  type TianhuCheck,
  type TianhuResult,
} from '../../shared/renewal-evidence';
import { toAscii, isDomainKey } from '../../shared/domain-name';
import type { RenewalPricing } from '../../shared/ipc';
import { tldOf } from '../../shared/tlds';
import { encodeHex } from '../../shared/hex';
import { broadcastPortfolioChanged } from '../events';

export const EVIDENCE_NAMESPACE = 'renewal-evidence';
const history = new Namespace<Evidence[]>(EVIDENCE_NAMESPACE);
// Mail capabilities and consent to share a name never travel in backups.
const options = new Namespace<Inbox>('renewal-evidence-options', {
  local: true,
});
const checks = new Namespace<Reference>('renewal-comparisons', {
  local: true,
  cache: true,
});
const tianhuChecks = new Namespace<TianhuCheck>('renewal-tianhu', {
  local: true,
  cache: true,
});
type TianhuLookup = (domain: string) => Promise<TianhuResult>;
let lookupTianhu: TianhuLookup | undefined;
export function configureTianhu(lookup: TianhuLookup | undefined) {
  lookupTianhu = lookup;
}
type Rate = {
  amount: number;
  currency: string;
  at: number;
  previous?: { amount: number; currency: string; at: number };
};
const rates = new Namespace<Rate>('renewal-rate-history', {
  cache: true,
  local: true,
});
const rateKey = (p: RenewalPricing) =>
  JSON.stringify([
    p.accountId ?? null,
    p.registrar,
    p.source,
    tldOf(toAscii(p.domain)),
  ]);
export async function trackRenewalRates(
  prices: Record<string, RenewalPricing>,
) {
  const seen = new Set<string>();
  for (const p of Object.values(prices)) {
    if (
      (p.source !== 'base' && p.source !== 'tld') ||
      p.renewal == null ||
      !Number.isFinite(p.renewal)
    )
      continue;
    const id = rateKey(p);
    if (seen.has(id)) continue;
    seen.add(id);
    const prior = rates.get(id);
    if (prior && prior.amount === p.renewal && prior.currency === p.currency)
      continue;
    await rates.set(id, {
      amount: p.renewal,
      currency: p.currency,
      at: Date.now(),
      ...(prior
        ? {
            previous: {
              amount: prior.amount,
              currency: prior.currency,
              at: prior.at,
            },
          }
        : {}),
    });
  }
}
const day = 86400000;
const state = (): Inbox =>
  options.get('options') ?? { watching: [], pending: [] };
const keyOf = (p: RenewalPricing) =>
  JSON.stringify([p.accountId ?? null, p.registrar, toAscii(p.domain)]);
export function validHistoryKey(key: string) {
  try {
    const v: unknown = JSON.parse(key);
    return (
      Array.isArray(v) &&
      v.length === 3 &&
      (v[0] === null || (typeof v[0] === 'string' && v[0].length <= 160)) &&
      typeof v[1] === 'string' &&
      v[1].length <= 160 &&
      typeof v[2] === 'string' &&
      isDomainKey(v[2]) &&
      JSON.stringify(v) === key
    );
  } catch {
    return false;
  }
}
export function withEvidence(p: RenewalPricing) {
  if (!history.loaded) return p;
  const key = keyOf(p);
  const rate =
    p.source === 'tld' || p.source === 'base'
      ? rates.get(rateKey(p))
      : undefined;
  if (
    rate?.previous &&
    rate.amount === p.renewal &&
    rate.currency === p.currency
  )
    p = { ...p, previousQuote: rate.previous };
  const tianhu = state().tianhu?.includes(key)
    ? tianhuChecks.get(key)
    : undefined;
  return reconcile(
    tianhu ? { ...p, tianhu } : p,
    history.get(key) ?? [],
    checks.get(key),
  );
}

export function forgetEvidence(domain: string) {
  const name = toAscii(domain);
  for (const k of Object.keys(history.all()))
    if (JSON.parse(k)[2] === name) void history.delete(k);
  for (const k of Object.keys(checks.all()))
    if (JSON.parse(k)[2] === name) void checks.delete(k);
  for (const k of Object.keys(tianhuChecks.all()))
    if (JSON.parse(k)[2] === name) void tianhuChecks.delete(k);
  void options.update('options', (o) =>
    o
      ? {
          ...o,
          tianhu: o.tianhu?.filter((k) => JSON.parse(k)[2] !== name),
          watching: o.watching.filter((k) => JSON.parse(k)[2] !== name),
          pending: o.pending.filter((r) => r.name !== name),
        }
      : undefined,
  );
}

async function readPublic(path: string) {
  const response = await fetch('https://www.cheapest.domains/api/v1/' + path, {
    method: 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(6000),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw Error('Comparison service unavailable');
  const result = await response.text();
  if (result.length > 300000) throw Error('Comparison response too large');
  return JSON.parse(result);
}
export async function comparePrice(
  p: RenewalPricing,
  now = Date.now(),
): Promise<Reference> {
  const domain = toAscii(p.domain),
    tld = tldOf(domain);
  if (!isDomainKey(domain) || !tld || !domain.endsWith('.' + tld))
    throw Error('Unsupported extension');
  const data = await readPublic(
    'availability?' +
      new URLSearchParams({ name: domain.slice(0, -tld.length - 1), tld }),
  );
  const checked = Date.parse(data?.checkedAt);
  if (
    data.domain !== domain ||
    !Number.isFinite(checked) ||
    checked > Date.now() + 60000 ||
    checked < now - 30 * day
  )
    throw Error('Invalid domain response');
  const ref: Reference = {
    premium: typeof data.premium === 'boolean' ? data.premium : null,
    checked,
  };
  if (ref.premium !== false) return ref;
  const catalogue = await readPublic('tlds/' + encodeURIComponent(tld));
  const offer = Array.isArray(catalogue.offers)
    ? catalogue.offers.find(
        (o: { registrarId: string }) => o.registrarId === p.registrar,
      )
    : undefined;
  const fetched = Date.parse(offer?.fetchedAt);
  if (
    offer?.tld === tld &&
    offer.currency === 'USD' &&
    offer.stale === false &&
    !offer.pricingBasis &&
    offer.minimumTermYears === 1 &&
    Number.isSafeInteger(offer.renewalCents) &&
    offer.renewalCents > 0 &&
    offer.renewalCents <= 100000000 &&
    fetched > now - 7 * day &&
    fetched <= Date.now() + 60000
  ) {
    ref.standard = offer.renewalCents / 100;
    ref.fetched = fetched;
  }
  return ref;
}
async function refresh(p: RenewalPricing) {
  const key = keyOf(p),
    prior = checks.get(key);
  let value: Reference;
  try {
    value = await comparePrice(p);
  } catch {
    value = { ...(prior ?? { premium: null, checked: 0 }), error: true };
  }
  if (!state().watching.includes(key)) return;
  await checks.set(key, {
    ...value,
    attempted: Date.now(),
    ...(value.standard && prior?.standard && prior.standard !== value.standard
      ? { previous: prior.standard }
      : prior?.previous
        ? { previous: prior.previous }
        : {}),
  });
}
async function refreshTianhu(p: RenewalPricing) {
  const key = keyOf(p);
  if (!lookupTianhu || !state().tianhu?.includes(key)) return;
  let value: TianhuCheck;
  try {
    const result = await lookupTianhu(toAscii(p.domain));
    const checked = Date.now();
    value = { attempted: checked, quote: { ...result, checked } };
  } catch {
    value = {
      attempted: Date.now(),
      quote: tianhuChecks.get(key)?.quote,
      error: true,
    };
  }
  if (state().tianhu?.includes(key)) await tianhuChecks.set(key, value);
}
// Bound scheduled work independently of portfolio size. Never send a name
// before its owner has opted in, or re-enable consent from a portable backup.
export async function refreshComparisons(
  prices: () => Record<string, RenewalPricing>,
  ran = false,
) {
  if (ran) await trackRenewalRates(prices());
  const names = state().tianhu ?? [];
  if (!state().watching.length && !names.length) return;
  const index = new Map(Object.values(prices()).map((p) => [keyOf(p), p]));
  const due = state()
    .watching.map((k) => index.get(k))
    .filter(
      (p): p is RenewalPricing =>
        !!p && Date.now() - (checks.get(keyOf(p))?.attempted ?? 0) >= day,
    );
  const pending = names
    .map((k) => index.get(k))
    .filter(
      (p): p is RenewalPricing =>
        !!p && Date.now() - (tianhuChecks.get(keyOf(p))?.attempted ?? 0) >= day,
    );
  const tasks = [
    ...due.slice(0, pending.length ? 1 : 2).map(refresh),
    ...pending.slice(0, due.length ? 1 : 2).map(refreshTianhu),
  ];
  await Promise.all(tasks);
  if (tasks.length) broadcastPortfolioChanged();
}
const same = (a: Evidence | Candidate, b: Evidence | Candidate) =>
  JSON.stringify(a) === JSON.stringify(b);
export async function manageEvidence(
  input: EvidenceAction,
  prices: () => Record<string, RenewalPricing>,
): Promise<Inbox> {
  if (input.action === 'list') return state();
  if (input.action === 'receive') {
    if (!state().token || state().token !== input.token)
      throw Error('Invalid receipt address');
    const held = new Set(Object.values(prices()).map((p) => toAscii(p.domain)));
    await options.update('options', (current) => {
      if (!current?.token || current.token !== input.token)
        throw Error('Receipt inbox disabled');
      const pending = current.pending.slice();
      for (const row of input.rows) {
        if (!held.has(row.name) || pending.some((x) => same(x, row))) continue;
        // Repeated dashboard visits must not fill an inbox with the same fee.
        // Never replace a newer observation or silently discard an item.
        const index =
          row.record.kind === 'snapshot'
            ? pending.findIndex(
                (x) =>
                  x.name === row.name &&
                  x.record.kind === 'snapshot' &&
                  x.record.currency === row.record.currency &&
                  x.record.amount === row.record.amount,
              )
            : -1;
        if (index >= 0) {
          if (row.record.at > pending[index].record.at) pending[index] = row;
        } else pending.push(row);
      }
      if (pending.length > 100)
        throw Error('Review pending renewal records before adding more');
      return { ...current, pending };
    });
    return { watching: [], pending: [] };
  }
  if (input.action === 'inbox') {
    const token = input.enable
      ? encodeHex(crypto.getRandomValues(new Uint8Array(12)))
      : undefined;
    await options.update('options', (current) => ({
      ...(current ?? state()),
      token,
    }));
  } else if (input.action === 'dismiss') {
    await options.update('options', (current) =>
      current
        ? {
            ...current,
            pending: current.pending.filter((r) => !same(r, input.row)),
          }
        : undefined,
    );
  } else {
    const map = prices();
    if (!Object.hasOwn(map, input.key))
      throw Error('Select a current holding in this portfolio');
    const price = map[input.key],
      key = keyOf(price);
    if (input.action === 'tianhu') {
      if (input.enable && !lookupTianhu) throw Error('Tian.hu is unavailable');
      await options.update('options', (current) => {
        const o = current ?? state(),
          names = new Set(o.tianhu);
        if (input.enable) names.add(key);
        else names.delete(key);
        if (names.size > 50)
          throw Error('Up to 50 Tian.hu checks per portfolio');
        return { ...o, tianhu: names.size ? [...names] : undefined };
      });
      if (!input.enable) await tianhuChecks.delete(key);
      else if (Date.now() - (tianhuChecks.get(key)?.attempted ?? 0) > 600000)
        await refreshTianhu(price);
    } else if (input.action === 'compare') {
      await options.update('options', (current) => {
        const o = current ?? state(),
          watching = new Set(o.watching);
        if (input.enable) watching.add(key);
        else watching.delete(key);
        if (watching.size > 50)
          throw Error('Up to 50 independent checks per portfolio');
        return { ...o, watching: [...watching] };
      });
      if (input.enable) {
        if (Date.now() - (checks.get(key)?.attempted ?? 0) > 600000)
          await refresh(price);
      } else await checks.delete(key);
    } else {
      const record = input.record;
      await history.update(key, (current) => {
        const rows = current ?? [];
        if (input.action === 'remove') {
          const next = rows.filter((r) => !same(r, record));
          return next;
        }
        if (rows.some((r) => same(r, record))) return rows;
        if (rows.length >= 100) throw Error('Remove an older record first');
        return [...rows, record].sort((a, b) => b.at - a.at);
      });
      if (input.action === 'add' && state().pending.length)
        await options.update('options', (o) =>
          o
            ? {
                ...o,
                pending: o.pending.filter(
                  (row) =>
                    row.name !== toAscii(price.domain) ||
                    !same(row.record, record),
                ),
              }
            : undefined,
        );
    }
  }
  broadcastPortfolioChanged();
  return state();
}
