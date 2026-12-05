import { z } from 'zod';
import { discoveryPaths } from './agent-discovery';

const platform = 'https://domains.domains';
const searchPath = '/.well-known/search';
const webMcpPath = '/sales-listing-webmcp-v1.js';
const sharedPaths = new Set([...discoveryPaths, searchPath]);
const fileTypes = new Map([
  ['/robots.txt', 'text/plain'],
  ['/sitemap.xml', 'application/xml'],
  ['/llms.txt', 'text/plain'],
  ['/listing.json', 'application/json'],
  [webMcpPath, 'text/javascript'],
]);
const webMcpScript = `(() => {
  const context = document.modelContext ?? navigator.modelContext;
  if (typeof context?.registerTool !== 'function') return;
  Promise.resolve(context.registerTool({
    name: 'domain_listing',
    description: 'Read the domain name and public buyer page for this lander.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
    async execute() {
      const response = await fetch('/listing.json', { credentials: 'omit', redirect: 'error' });
      if (!response.ok) throw new Error('Listing unavailable.');
      const listing = await response.json();
      return { content: [{ type: 'text', text: JSON.stringify(listing) }], structuredContent: listing };
    },
  })).catch(() => console.warn('Could not register the listing WebMCP tool.'));
})();`;

const catalogOffer = z.object({
  domain: z.string(),
  revision: z.string(),
  forSale: z.literal(true),
  availability: z.literal('published'),
  priceStatus: z.literal('confirmed'),
  askingPrice: z.object({
    amount: z.string().regex(/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,4})?$/),
    currency: z.string().regex(/^[A-Z]{3}$/),
  }),
  terms: z.literal('broker-contact'),
  lastVerified: z.string().datetime(),
  priceValidUntil: z.string().datetime(),
  route: z.object({
    browserUrl: z.string().url(),
    humanApprovalRequired: z.literal(true),
    buyerVerificationRequired: z.literal(true),
  }),
});

type LanderOffer = {
  askingPrice: z.infer<typeof catalogOffer>['askingPrice'];
  priceStatus: 'confirmed';
  availability: 'published';
  terms: 'broker-contact';
  lastVerified: string;
  priceValidUntil: string;
  inquiryUrl: string;
};

export async function landerPublicOffer(
  gateway: Fetcher | undefined,
  domain: string,
  revision: string,
): Promise<LanderOffer | undefined> {
  if (!gateway) return;
  try {
    const url = new URL(
      '/api/agent/listings/' + encodeURIComponent(domain),
      platform,
    );
    const response = await gateway.fetch(
      new Request(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(3000),
      }),
    );
    if (!response.ok) return;
    const parsed = catalogOffer.safeParse(await response.json());
    if (!parsed.success) return;
    const price = parsed.data;
    const route = new URL(price.route.browserUrl);
    if (
      price.domain !== domain ||
      price.revision !== revision ||
      Number(price.askingPrice.amount) <= 0 ||
      Date.parse(price.priceValidUntil) <= Date.now() ||
      route.origin !== platform ||
      route.pathname !== '/' + domain ||
      route.username ||
      route.password
    )
      return;
    return {
      askingPrice: price.askingPrice,
      priceStatus: price.priceStatus,
      availability: price.availability,
      terms: price.terms,
      lastVerified: price.lastVerified,
      priceValidUntil: price.priceValidUntil,
      inquiryUrl: route.href,
    };
  } catch {
    // Keep the published buyer page available if its optional catalog fetch fails.
    return undefined;
  }
}

function askingPriceText(offer: LanderOffer) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: offer.askingPrice.currency,
    currencyDisplay: 'code',
    maximumFractionDigits: Math.max(
      2,
      (offer.askingPrice.amount.split('.')[1] ?? '').length,
    ),
  }).format(Number(offer.askingPrice.amount));
}

export const isLanderDiscoveryPath = (path: string) =>
  fileTypes.has(path) || sharedPaths.has(path);

export function landerLinks(origin: string) {
  return [
    `</listing.json>; rel="alternate"; type="application/json"`,
    `</llms.txt>; rel="llms-txt"; type="text/plain"`,
    `</sitemap.xml>; rel="sitemap"; type="application/xml"`,
    `</.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"`,
    `<${platform}/api/agent/openapi.json>; rel="service-desc"; type="application/json"`,
    `<${origin}/>; rel="canonical"`,
  ].join(', ');
}

