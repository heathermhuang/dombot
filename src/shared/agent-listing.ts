import { z } from 'zod';
import {
  listingPriceIsCurrent,
  listingPriceValidUntil,
  publishedSaleSchema,
  saleDomainSchema,
  saleMoneySchema,
  salePriceLabel,
} from './hosted-sales';

export const agentListingMediaType = 'application/vnd.domains.listing+json';

export function agentIntakeAvailable(env: {
  SALES_INQUIRIES_ENABLED?: string;
  SALES_PRIVACY_REVIEWED?: string;
  SALES_MAIL_ENABLED?: string;
  SALES_TURNSTILE_SITEKEY?: string;
  SALES_TURNSTILE_SECRET?: string;
}) {
  return (
    env.SALES_INQUIRIES_ENABLED === 'true' &&
    env.SALES_PRIVACY_REVIEWED === 'true' &&
    env.SALES_MAIL_ENABLED === 'true' &&
    !!env.SALES_TURNSTILE_SITEKEY &&
    !!env.SALES_TURNSTILE_SECRET
  );
}

export function agentUrls(origin: string, domain: string) {
  return {
    listing: new URL('/' + domain, origin).href,
    detail: new URL('/api/agent/listings/' + domain, origin).href,
    discovery: new URL('/' + domain + '/llms.txt', origin).href,
    mcp: new URL('/mcp/catalog', origin).href,
  };
}

const text = z.string();
const url = z.url();
const buyerApproval = z.literal(true);
const route = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('provider-handoff'),
    method: z.literal('GET'),
    url,
    provider: text,
    humanApprovalRequired: buyerApproval,
  }),
  z.object({
    type: z.enum(['offer', 'broker-brief']),
    method: z.literal('POST'),
    url,
    browserUrl: url,
    humanApprovalRequired: buyerApproval,
    buyerVerificationRequired: z.literal(true),
  }),
]);

export const agentListingSchema = z.object({
  domain: saleDomainSchema,
  description: text,
  categories: z.array(text),
  forSale: z.literal(true),
  availability: z.literal('published'),
  askingPrice: saleMoneySchema.nullable(),
  minimumOffer: saleMoneySchema.nullable(),
  offerCurrency: text.nullable(),
  priceStatus: z.enum(['confirmed', 'request-price', 'needs-reconfirmation']),
  lastVerified: z.iso.datetime(),
  priceValidUntil: z.iso.datetime().nullable(),
  revision: z.uuid(),
  terms: z.enum(['buy-now', 'make-offer', 'broker-contact']),
  route: route.nullable(),
  urls: z.object({ listing: url, detail: url, discovery: url, mcp: url }),
  dnsRecord: z.object({ name: text, type: z.literal('TXT'), value: text }),
});

export function agentListing(
  sale: z.infer<typeof publishedSaleSchema>,
  intake: boolean,
  origin: string,
  now = Date.now(),
): z.infer<typeof agentListingSchema> {
  const urls = agentUrls(origin, sale.domain);
  const priceValidUntil = listingPriceValidUntil(sale);
  const confirmed = listingPriceIsCurrent(sale, now);
  const price = confirmed ? sale.publicPrice : null;
  const minimumOffer = confirmed ? sale.publicMinimumOffer : null;
  const intent =
    sale.mode === 'buy-now' && price && sale.destination
      ? 'buy-now'
      : sale.mode === 'offer' || (confirmed && sale.providerIntent === 'offer')
        ? 'make-offer'
        : 'broker-contact';
  const route =
    intent === 'buy-now' || (sale.destination && sale.mode === 'external')
      ? {
          type: 'provider-handoff' as const,
          method: 'GET' as const,
          url: urls.detail + '/provider',
          provider: sale.destination!.provider,
          humanApprovalRequired: true as const,
        }
      : intake && (sale.mode === 'inquiry' || sale.mode === 'offer')
        ? {
            type:
              sale.mode === 'offer'
                ? ('offer' as const)
                : ('broker-brief' as const),
            method: 'POST' as const,
            url: urls.detail + '/inquiries',
            browserUrl: urls.listing + '?from=agent',
            humanApprovalRequired: true as const,
            buyerVerificationRequired: true as const,
          }
        : null;

  return {
    domain: sale.domain,
    description: sale.description,
    categories: sale.categories,
    forSale: true as const,
    availability: 'published' as const,
    askingPrice: price,
    minimumOffer,
    offerCurrency:
      sale.mode === 'offer'
        ? (sale.publicPrice?.currency ??
          sale.publicMinimumOffer?.currency ??
          'USD')
        : null,
    priceStatus: price
      ? 'confirmed'
      : confirmed
        ? 'request-price'
        : 'needs-reconfirmation',
    lastVerified: new Date(sale.publishedAt).toISOString(),
    priceValidUntil: price ? new Date(priceValidUntil).toISOString() : null,
    revision: sale.revision,
    terms: intent,
    route,
    urls,
    dnsRecord: {
      name: '_mcp.' + sale.domain,
      type: 'TXT',
      value:
        'v=mcp1; url=' + urls.mcp + '; proto=mcp; transport=streamable-http',
    },
  };
}

// The native host consumes only the fields needed for sale discovery and handoff.
export const landerTermsSchema = agentListingSchema
  .pick({
    domain: true,
    revision: true,
    availability: true,
    description: true,
    categories: true,
    askingPrice: true,
    minimumOffer: true,
    priceStatus: true,
    lastVerified: true,
    priceValidUntil: true,
    terms: true,
  })
  .extend({
    description: z.string().max(400),
    categories: z.array(z.string().max(40)).max(10),
    route: z
      .object({
        type: z.enum(['broker-brief', 'offer', 'provider-handoff']),
      })
      .nullable(),
  });
export type LanderTerms = z.infer<typeof landerTermsSchema>;

export function buyerHandoff(terms: LanderTerms, listingUrl: string) {
  if (!terms.route) return null;
  const action =
    terms.route.type === 'provider-handoff'
      ? 'Review provider options'
      : terms.route.type === 'offer'
        ? 'Make an offer'
        : terms.askingPrice
          ? 'Contact the domain owner'
          : 'Request price';
  return {
    label: action,
    url: new URL('#listing-action', listingUrl).href,
    humanApprovalRequired: true,
  };
}

export function agentListingSummary(terms: LanderTerms, listingUrl: string) {
  const handoff = buyerHandoff(terms, listingUrl);
  const price = terms.askingPrice
    ? salePriceLabel(terms.askingPrice)
    : terms.priceStatus === 'needs-reconfirmation'
      ? 'Previous terms need reconfirmation. Ask for current terms.'
      : 'Request price';
  return [
    '## Seller-approved terms',
    '- Asking price: ' + price,
    ...(terms.minimumOffer
      ? ['- Minimum offer: ' + salePriceLabel(terms.minimumOffer)]
      : []),
    '- Terms published: ' + terms.lastVerified,
    ...(terms.priceValidUntil
      ? ['- Price valid until: ' + terms.priceValidUntil]
      : []),
    '',
    '## Buyer handoff',
    handoff
      ? '[' +
        handoff.label +
        '](' +
        handoff.url +
        '). A person reviews the next step.'
      : '[Open the buyer page](' +
        listingUrl +
        ') to check which contact options are available.',
    '',
  ].join('\n');
}
