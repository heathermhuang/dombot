import { scanDomain } from './scan';
import type { AskingPrice } from './sale-signal';

export function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function exactDomain(value: unknown, domain: string) {
  if (typeof value !== 'string') return false;
  try {
    return scanDomain(value) === domain;
  } catch {
    return false;
  }
}

export function askingPrice(
  currency: unknown,
  amount: unknown,
): AskingPrice | undefined {
  const value = typeof amount === 'number' ? String(amount) : amount;
  if (
    typeof currency !== 'string' ||
    !/^[A-Z]{3}$/.test(currency) ||
    typeof value !== 'string' ||
    !/^\d{1,14}(?:\.\d{1,3})?$/.test(value) ||
    Number(value) <= 0
  )
    return undefined;
  return { currency, amount: value.replace(/(\.\d*?[1-9])0+$|\.0+$/, '$1') };
}

export function sedoBuyNowPrice(text: string, domain: string) {
  try {
    const data = record(JSON.parse(text));
    if (
      !exactDomain(data?.nameAce, domain) ||
      data?.domainType !== 'domain' ||
      data.domainPriceType !== 'buynow'
    )
      return undefined;
    const price = record(record(data.buynow)?.priceOptions);
    const currency = record(price?.currency)?.name;
    if (
      typeof price?.price !== 'number' ||
      !Number.isSafeInteger(price.price) ||
      typeof currency !== 'string' ||
      !['usd', 'eur', 'gbp'].includes(currency.toLowerCase())
    )
      return undefined;
    return askingPrice(currency.toUpperCase(), (price.price / 100).toFixed(2));
  } catch {
    return undefined;
  }
}
