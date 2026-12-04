import {
  readinessProbe,
  scanDomain,
  structuredPageData,
  type ProbeFetch,
} from './scan';
import type { AskingPrice } from './sale-signal';

type Probe = Awaited<ReturnType<ReturnType<typeof readinessProbe>>>;
type Marketplace =
  'GoDaddy / Afternic' | 'Sedo' | 'Spaceship' | 'Domains.Domains';

export type MarketplaceListing = {
  marketplace: Marketplace;
  url: string;
  status: 'active' | 'not-shown' | 'unverified';
  detail: string;
  price?: AskingPrice;
};

export function isSpaceshipSaleNameserver(host: string) {
  return host === 'launch1.spaceship.net' || host === 'launch2.spaceship.net';
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function exactDomain(value: unknown, domain: string) {
  if (typeof value !== 'string') return false;
  try {
    return scanDomain(value) === domain;
  } catch {
    return false;
  }
}

function exactHttpsUrl(value: unknown, accepts: (url: URL) => boolean) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      accepts(url)
    );
  } catch {
    return false;
  }
}

function askingPrice(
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

function productOffer(
  probe: Probe,
  domain: string,
  brand: string,
  accepts: (url: URL) => boolean,
) {
  if (
    probe.challenge ||
    !probe.page ||
    !/^text\/html(?:;|$)/i.test(probe.page.type)
  )
    return undefined;
  for (const product of structuredPageData(probe.page.text)) {
    if (
      product['@type'] !== 'Product' ||
      !exactDomain(product.name, domain) ||
      record(product.brand)?.name !== brand ||
      !exactHttpsUrl(product.url, accepts)
    )
      continue;
    const offer = record(product.offers);
    if (
      offer?.['@type'] !== 'Offer' ||
      !['https://schema.org/InStock', 'http://schema.org/InStock'].some(
        (state) => state === offer.availability,
      ) ||
      !exactHttpsUrl(offer.url, accepts)
    )
      continue;
    const price = askingPrice(offer.priceCurrency, offer.price);
    if (price) return price;
  }
  return undefined;
}

function offerResult(
  marketplace: Marketplace,
  url: string,
  probe: Probe,
  price?: AskingPrice,
): MarketplaceListing {
  if (price)
    return {
      marketplace,
      url,
      status: 'active',
      detail: 'Public buy-now offer',
      price,
    };
  if (!probe.stoppedRedirect && (probe.status === 404 || probe.status === 410))
    return {
      marketplace,
      url,
      status: 'not-shown',
      detail: 'No listing returned for this domain',
    };
  const detail = probe.challenge
    ? 'Buyer page returned a browser challenge'
    : probe.stoppedRedirect
      ? 'The check stopped at a redirect to another site'
      : !probe.status
        ? 'No public HTTP response'
        : probe.status >= 200 && probe.status < 300
          ? 'No active offer confirmed for this domain'
          : 'The listing check returned HTTP ' + probe.status;
  return { marketplace, url, status: 'unverified', detail };
}

export function spaceshipListing(
  domain: string,
  nameservers: string[] | null,
  home: Probe,
) {
  if (
    !nameservers?.some((host) => isSpaceshipSaleNameserver(host.toLowerCase()))
  )
    return null;
  const url = new URL('/', home.page?.url ?? 'https://' + domain);
  const price = productOffer(
    home,
    domain,
    'Spaceship',
    (target) => target.origin === url.origin && target.pathname === '/',
  );
  return offerResult('Spaceship', url.href, home, price);
}

function sedoOffer(probe: Probe, domain: string) {
  if (
    probe.challenge ||
    !probe.page ||
    !/^application\/json(?:;|$)/i.test(probe.page.type)
  )
    return undefined;
  try {
    const data = record(JSON.parse(probe.page.text));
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

export async function verifyMarketplaceListings(
  domain: string,
  send: ProbeFetch = fetch,
) {
  const probe = readinessProbe(send, { sameOriginOnly: true });
  const registered = encodeURIComponent(domain);
  const godaddy = 'https://www.godaddy.com/forsale/' + registered;
  const sedo = 'https://sedo.com/search/details/?domain=' + registered;
  const [go, se] = await Promise.all([
    probe(godaddy, 'text/html'),
    probe(
      'https://sedo.com/api/domain-details/information/' + registered,
      'application/json',
    ),
  ]);
  const goPrice = productOffer(
    go,
    domain,
    'GoDaddy',
    (target) =>
      (target.hostname === 'www.godaddy.com' ||
        target.hostname === 'forsale.godaddy.com') &&
      target.pathname === '/forsale/' + registered,
  );
  return [
    offerResult('GoDaddy / Afternic', godaddy, go, goPrice),
    offerResult('Sedo', sedo, se, sedoOffer(se, domain)),
  ];
}
