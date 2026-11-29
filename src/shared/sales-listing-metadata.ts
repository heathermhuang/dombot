import { escapeHtml } from './html-escape';
import {
  listingPriceIsCurrent,
  listingPriceValidUntil,
  type PublishedSale,
} from './hosted-sales';

export function salesListingMetadata(
  sale: PublishedSale,
  canonicalUrl: string,
) {
  const e = escapeHtml;
  const fixedPrice =
    sale.mode === 'buy-now' &&
    sale.providerIntent !== 'view' &&
    sale.providerIntent !== 'offer' &&
    sale.destination &&
    sale.publicPrice &&
    listingPriceIsCurrent(sale)
      ? sale.publicPrice
      : null;
  const title = `${sale.domain} · Domain listing · domains.domains`;
  const summary = sale.description.replace(/\s+/g, ' ').trim();
  const description = summary
    ? `${sale.domain} domain listing. ${summary}`
    : `Public listing for the domain name ${sale.domain}. View the listing for the current terms and contact options.`;
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': canonicalUrl + '#domain-name',
    name: sale.domain,
    category: 'Domain name',
    url: canonicalUrl,
    ...(summary ? { description: summary } : {}),
    ...(fixedPrice
      ? {
          offers: {
            '@type': 'Offer',
            price: fixedPrice.amount,
            priceCurrency: fixedPrice.currency,
            priceValidUntil: new Date(listingPriceValidUntil(sale))
              .toISOString()
              .slice(0, 10),
            url: canonicalUrl,
          },
        }
      : {}),
  };
  return {
    title,
    head: `<link rel="canonical" href="${e(canonicalUrl)}">
<meta name="description" content="${e(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="domains.domains">
<meta property="og:title" content="${e(title)}">
<meta property="og:description" content="${e(description)}">
<meta property="og:url" content="${e(canonicalUrl)}">
<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`,
  };
}
