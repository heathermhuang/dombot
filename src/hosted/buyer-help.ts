import { escapeHtml } from '../shared/html-escape';
import { agentConnectPath } from './agent-connect';
import { page } from './views';

export const buyerHelpPath = '/help';
export const buyerHelpSitemapPath = '/sitemap-help.xml';

const articles = [
  {
    path: '/help/find-a-domain',
    title: 'Find a domain',
    summary: 'Search by name, business idea, currency, or price range.',
    content: (origin: string) => `
<p>Search the <a href="${origin}/api/agent/listings">public buyer catalog</a> for seller-approved listings. Start with a domain name, a keyword, or the business you have in mind. Narrow the results by currency or price range.</p>
<p>If you use an AI assistant, <a href="${origin}${agentConnectPath}">connect it to the public MCP catalog</a> and ask it to use <code>domain_search</code>. Developers can use the <a href="${origin}/api/agent">public agent API</a> for the same catalog.</p>`,
  },
  {
    path: '/help/confirm-asking-price',
    title: 'Confirm the asking price',
    summary:
      'Check the current seller-published amount, currency, and confirmation date.',
    content: (origin: string) => `
<p>After choosing a domain, ask your connected agent to call <code>domain_price</code> with the exact name. Read its amount, currency, and seller publication date. The <a href="${origin}/api/agent">public agent API</a> describes the same current-price lookup.</p>
<p>An asking price may change when a seller republishes the listing. The catalog withholds expired prices after 30 days or at the earlier source expiry. If there is no current asking price, use the listing’s inquiry action if one is available.</p>`,
  },
  {
    path: '/help/continue-with-a-listing',
    title: 'Continue with a listing',
    summary:
      'Use the published link to contact the seller, make an offer, or open the provider’s purchase page.',
    content: (origin: string) => `
<p>Use <code>domain_price</code> to confirm the latest published listing and find its buyer link. Open the listing in your browser and follow the action the seller has published. Depending on the listing, you can send an inquiry, make an offer, share a brief for review, or continue to the selected purchase provider.</p>
<p>For an inquiry or offer, follow the listing’s email confirmation instructions to open the private conversation. You can return to the <a href="${origin}/api/agent/listings">public buyer catalog</a> to explore other names.</p>`,
  },
];

export const buyerHelpPaths = [
  buyerHelpPath,
  ...articles.map(({ path }) => path),
];

export function buyerHelpPage(path: string, siteOrigin: string): string {
  const origin = escapeHtml(siteOrigin);
  const article = articles.find((entry) => entry.path === path);
  return page(
    article?.title ?? 'Buyer help',
    `<style>
.buyer-help{max-width:740px;margin:40px auto 72px}.buyer-help h1{font-size:clamp(36px,7vw,60px)}.buyer-help ul{list-style:none;padding:0;margin:30px 0}.buyer-help li{border-top:1px solid var(--line);padding:16px 0}.buyer-help li p{margin:4px 0 0}.buyer-help a{text-decoration:underline}
</style>
<article class="buyer-help">${
      article
        ? `<a href="${buyerHelpPath}">← Buyer help</a><h1>${article.title}</h1>${article.content(origin)}`
        : `<h1>Buyer help</h1><ul>${articles.map(({ path, title, summary }) => `<li><a href="${path}">${title}</a><p>${summary}</p></li>`).join('')}</ul><p><a href="${agentConnectPath}">Connect your agent</a> · <a href="/api/agent/listings">Public buyer catalog</a></p>`
    }</article>`,
    undefined,
    { href: '/api/agent/listings', label: 'Public catalog →' },
  );
}

export const buyerHelpSitemap = (origin: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${buyerHelpPaths.map((path) => `  <url><loc>${escapeHtml(origin + path)}</loc></url>`).join('\n')}\n</urlset>\n`;

export const buyerHelpCrawlerPolicy = (origin: string) =>
  `\nUser-agent: Cloudflare-AI-Search\nDisallow: /\n${[...buyerHelpPaths, '/robots.txt', buyerHelpSitemapPath].map((path) => `Allow: ${path}$`).join('\n')}\n\nSitemap: ${origin}${buyerHelpSitemapPath}\n`;
