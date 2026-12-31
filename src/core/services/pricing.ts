import { assertDomainName, toAscii } from '../../shared/domain-name';
import type { RegistrarName } from '@aoxborrow/registrar-client';
import { getBaseRenewal } from './base-pricing';
import { Namespace, type NamespaceDeleteScope } from '../storage/namespace';
import { isUniformTld, normalizeTld, tldOf } from '../../shared/tlds';
import type { RenewalPriceInput, RenewalPricing } from '../../shared/ipc';
import { toCurrencyCode, toEntryCurrency } from '../../shared/currencies';
import { parseCanonicalAmount } from '../../shared/money';
import { toRenewalPrice, type RenewalPrice } from '../../shared/renewal-prices';
import {
  RENEWAL_PRICES_NAMESPACE,
  registrarAccountKeyPrefix,
} from '../storage/names';

// Renewal-price resolver backing the Renewals dashboard and the Domains renewal
// column. Prices come from five layers, most-accurate first:
//
//   1. manual override — a price the user typed in (kept in domain-prices).
//   2. per-name API quote — only for registrars that price a *specific* domain,
//      so the figure captures premium renewals. Gandi (its per-name price
//      endpoint), Dynadot (its classic renew price-check quote), GoDaddy
//      premium names (v3 availability renewalPrice), and Namecheap premium
//      names (domains.check PremiumRenewalPrice) qualify. The rest either
//      can't price an owned domain at all (Cloudflare/Spaceship/NameBright)
//      or only expose a generic per-TLD rate (Namecheap's standard names
//      take layer 3).
//      (Porkbun *can* price per-name via checkDomain, but its aggressive
//      rate limit made that impractical, so it takes the base rate too.) This
//      quote is fetched as part of the domain Sync and stored with the
//      domain's detail — see registrars.ts; it isn't fetched here.
//   3. Dated portal snapshot — an account-scoped, verified registrar portal
//      observation, kept separately from user overrides and automatic API quotes.
//      A genuine API quote retains priority.
//   4. TLD rate — the account's own price for a TLD (kept in tld-rates).
//      GoDaddy Sync fills this from one v3 availability quote per TLD, which
//      is priced for the authenticated shopper, so it carries whatever
//      discount the account holds (a Discount Domain Club membership, say)
//      and the published list price otherwise. Namecheap Sync fills it from
//      users.getPricing, one call per TLD, which is likewise the price for the
//      authenticated user rather than the public list price. Applies to every
//      name at that account/TLD that did not already resolve via (1) or (2).
//   5. base database — the standard per-TLD rate that fills everything else
//      (see base-pricing.ts). This is a local lookup, so the vast majority of
//      domains resolve with no network call at all.
//
// Your manual price carries its own currency, and so does a per-name quote;
// TLD rates and the base database are USD. This module is deliberately pure: it reads the
// bundled base rates, TLD rates, and manual overrides and assembles a
// RenewalPricing — it never touches the network or a registrar client (that
// lives in the sync).

// Registrars whose `getPricing(domain)` returns a genuine per-name renewal for a
// domain you already own, premium included (verified live). Only these get an
// API lookup, and only for TLDs that can actually carry premium names (see
// NO_PREMIUM_TLDS). Porkbun qualifies technically, but its aggressive rate limit
// made per-name lookups impractical, so it's intentionally left out and falls
// back to the base rate.
const SPECIFIC_CAPABLE = new Set<RegistrarName>(['gandi', 'dynadot']);

// Dynadot's account-specific renewal quote is authoritative even for uniform
// TLDs. Name.com and Namefi have no bundled base-rate table; quote every owned name.
const ALWAYS_QUOTE = new Set<string>(['namecom', 'dynadot', 'namefi']);

/**
 * Whether a per-name API quote is worth fetching for this registrar + TLD: the
 * registrar must price owned domains specifically, and the TLD must be able to
 * carry premium names in the first place. Used by the sync to decide which
 * domains get a live quote; every other domain resolves from the base database.
 */
export function usesPerNameQuote(
  registrar: RegistrarName,
  tld: string,
): boolean {
  // Name.com has no bundled base-rate table; use its account-specific quote
  // for every TLD, including legacy extensions.
  if (registrar === 'namecom') return true;
  return (
    ALWAYS_QUOTE.has(registrar) ||
    (SPECIFIC_CAPABLE.has(registrar) && !isUniformTld(tld))
  );
}