export function landerMarkdown(
  origin: string,
  domain: string,
  offer?: LanderOffer,
) {
  const terms = offer
    ? `- Status: For sale
- Asking price: ${askingPriceText(offer)}
- [Inquire with the seller](${offer.inquiryUrl})
- Price confirmed: ${offer.lastVerified}
- Price valid until: ${offer.priceValidUntil}

`
    : '';
  return `---
agent:
  instructions: Search Domains.Domains buyer help. Open the listing to review the seller’s current terms and next step.
  endpoint: "${origin}${searchPath}?q={query}"
  method: GET
---
# ${domain}

> Public domain sale lander hosted by Domains.Domains.

${terms}- [Review the listing and buyer options](${origin}/)
- [Read the listing${offer ? '' : ' identity'} as JSON](${origin}/listing.json)
- [Explore the Domains.Domains public catalog](${platform}/connect-agent)
- [Read buyer help](${platform}/help)

A person reviews the buyer handoff on the listing page.
`;
}

export function landerHtml(
  response: Response,
  origin: string,
  offer?: LanderOffer,
) {
  const rewriter = new HTMLRewriter().on('head', {
    element(head) {
      head.append(
        `<meta name="agent:instructions" content="Search Domains.Domains buyer help. Open the lander for this domain’s terms and buyer options."><meta name="agent:endpoint" content="${origin}${searchPath}?q={query}"><meta name="agent:method" content="GET"><meta name="agent:documentation" content="https://developers.cloudflare.com/ai-search/how-to/search-for-agents/#search-your-content"><script src="${webMcpPath}" defer></script>`,
        { html: true },
      );
    },
  });
  if (offer) {
    let json = '';
    rewriter.on('script[type="application/ld+json"]', {
      text(chunk) {
        json += chunk.text;
        if (!chunk.lastInTextNode) {
          chunk.remove();
          return;
        }
        let replacement = json;
        json = '';
        try {
          const product = JSON.parse(replacement);
          if (
            product?.['@type'] === 'Product' &&
            product.url === origin + '/'
          ) {
            product.offers = {
              '@type': 'Offer',
              price: offer.askingPrice.amount,
              priceCurrency: offer.askingPrice.currency,
              priceValidUntil: offer.priceValidUntil.slice(0, 10),
              availability: 'https://schema.org/InStock',
              url: offer.inquiryUrl,
            };
            replacement = JSON.stringify(product).replaceAll('<', '\\u003c');
          }
        } catch {
          // Keep unrelated or malformed metadata as originally served.
        }
        chunk.replace(replacement, { html: true });
      },
    });
  }
  return rewriter.transform(response);
}

export async function landerDiscovery(
  request: Request,
  domain: string,
  gateway?: Fetcher,
  offer?: LanderOffer,
) {
  const url = new URL(request.url);
  const { origin, pathname } = url;
  const noBody = request.method === 'HEAD';
  if (sharedPaths.has(pathname)) {
    if (!gateway) return new Response(null, { status: 404 });
    const target = new URL(pathname, platform);
    if (pathname === searchPath) {
      const query = url.searchParams.get('q');
      if (!query || new TextEncoder().encode(query).length > 1024)
        return new Response(
          noBody ? null : 'Provide a query of up to 1024 UTF-8 bytes.\n',
          { status: 400 },
        );
      target.searchParams.set('q', query);
    }
    return gateway.fetch(
      new Request(target, { method: request.method, redirect: 'manual' }),
    );
  }

  const headers = {
    'Content-Type': fileTypes.get(pathname) + '; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Content-Type-Options': 'nosniff',
  };
  let body: string;
  switch (pathname) {
    case '/robots.txt':
      body = `User-agent: *\nContent-Signal: search=yes, ai-train=no\nAllow: /\nDisallow: /i/\nDisallow: /t/\nDisallow: /inquiries\n\nUser-agent: GPTBot\nUser-agent: Google-Extended\nUser-agent: CCBot\nUser-agent: ClaudeBot\nDisallow: /\n\nSitemap: ${origin}/sitemap.xml\n`;
      break;
    case '/sitemap.xml':
      body = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url></urlset>`;
      break;
    case '/llms.txt':
      body = landerMarkdown(origin, domain, offer);
      break;
    case '/listing.json':
      body = JSON.stringify({ domain, listingUrl: origin + '/', ...offer });
      break;
    case webMcpPath:
      body = webMcpScript;
      break;
    default:
      return new Response(null, { status: 404 });
  }
  return new Response(noBody ? null : body, { headers });
}
