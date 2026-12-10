import type { SalesListing } from './sales-api';
import { publicDomainUrl } from './public-publishing-links';

export type RecordListing = Pick<
  SalesListing,
  'published' | 'availability' | 'controlExpiresAt'
>;

export function eligibleSaleDnsPublication(listing: RecordListing) {
  const { published, availability, controlExpiresAt } = listing;
  const now = Date.now();
  if (
    !published ||
    availability !== 'available' ||
    controlExpiresAt <= now ||
    (published.sourceValidUntil != null && published.sourceValidUntil <= now)
  ) {
    return null;
  }
  const name = `_for-sale.${published.domain}`;
  if (
    name.length > 253 ||
    /\.(arpa|onion|alt|localhost|local|internal|home|lan|test|invalid)$/.test(
      published.domain,
    )
  ) {
    return null;
  }
  return published;
}

export function saleDnsRecord(listing: RecordListing, publicOrigin: string) {
  const published = eligibleSaleDnsPublication(listing);
  if (!published) return null;
  const host = '_for-sale';
  const name = `${host}.${published.domain}`;
  try {
    const url = publicDomainUrl(publicOrigin, published.domain);
    const value = `v=FORSALE1;furi=${url}`;
    if (new TextEncoder().encode(value).length > 255) return null;
    const verificationUrl =
      url === `https://domains.domains/${published.domain}`
        ? `https://scan.domains.domains/verify?domain=${encodeURIComponent(published.domain)}`
        : null;
    return {
      domain: published.domain,
      url,
      host,
      name,
      value,
      verificationUrl,
    };
  } catch {
    return null;
  }
}

export type ForSaleDnsRecordData = NonNullable<
  ReturnType<typeof saleDnsRecord>
>;
export type SaleContact = { kind: 'website' | 'email' | 'phone'; uri: string };
export type AskingPrice = { currency: string; amount: string };
export function dnsPriceDisagrees(
  prices: AskingPrice[],
  published: AskingPrice | null,
) {
  const normalize = (amount: string) =>
    amount
      .replace(/^0+(?=\d)/, '')
      .replace(/(\.\d*?)0+$/, '$1')
      .replace(/\.$/, '');
  return prices.some(
    (price) =>
      !published ||
      price.currency !== published.currency ||
      normalize(price.amount) !== normalize(published.amount),
  );
}
export type SaleSignal = {
  domain: string;
  status: 'published' | 'absent' | 'invalid' | 'unavailable';
  contacts: SaleContact[];
  prices: AskingPrice[];
  checkedAt: string;
  dns: {
    name: string;
    dnssecAuthenticated: boolean | null;
    ttl: number | null;
    records: string[];
    ignoredContent: boolean;
  };
};

export type SaleDnsStatus = {
  listingRevision?: string;
  state:
    | 'ineligible'
    | 'verified'
    | 'multiple'
    | 'conflict'
    | 'missing'
    | 'unavailable'
    | 'pending'
    | 'review';
  record: ForSaleDnsRecordData | null;
  evidence?: Pick<
    SaleSignal,
    'domain' | 'status' | 'contacts' | 'prices' | 'checkedAt'
  >;
  attemptedProvider?: 'cloudflare' | 'dynadot';
  observedLinks?: string[];
  checkedAt?: string;
  plan?: { provider: 'cloudflare' | 'dynadot'; token: string };
};