/** Explicit quote checks can use safe per-name endpoints that are too limited
 * for bulk sync. Namecheap exposes a per-name renewal only for premium names. */
export function supportsOwnedRenewalQuote(
  registrar: RegistrarName,
  tld: string,
): boolean {
  return (
    ALWAYS_QUOTE.has(registrar) ||
    SPECIFIC_CAPABLE.has(registrar) ||
    registrar === 'porkbun' ||
    registrar === 'godaddy' ||
    (registrar === 'namecheap' && !isUniformTld(tld))
  );
}

/** A per-name renewal quote fetched during Sync and stored with the detail. */
export interface RenewalQuote {
  renewal: number | null;
  currency: string;
}

// Manual per-domain renewal overrides, keyed by `toAscii(domain)` so an
// override follows the name when it moves between accounts. Stored as a USD
// number before schema 3 (see `toRenewalPrice`).
const overrides = new Namespace<RenewalPrice>(RENEWAL_PRICES_NAMESPACE);

// Operator-verified snapshots from the authenticated registrar portal. Keep
// them account-scoped and local; a later API quote always supersedes them.
interface PortalQuote {
  renewal: number;
  currency: string;
  observedAt: number;
}
const portalQuotes = new Namespace<PortalQuote>('registrar-portal-quotes', {
  cache: true,
  local: true,
});

/**
 * A renewal price read from a data bundle, re-checked; null when it doesn't
 * hold. A bundle before v7 stores a USD number, which becomes a USD amount.
 */
export function cleanRenewalPrice(
  _key: string,
  value: unknown,
): RenewalPrice | null {
  return toRenewalPrice(value);
}

// Shopper annual renewal (USD) per account + TLD, keyed `${accountId ?? registrar}:${tld}`.
// Fetched during Sync, so "Clear cache" may drop it; the next Sync refills it.
const tldRates = new Namespace<number>('registrar-tld-rates', { cache: true });

export function portalObservations(id: string) {
  const prefix = registrarAccountKeyPrefix(id);
  return Object.entries(portalQuotes.all())
    .flatMap(([key, value]) =>
      key.startsWith(prefix)
        ? [{ domain: key.slice(prefix.length), ...value }]
        : [],
    )
    .sort((a, b) => a.domain.localeCompare(b.domain));
}

/** Invalidate the account's portal evidence and authenticated shopper rates. */
export function prepareRegistrarPriceRemoval(
  accountId: string,
  scope: NamespaceDeleteScope,
) {
  const prefix = registrarAccountKeyPrefix(accountId);
  const changes = [portalQuotes.prepareDeletePrefix(prefix, scope)];
  if (scope === 'durable')
    changes.push(tldRates.prepareDeletePrefix(prefix, scope));
  return changes;
}

function renewalPriceKeys(
  registrar: RegistrarName,
  domain: string,
  accountId?: string,
) {
  const name = toAscii(domain);
  const tld = tldOf(domain);
  return {
    name,
    tld,
    portal: `${registrarAccountKeyPrefix(accountId ?? registrar)}${name}`,
    rate: tldRateKey(registrar, tld, accountId),
    legacyRate: tldRateKey(registrar, tld),
  };
}

/** Assemble a renewal estimate from the request's hydrated pricing inputs. */
export function resolvePricing(
  registrar: RegistrarName,
  domain: string,
  quote?: RenewalQuote,
  accountId?: string,
): RenewalPricing {
  const keys = renewalPriceKeys(registrar, domain, accountId);
  return selectRenewalPrice(registrar, domain, keys.tld, {
    manual: overrides.get(keys.name),
    quote,
    portal: portalQuotes.get(keys.portal),
    shopperRate: tldRates.get(keys.rate) ?? tldRates.get(keys.legacyRate),
  });
}

/** Recover the current saved estimate after a live request loses admission. */
export async function resolvePersistedPricing(
  registrar: RegistrarName,
  domain: string,
  quote: RenewalQuote | undefined,
  accountId: string,
): Promise<RenewalPricing> {
  const keys = renewalPriceKeys(registrar, domain, accountId);
  const [manual, portal, rate] = await Promise.all([
    overrides.readPersistedKey(keys.name),
    portalQuotes.readPersistedKey(keys.portal),
    tldRates.readPersistedKey(keys.rate),
  ]);
  const shopperRate =
    rate ??
    (keys.rate === keys.legacyRate
      ? undefined
      : await tldRates.readPersistedKey(keys.legacyRate));
  return selectRenewalPrice(registrar, domain, keys.tld, {
    manual,
    quote,
    portal,
    shopperRate,
  });
}

