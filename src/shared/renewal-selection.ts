import type { RenewalPricing } from './ipc';
import type { Reference, Evidence } from './renewal-evidence';
import { renewalPriceAge } from './renewal-price-age';
export function reconcile(
  p: RenewalPricing,
  records: Evidence[],
  reference?: Reference,
  now = Date.now(),
): RenewalPricing {
  if (!records.length && !reference && !p.previousQuote && !p.tianhu) return p;
  const quote = p.tianhu?.quote;
  const fresh =
    quote && quote.checked <= now && now - quote.checked < 86400000
      ? quote
      : undefined;
  const disagreement =
    !!quote &&
    reference?.premium != null &&
    reference.premium !== quote.premium;
  const latest = (k: Evidence['kind']) =>
    records
      .filter((x) => x.kind === k && x.at <= now)
      .sort((a, b) => b.at - a.at)[0];
  const paid = latest('paid'),
    notice = latest('notice'),
    external = latest('external'),
    snapshot = latest('snapshot');
  const upcoming =
    notice && notice.until! > now && (!paid || paid.at < notice.at)
      ? notice
      : undefined;
  const valid =
    p.renewal != null && Number.isFinite(p.renewal) && p.renewal >= 0;
  const exact = valid && (p.source === 'api' || p.source === 'portal');
  const manual = valid && p.source === 'manual';
  const current = exact && renewalPriceAge(p, now) === 'current';
  const recent = [paid, snapshot]
    .filter((v): v is Evidence => !!v)
    .sort((a, b) => b.at - a.at)[0];
  // A newly confirmed dashboard fee can supersede an older portal
  // observation, while a current API quote and a manual price keep priority.
  const newerSnapshot =
    p.source === 'portal' && snapshot && snapshot.at > (p.observedAt ?? 0)
      ? snapshot
      : undefined;
  const best = manual
    ? undefined
    : current
      ? newerSnapshot
      : (upcoming ??
        (recent && (!exact || recent.at > (p.observedAt ?? 0))
          ? recent
          : undefined) ??
        (!exact ? external : undefined));
  const result: RenewalPricing = {
    ...p,
    ...(quote && !fresh ? { tianhuExpired: true } : {}),
    records,
    reference,
    lastPaid: paid,
    upcoming,
  };
  if (best) {
    result.source = best.kind;
    result.currency = best.currency;
    result.renewal = best.amount;
    result.observedAt = best.at;
    if (exact)
      result.savedQuote = {
        source: p.source,
        amount: p.renewal!,
        currency: p.currency,
        at: p.observedAt,
      };
  } else if (!manual && !exact) {
    // A name-specific premium warning rules out every generic extension rate.
    // Keep the warning after an outage, but never renew an estimate's timestamp.
    if (
      fresh?.renewal &&
      (fresh.premium ||
        (reference?.premium !== true && (p.source !== 'tld' || !valid)))
    ) {
      result.source = 'external';
      result.currency = 'USD';
      result.renewal = fresh.renewal;
      result.observedAt = fresh.checked;
      result.tianhuEstimate = true;
    } else if (reference?.premium === true || quote?.premium) {
      result.source = 'unavailable';
      result.renewal = null;
      result.observedAt = undefined;
    } else if (
      reference?.premium === false &&
      reference.standard &&
      reference.fetched &&
      now - reference.fetched < 7 * 86400000 &&
      now - reference.checked < 86400000 &&
      p.source !== 'tld'
    ) {
      result.source = 'external';
      result.currency = 'USD';
      result.renewal = reference.standard;
      result.observedAt = reference.fetched;
    }
  }
  result.priceAge = renewalPriceAge(result, now);
  result.confidence = manual
    ? 'manual'
    : result.renewal === null
      ? 'unavailable'
      : current && !best
        ? 'current'
        : ['paid', 'snapshot', 'api', 'portal'].includes(result.source)
          ? 'historical'
          : 'estimated';
  const different = (v: { amount: number; currency: string }) =>
    result.renewal != null &&
    (result.currency !== v.currency ||
      Math.abs(result.renewal - v.amount) >=
        Math.max(0.01, Math.min(10, v.amount * 0.05)) - 1e-8);
  result.conflict =
    disagreement ||
    !!(quote?.premium && result.renewal == null) ||
    !!(
      reference?.standard &&
      reference.previous &&
      reference.standard !== reference.previous
    ) ||
    [
      paid,
      upcoming,
      snapshot,
      external,
      result.savedQuote,
      p.previousQuote,
    ].some((v) => v && different(v)) ||
    !!(reference?.premium && result.renewal == null);
  return result;
}
