import { escapeHtml as e } from '../shared/html-escape';
import {
  agentReadySetupLink,
  agentReadySitemapPath,
  agentReadySitemapVerifyPath,
  type ReadinessTask,
} from '../agent-readiness/setup-link';
import type { SitemapVerification } from '../agent-readiness/sitemap';
import { page } from './views';

export const saleSetupScriptPath = '/account/setup/agent-ready/sale.js';
export const saleSetupScript = `
const setup = document.querySelector('[data-sale-setup]');
if (setup) {
  const button = setup.querySelector('button');
  const status = setup.querySelector('[role=status]');
  button.disabled = false;
  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = 'Opening your Sales editor…';
    try {
      const response = await fetch(setup.dataset.endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domains: [setup.dataset.domain] }),
      });
      const result = await response.json();
      if (result.code === 'NOT_IN_INVENTORY') {
        status.textContent = 'Add this domain to your portfolio, then try again.';
        return;
      }
      const listing = result.items?.[0]?.draft;
      if (!response.ok || listing?.domain !== setup.dataset.domain ||
          !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(listing?.id ?? '')) {
        throw new Error('Could not open the Sales editor');
      }
      window.location.assign(setup.dataset.portfolio + '/#/sales/listings/' + listing.id);
    } catch {
      status.textContent = 'The Sales editor could not be opened. Try again or open Sales pages.';
    } finally {
      button.disabled = false;
    }
  });
}
`;

const paths: Record<
  Exclude<ReadinessTask, 'add'>,
  { heading: string; guidance: string }
> = {
  domain: {
    heading: 'Review your domain setup',
    guidance:
      'Add the domain you own to your private portfolio, or open it there if it is already saved. Review its DNS and HTTPS setup before changing where it points.',
  },
  content: {
    heading: 'Publish content agents can read',
    guidance:
      'Open Your site to prepare public content in Domains.Domains. If you keep your existing website, add the key text to the HTML or Markdown your host serves.',
  },
  crawlers: {
    heading: 'Review your search crawler rules',
    guidance:
      'Decide which AI search crawlers should have access to this site. For an existing website, update its robots.txt at the host and run the check again. Your portfolio and agent settings stay in Domains.Domains.',
  },
  discovery: {
    heading: 'Build your sitemap',
    guidance:
      'List your important public pages. Publish the file as /sitemap.xml with your website host, then verify that the live file includes those pages.',
  },
  sale: {
    heading: 'Make your sale listing discoverable',
    guidance:
      'Open your Sales editor for this domain. If you don’t have a Sales page yet, Domains.Domains creates a private draft for you to review.',
  },
  connect: {
    heading: 'Connect your portfolio to agents',
    guidance:
      'Open MCP settings to connect your agent to your Domains.Domains portfolio with the permissions you choose.',
  },
};

type SitemapSetup = {
  managed?: boolean;
  urls?: string;
  verification?: SitemapVerification;
  error?: string;
};

const sitemapMessages: Record<SitemapVerification['status'], [string, string]> =
  {
    verified: [
      'Sitemap verified',
      'The public sitemap includes every URL you asked us to check.',
    ],
    missing: [
      'Sitemap not published yet',
      'The site returned a file-not-found response. Publish the file at this address, then verify again.',
    ],
    invalid: [
      'Sitemap could not be read',
      'The address needs to return sitemap XML. A web page, a damaged file or an empty sitemap will not work.',
    ],
    incomplete: [
      'Some pages are missing',
      'The public sitemap is reachable. Add the URLs below and verify again.',
    ],
    index: [
      'Found a sitemap index',
      'Your host uses an index that points to other sitemap files. Run the full readiness check to confirm that agents can discover the index.',
    ],
    unavailable: [
      'Sitemap could not be reached',
      'Check that the address opens over HTTPS without a sign-in and try again.',
    ],
  };

function sitemapResult(url: string, setup: SitemapSetup) {
  if (setup.error)
    return `<p role="alert" tabindex="-1" autofocus>${e(setup.error)}</p>`;
  if (!setup.verification) return '';
  const { status, missing } = setup.verification;
  const [heading, message] =
    setup.managed && status === 'missing'
      ? [
          'Sitemap is not live',
          'Open Your site to check that your portfolio is published on this domain. Once it is live, verify the sitemap again.',
        ]
      : sitemapMessages[status];
  return `<section class="sitemap-result" aria-labelledby="verification-result" data-result="${status}" tabindex="-1" autofocus>
    <h2 id="verification-result">${e(heading)}</h2><p>${e(message)}</p>
    <a href="${e(url)}" rel="noreferrer">${e(url)}</a>
    ${missing.length ? `<ul>${missing.map((page) => `<li>${e(page)}</li>`).join('')}</ul>` : ''}
  </section>`;
}

