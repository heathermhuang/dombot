import { isPublicSiteAsset } from '../shared/public-publishing-links';
import { saleDomainSchema } from '../shared/hosted-sales';
import { escapeHtml } from '../shared/html-escape';
import { agentConnectPath } from './agent-connect';
import { page } from './views';

export const buyerHelpPath = '/help';
export const buyerLookupPath = '/help/find-a-domain';
export function buyerLookupTarget(value: string): string | null {
  const parsed = saleDomainSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data === 'llms.txt' ||
    isPublicSiteAsset('/' + parsed.data)
  )
    return null;
  return '/' + encodeURIComponent(parsed.data);
}
export const buyerHelpSitemapPath = '/sitemap-help.xml';

const articles = [
  {
    path: '/help/find-a-domain',
    title: 'Find a domain',
    summary: 'Open the public listing for a domain name.',
    content: (origin: string) => `
<p>Enter the full domain name to open its seller-approved page. If the owner has published terms, the page shows how to contact them or continue to their selected provider.</p>
<p><a href="${origin}/catalog">Browse domains</a> and search by name, keyword, currency or price. For an AI search, <a href="${origin}${agentConnectPath}">connect your AI assistant to the buyer catalog</a> and describe the name or business you have in mind.</p>
<p>Developers can call <code>domain_search</code> over MCP or search the <a href="${origin}/api/agent/listings">catalog API (JSON)</a>.</p>`,
  },
  {
    path: '/help/confirm-asking-price',
    title: 'Confirm the asking price',
    summary:
      'Check the current seller-published amount, currency, and confirmation date.',
    content: (origin: string) => `
<p>Open the domain’s public page to see its current asking price or request a price from the seller. A connected assistant can use <code>domain_price</code> to read the published terms. The <a href="${origin}/api/agent">public agent API</a> describes the same current-price lookup.</p>
<p>An asking price may change when a seller republishes the listing. The catalog withholds expired prices after 30 days or at the earlier source expiry. If there is no current asking price, use the listing’s inquiry action if one is available.</p>`,
  },
  {
    path: '/help/continue-with-a-listing',
    title: 'Continue with a listing',
    summary:
      'Use the published link to contact the seller, make an offer, or open the provider’s purchase page.',
    content: (origin: string) => `
<p>Enter the domain name to open its public listing and follow the seller’s chosen action. Depending on the listing, you can send an inquiry, make an offer, share a brief for review, or continue to the selected purchase provider.</p>
<p>For an inquiry or offer, follow the listing’s email confirmation instructions to open the private conversation. For another example, <a href="${origin}/015.io?from=agent">open the 015.io seller page</a>.</p>`,
  },
];

export const buyerHelpPaths = [
  buyerHelpPath,
  ...articles.map(({ path }) => path),
];

export function buyerHelpPage(
  path: string,
  siteOrigin: string,
  invalidDomain?: string,
): string {
  const origin = escapeHtml(siteOrigin);
  const article = articles.find((entry) => entry.path === path);
  const lookup = `<form class="buyer-lookup" method="get" action="${buyerLookupPath}">
<label for="buyer-domain">Domain name</label>
${invalidDomain !== undefined ? '<p role="alert" id="buyer-domain-error">Enter a domain name such as 015.io, without a link or path.</p>' : ''}
<input id="buyer-domain" name="domain" type="text" required maxlength="253" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="015.io" value="${escapeHtml(invalidDomain?.slice(0, 253) ?? '')}"${invalidDomain !== undefined ? ' aria-invalid="true" aria-describedby="buyer-domain-error"' : ''}>
<button>Open listing</button></form>`;
  return page(
    article?.title ?? 'Buyer help',
    `<style>
.buyer-help{max-width:740px;margin:24px auto 38px}.buyer-help h1{font-size:clamp(28px,4vw,40px)}.buyer-help ul{list-style:none;padding:0;margin:30px 0}.buyer-help li{border-top:1px solid var(--line);padding:16px 0}.buyer-help li p{margin:4px 0 0}.buyer-help a{text-decoration:underline}.buyer-help .buyer-lookup{max-width:32rem;margin:16px 0 24px;padding:0}.buyer-lookup{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px}.buyer-lookup label,.buyer-lookup [role=alert]{grid-column:1/-1}.buyer-lookup input{margin:0}.buyer-lookup button{width:auto;margin:0}.buyer-lookup label{margin:0}
</style>
<article class="buyer-help">${
      article
        ? `<h1>${article.title}</h1>${lookup}${article.content(origin)}`
        : `<h1>Buyer help</h1>${lookup}<ul>${articles.map(({ path, title, summary }) => `<li><a href="${path}">${title}</a><p>${summary}</p></li>`).join('')}</ul><p><a href="${agentConnectPath}">Connect your agent</a> · <a href="/api/agent/listings">Catalog API</a></p>`
    }</article>`,
    undefined,
    article
      ? { href: buyerHelpPath, label: 'Buyer help' }
      : { href: '/', label: 'Domains.Domains home' },
  );
}

export const buyerHelpSitemap = (origin: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${buyerHelpPaths.map((path) => `  <url><loc>${escapeHtml(origin + path)}</loc></url>`).join('\n')}\n</urlset>\n`;

export const buyerHelpCrawlerPolicy = (origin: string) =>
  `\nUser-agent: Cloudflare-AI-Search\nDisallow: /\n${[...buyerHelpPaths, '/robots.txt', buyerHelpSitemapPath].map((path) => `Allow: ${path}$`).join('\n')}\n\nSitemap: ${origin}${buyerHelpSitemapPath}\n`;