function selectRenewalPrice(
  registrar: RegistrarName,
  domain: string,
  tld: string,
  sources: {
    manual: unknown;
    quote?: RenewalQuote;
    portal?: PortalQuote;
    shopperRate?: number;
  },
): RenewalPricing {
  const { quote, portal, shopperRate } = sources;
  const manual = toRenewalPrice(sources.manual);
  if (manual) {
    return {
      domain,
      registrar,
      renewal: Number(manual.amount),
      currency: manual.currency,
      source: 'manual',
    };
  }

  if (quote && quote.renewal !== null) {
    return {
      domain,
      registrar,
      renewal: quote.renewal,
      currency: quote.currency,
      source: 'api',
    };
  }

  const portalCurrency =
    typeof portal?.currency === 'string'
      ? toCurrencyCode(portal.currency)
      : null;
  if (
    portal &&
    typeof portal.renewal === 'number' &&
    Number.isFinite(portal.renewal) &&
    portal.renewal >= 0 &&
    portalCurrency &&
    Number.isFinite(portal.observedAt) &&
    portal.observedAt > 0 &&
    portal.observedAt <= Date.now()
  ) {
    return {
      domain,
      registrar,
      renewal: portal.renewal,
      currency: portalCurrency,
      source: 'portal',
      observedAt: portal.observedAt,
    };
  }

  if (typeof shopperRate === 'number') {
    return {
      domain,
      registrar,
      renewal: shopperRate,
      currency: 'USD',
      source: 'tld',
    };
  }

  const base = getBaseRenewal(registrar, tld);
  if (base !== null) {
    return {
      domain,
      registrar,
      renewal: base,
      currency: 'USD',
      source: 'base',
    };
  }

  return {
    domain,
    registrar,
    renewal: null,
    currency: 'USD',
    source: 'unavailable',
  };
}

/** Sets or clears (null, or a zero amount) a manual annual renewal price for
 *  a domain, whichever account holds it. The currency is one of the 30, or
 *  the current price's left as it was. */
export function setManualPrice(
  domain: string,
  price: RenewalPriceInput | null,
): void {
  const key = assertDomainName(domain);
  if (price === null) {
    void overrides.delete(key);
    return;
  }
  const kept = toRenewalPrice(overrides.get(key))?.currency;
  const currency = toEntryCurrency(price.currency, kept);
  if (!currency) throw new Error('Choose a currency for the renewal price.');
  const amount = parseCanonicalAmount(price.amount, currency, 'Renewal price');
  if (amount === null || Number(amount) === 0) void overrides.delete(key);
  else void overrides.set(key, { amount, currency });
}

/** Every manual renewal price, keyed by `toAscii(name)`. */
export function getManualPrices(): Record<string, RenewalPrice> {
  const out: Record<string, RenewalPrice> = {};
  for (const [key, value] of Object.entries(overrides.all())) {
    const price = toRenewalPrice(value);
    if (price) out[key] = price;
  }
  return out;
}

function tldRateKey(registrar: RegistrarName, tld: string, accountId?: string) {
  return `${registrarAccountKeyPrefix(accountId ?? registrar)}${normalizeTld(tld)}`;
}

export function prepareTldRate(
  registrar: RegistrarName,
  tld: string,
  price: number | null,
  accountId?: string,
) {
  return price === null || Number.isNaN(price)
    ? null
    : tldRates.prepareSet(tldRateKey(registrar, tld, accountId), price);
}

/** Sets (number) or clears (null) a shopper annual renewal rate for a registrar + TLD. */
export function setTldRate(
  registrar: RegistrarName,
  tld: string,
  price: number | null,
  accountId?: string,
): void {
  const put = prepareTldRate(registrar, tld, price, accountId);
  if (put) void put.write();
  else void tldRates.delete(tldRateKey(registrar, tld, accountId));
}

/** Sets (or, with null, clears) many names' manual renewal prices (an import). */
export function setManualPrices(
  entries: [domain: string, RenewalPrice | null][],
): void {
  const set: [string, RenewalPrice][] = [];
  for (const [domain, price] of entries) {
    if (price) set.push([assertDomainName(domain), price]);
    else void overrides.delete(assertDomainName(domain));
  }
  if (set.length > 0) void overrides.setMany(set);
}