export function agentReadySetupPage(
  workspace: string,
  domain: string,
  task: Exclude<ReadinessTask, 'add'>,
  setup: SitemapSetup = {},
) {
  const target = paths[task];
  const domainUrl = 'https://' + domain;
  const sitemapUrl = domainUrl + '/sitemap.xml';
  const managed = task === 'discovery' && setup.managed;
  const back =
    `https://scan.domains.domains/${task === 'sale' ? 'listing-check' : ''}?domain=` +
    encodeURIComponent(domain);
  const portfolio = '/w/' + encodeURIComponent(workspace);
  const add = agentReadySetupLink(domain, 'add');
  const action =
    task === 'sale'
      ? `<section class="sale-setup-guide" data-sale-setup data-domain="${e(domain)}" data-portfolio="${portfolio}" data-endpoint="${portfolio}/sales/listings">
        <button type="button" disabled>Open or create Sales draft</button>
        <p role="status"></p>
        <ol>
          <li>Add the domain to your portfolio if needed. Review the private draft and any suggested description, verify domain control, then publish with a way for buyers to contact you.</li>
          <li>In the editor, open <strong>Build a for-sale DNS record</strong> and copy the TXT value.</li>
          <li>At your DNS provider, add that value at <code>_for-sale.${e(domain)}</code>. Run the readiness check again to verify it.</li>
        </ol>
        <div class="setup-links"><a href="${e(add)}">Add this domain to my portfolio</a><a href="${portfolio}/#/sales/listings">Open Sales pages</a></div>
      </section><script src="${saleSetupScriptPath}" defer></script>`
      : task === 'discovery'
        ? `${sitemapResult(sitemapUrl, setup)}
        <form method="post" action="${agentReadySitemapPath}">
          ${
            managed
              ? `<input type="hidden" name="site" value="${e(domainUrl)}"><input type="hidden" name="urls" value="${e(domainUrl + '/')}">`
              : `<label for="setup-site">Website address</label>
              <input type="url" required id="setup-site" name="site" value="${e(domainUrl)}">
              <label for="setup-sitemap-pages">Public page URLs, one per line</label>
              <textarea rows="4" maxlength="8000" required id="setup-sitemap-pages" name="urls">${e(setup.urls ?? domainUrl + '/')}</textarea>`
          }
          <div class="setup-actions">
            ${managed ? '' : '<button type="submit">Download sitemap.xml</button>'}
            <button type="submit" formaction="${agentReadySitemapVerifyPath}">Verify published sitemap</button>
          </div>
        </form>`
        : task === 'content'
          ? `<a class="primary" href="${portfolio}/#/public-page">Open Your site</a>`
          : task === 'connect'
            ? '<a class="primary" href="/account/mcp">Open MCP settings</a>'
            : task === 'domain'
              ? `<a class="primary" href="${e(add)}">Add ${e(domain)} to my portfolio</a>`
              : `<a class="primary" href="${portfolio}/">Open my portfolio</a>`;
  return page(
    'Agent readiness setup',
    `<style>
    .readiness-setup{max-width:680px;margin:38px auto 65px}.readiness-setup h1{margin:4px 0 10px}.readiness-setup p{margin:8px 0 14px}.readiness-setup textarea{display:block;width:100%;font:inherit}.readiness-setup form{margin:16px 0}.readiness-setup form button{margin-top:10px}.readiness-setup .setup-domain{color:var(--muted);font-weight:650}.readiness-setup .setup-links{display:flex;flex-wrap:wrap;gap:9px 20px;margin-top:20px}
    .readiness-setup .setup-actions{display:flex;flex-wrap:wrap;gap:0 12px}.sitemap-result{margin:20px 0;padding:15px 18px;border:1px solid var(--line);border-radius:8px;overflow-wrap:anywhere}.sitemap-result h2{margin:0}.sitemap-result[data-result=verified]{border-color:var(--accent)}
    .readiness-setup-sale h1{font-size:clamp(34px,5.5vw,58px)}.sale-setup-guide{margin:22px 0;padding:clamp(16px,4vw,25px);border:1px solid var(--line);border-radius:12px;background:#fff}.sale-setup-guide [role=status]:empty{display:none}.sale-setup-guide ol{margin:16px 0 0;padding-left:24px}.sale-setup-guide li{padding:3px 0}.sale-setup-guide code{overflow-wrap:anywhere}.sale-setup-guide .setup-links{margin-top:14px}
    </style><section class="readiness-setup${task === 'sale' ? ' readiness-setup-sale' : ''}"><p class="setup-domain">${e(domain)}</p><h1>${e(managed ? 'Verify your sitemap' : target.heading)}</h1><p>${e(managed ? 'Domains.Domains publishes a sitemap for your live homepage and collections. Verify that it is reachable on your domain and includes your homepage.' : target.guidance)}</p>${action}
    <div class="setup-links"><a href="/account/readiness/${e(domain)}?goal=${task === 'sale' ? 'sale' : 'website'}">Recheck in portfolio</a>${managed ? `<a href="${portfolio}/#/public-page">Open Your site</a>` : `<a href="${portfolio}/">My portfolio</a>`}<a href="${e(back)}">${task === 'sale' ? 'Recheck the sale listing' : 'Run the full readiness check'} ↗</a></div></section>`,
  );
}
