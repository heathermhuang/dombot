import { hostedOrigin, lookup, scanDomain, type ProbeFetch } from './scan';
import { hostedListing } from './sale-page';
import {
  isSpaceshipSaleNameserver,
  type MarketplaceListing,
} from './marketplace-listings';
import {
  readSaleSignal,
  type AskingPrice,
  type SaleSignal,
} from './sale-signal';

const marketplaces = [
  ['Afternic', ['afternic.com']],
  ['Sedo', ['sedo.com', 'sedoparking.com']],
  ['Atom', ['atom.com', 'squadhelp.com']],
  ['Dan.com', ['dan.com']],
  ['GoDaddy Auctions', ['auctions.godaddy.com']],
  ['Spaceship', ['spaceship.com', 'sellerhub.spaceship.com']],
  ['DomainAgents', ['domainagents.com']],
] as const;

function marketplace(host: string) {
  if (isSpaceshipSaleNameserver(host)) return 'Spaceship';
  return marketplaces.find(([, domains]) =>
    domains.some((domain) => host === domain || host.endsWith('.' + domain)),
  )?.[0];
}

type Destination = {
  title: string;
  source: 'For-sale DNS' | 'Homepage redirect' | 'DNS alias' | 'Nameservers';
  address: string;
  href?: string;
  marketplace?: string;
};

type Alias = { domain: string; target: string };

async function publicAlias(domain: string, send: ProbeFetch): Promise<Alias[]> {
  try {
    return (await lookup(domain, 'CNAME', send))
      .filter(
        (answer) => answer.name?.toLowerCase().replace(/\.$/, '') === domain,
      )
      .flatMap((answer) => {
        try {
          const target = scanDomain(answer.data.toLowerCase());
          return marketplace(target) ? [{ domain, target }] : [];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

function publicDestination(
  href: string,
  source: Destination['source'],
): Destination | null {
  const url = new URL(href);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port
  )
    return null;
  const host = url.hostname.replace(/\.$/, '');
  const market =
    host === 'www.godaddy.com' && url.pathname.startsWith('/forsale/')
      ? 'GoDaddy'
      : marketplace(host);
  if (source === 'Homepage redirect' && !market) return null;
  // Only secure web destinations are clickable. Exclude query strings and fragments
  // from visible evidence and homepage redirects, which can contain tokens.
  const address = url.origin + url.pathname;
  return {
    title:
      market ?? (url.origin === hostedOrigin ? 'Domains.Domains' : 'Sale page'),
    source,
    address,
    href:
      url.protocol !== 'https:'
        ? undefined
        : source === 'Homepage redirect'
          ? address
          : url.href,
    marketplace: market,
  };
}

export async function readSaleVisibility(
  domain: string,
  send: ProbeFetch = fetch,
) {
  const [dns, hosted, ...aliases] = await Promise.all([
    readSaleSignal(domain, send).catch(() => null),
    hostedListing(domain, send),
    publicAlias(domain, send),
    ...(!domain.startsWith('www.') && domain.length <= 249
      ? [publicAlias('www.' + domain, send)]
      : []),
  ]);
  return { dns, hosted, aliases: aliases.flat() };
}

export type SaleVisibility = {
  dns: SaleSignal | null;
  destinations: Destination[];
  prices: { amount: AskingPrice; source: string }[];
  listings: MarketplaceListing[];
};

export function saleVisibility(
  { dns, hosted, aliases }: Awaited<ReturnType<typeof readSaleVisibility>>,
  redirect: URL | null,
  nameservers: string[] | null = null,
  marketplaceListings: MarketplaceListing[] = [],
): SaleVisibility {
  const destinations = new Map<string, Destination>();
  const add = (item: Destination | null) => {
    if (item)
      destinations.set(item.source + ':' + (item.href ?? item.address), item);
  };
  for (const contact of dns?.contacts ?? []) {
    if (contact.kind === 'website')
      add(publicDestination(contact.uri, 'For-sale DNS'));
    else
      add({
        title: contact.kind === 'email' ? 'Email seller' : 'Call seller',
        source: 'For-sale DNS',
        address: contact.uri,
        href: contact.uri,
      });
  }
  if (redirect) add(publicDestination(redirect.href, 'Homepage redirect'));
  for (const alias of aliases) {
    const market = marketplace(alias.target);
    if (market)
      add({
        title: market,
        source: 'DNS alias',
        address: alias.domain + ' → ' + alias.target,
        marketplace: market,
      });
  }
  for (const nameserver of nameservers ?? []) {
    const market = marketplace(nameserver.toLowerCase());
    if (market)
      add({
        title: market,
        source: 'Nameservers',
        address: nameserver,
        marketplace: market,
      });
  }
  return {
    dns,
    destinations: [...destinations.values()],
    prices: (dns?.prices ?? []).map((amount) => ({
      amount,
      source: 'For-sale DNS',
    })),
    listings: [
      ...marketplaceListings,
      ...(hosted
        ? [
            {
              marketplace: 'Domains.Domains' as const,
              url: hosted.address,
              status: 'active' as const,
              detail: hosted.priceNeedsReview
                ? 'Published listing · price awaiting review'
                : 'Catalog listing is published',
              ...(hosted.price ? { price: hosted.price } : {}),
            },
          ]
        : []),
    ],
  };
}
