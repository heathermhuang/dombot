import { readinessProbe, structuredPageData, type ProbeFetch } from './scan';
import type { AskingPrice } from './sale-signal';
import type { MarketplaceBrowser } from './marketplace-browser';
import {
  askingPrice,
  exactDomain,
  record,
  sedoBuyNowPrice,
} from './marketplace-prices';

type Probe = Awaited<ReturnType<ReturnType<typeof readinessProbe>>>;
type Marketplace =
  'GoDaddy / Afternic' | 'Sedo' | 'Spaceship' | 'Domains.Domains';

export type MarketplaceListing = {
  marketplace: Marketplace;
  url: string;
  status: 'active' | 'not-shown' | 'unverified';
  detail: string;
  price?: AskingPrice;
  checkedAt?: string;
};

export function isSpaceshipSaleNameserver(host: string) {
  return host === 'launch1.spaceship.net' || host === 'launch2.spaceship.net';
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
  return sedoBuyNowPrice(probe.page.text, domain);
}

export async function verifyMarketplaceListings(
  domain: string,
  send: ProbeFetch = fetch,
  browser?: MarketplaceBrowser,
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
  const results = [
    offerResult('GoDaddy / Afternic', godaddy, go, goPrice),
    offerResult('Sedo', sedo, se, sedoOffer(se, domain)),
  ];
  if (!browser) return results;

  return Promise.all(
    results.map(async (listing) => {
      if (
        listing.status !== 'unverified' ||
        (listing.marketplace !== 'GoDaddy / Afternic' &&
          listing.marketplace !== 'Sedo')
      )
        return listing;
      const finding = await browser(listing.marketplace, domain);
      if (!finding) return listing;
      return {
        ...listing,
        ...finding,
        detail:
          finding.status === 'active'
            ? 'Buyer page verified in browser'
            : 'Sedo listing endpoint returned HTTP 404 in browser',
      };
    }),
  );
}
