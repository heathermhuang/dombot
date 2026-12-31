import {
  agentListingSummary,
  buyerHandoff,
  type LanderTerms,
} from '../shared/agent-listing';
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
    description: 'Read seller-approved price status, sale terms, and the human buyer handoff for this domain when available.',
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
  terms: LanderTerms | null = null,
) {
  return `---
agent:
  instructions: Search Domains.Domains buyer help. Open the listing to review the seller’s current terms and next step.
  endpoint: "${origin}${searchPath}?q={query}"
  method: GET
---
# ${domain}

> Public domain sale lander hosted by Domains.Domains.

- [Review the listing and buyer options](${origin}/)
- [Read the seller-approved terms as JSON](${origin}/listing.json)
- [Explore the Domains.Domains public catalog](${platform}/connect-agent)
- [Read buyer help](${platform}/help)

${
  terms
    ? agentListingSummary(terms, origin + '/')
    : 'Open the buyer page to check current terms and the available next step.'
}
`;
}

export function landerHtml(response: Response, origin: string) {
  return new HTMLRewriter()
    .on('head', {
      element(head) {
        head.append(
          `<link rel="alternate" type="application/json" href="/listing.json"><link rel="llms-txt" type="text/plain" href="/llms.txt"><meta name="agent:instructions" content="Read /listing.json for current seller-approved terms. A person reviews the buyer handoff."><meta name="agent:endpoint" content="${origin}${searchPath}?q={query}"><meta name="agent:method" content="GET"><meta name="agent:documentation" content="https://developers.cloudflare.com/ai-search/how-to/search-for-agents/#search-your-content"><script src="${webMcpPath}" defer></script>`,
          { html: true },
        );
      },
    })
    .transform(response);
}

export async function landerDiscovery(
  request: Request,
  domain: string,
  gateway?: Fetcher,
  terms: LanderTerms | null = null,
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
      body = landerMarkdown(origin, domain, terms);
      break;
    case '/listing.json':
      body = JSON.stringify({
        ...(terms ?? {}),
        domain,
        listingUrl: origin + '/',
        termsStatus: terms ? 'available' : 'unavailable',
        buyerHandoff: terms ? buyerHandoff(terms, origin + '/') : null,
      });
      break;
    case webMcpPath:
      body = webMcpScript;
      break;
    default:
      return new Response(null, { status: 404 });
  }
  return new Response(noBody ? null : body, { headers });
}
