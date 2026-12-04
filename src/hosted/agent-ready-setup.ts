import { escapeHtml as e } from '../shared/html-escape';
import {
  agentReadySetupLink,
  agentReadySitemapPath,
  type ReadinessTask,
} from '../agent-readiness/setup-link';
import { page } from './views';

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
      'List the important public URLs on this domain. Download the sitemap, publish it with your site host, then check the report again.',
  },
  connect: {
    heading: 'Connect your portfolio to agents',
    guidance:
      'Open MCP settings to connect your agent to your Domains.Domains portfolio with the permissions you choose.',
  },
};

export function agentReadySetupPage(
  workspace: string,
  domain: string,
  task: Exclude<ReadinessTask, 'add'>,
) {
  const target = paths[task];
  const domainUrl = 'https://' + domain;
  const back =
    'https://scan.domains.domains/?domain=' + encodeURIComponent(domain);
  const portfolio = '/w/' + encodeURIComponent(workspace);
  const add = agentReadySetupLink(domain, 'add');
  const action =
    task === 'discovery'
      ? `<form method="post" action="${agentReadySitemapPath}">
        <label for="setup-site">Website address</label>
        <input type="url" required id="setup-site" name="site" value="${e(domainUrl)}">
        <label for="setup-sitemap-pages">Public page URLs, one per line</label>
        <textarea rows="4" maxlength="8000" required id="setup-sitemap-pages" name="urls">${e(domainUrl + '/')}</textarea>
        <button type="submit">Download sitemap.xml</button>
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
    </style><section class="readiness-setup"><p class="setup-domain">${e(domain)}</p><h1>${e(target.heading)}</h1><p>${e(target.guidance)}</p>${action}
    <div class="setup-links"><a href="${portfolio}/">My portfolio</a><a href="${e(back)}">Recheck ${e(domain)} ↗</a></div></section>`,
  );
}
