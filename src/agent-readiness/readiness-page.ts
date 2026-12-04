import { publicPageStyles } from '../shared/public-page-style';
import { salesEscape as escape } from '../shared/render-sales-lander';
import { hostedOrigin } from './scan';
import { scannerScriptPath } from './page';
import { maxSitemapInput, sitemapPath } from './sitemap';
import type { checkWebsiteReadiness } from './website-readiness';

type Result = Awaited<ReturnType<typeof checkWebsiteReadiness>>;
type Screen = { domain: string; result?: Result; error?: string };

const statusLabels = {
  pass: 'Passed',
  fix: 'Needs a fix',
  unknown: 'Couldn’t verify',
  skipped: 'Pending',
};

function sitemapBuilder(site: string) {
  const origin = new URL(site).origin;
  return `<section id="sitemap-builder" class="next-fix" aria-labelledby="builder-title">
      <h2 id="builder-title">Build your sitemap</h2>
      <p>Add the important public pages on ${escape(origin)}. Download the file and publish it at <code>/sitemap.xml</code> with your site host.</p>
      <form method="post" action="${sitemapPath}">
        <input type="hidden" name="site" value="${escape(origin)}">
        <label for="sitemap-pages">Public page URLs, one per line</label>
        <textarea id="sitemap-pages" name="urls" rows="4" required maxlength="${maxSitemapInput}">${escape(site)}</textarea>
        <button type="submit">Download sitemap.xml</button>
      </form>
    </section>`;
}

function report(result: Result) {
  const first = result.checks.find(
    (check) => check.state === 'fix' || check.state === 'unknown',
  );
  const discoveryOnly =
    first?.title === 'Find other pages' &&
    result.checks.slice(0, 3).every((check) => check.state === 'pass');
  const headline = !first
    ? 'Ready for public content'
    : discoveryOnly
      ? 'Homepage ready. Improve page discovery.'
      : result.checks.some((check) => check.state === 'fix')
        ? 'Needs attention'
        : 'Couldn’t confirm readiness';
  const canBuild = first?.title === 'Find other pages' && first.state === 'fix';
  const productUrl = hostedOrigin + '/account/setup/add-domain';
  const prompt =
    first?.fix &&
    [
      'Help me make ' + result.domain + ' ready for agents.',
      'Finding: ' + first.detail,
      'Suggested change: ' + first.fix.steps,
      'Confirm the finding against the public URL before making changes. Then verify the fix on the published site.',
    ].join('\n\n');
  return `<section class="ready-report" aria-labelledby="ready-verdict">
    <div class="verdict" data-ready="${!first}">
      <span class="result-domain">${escape(result.domain)}</span>
      <h1 id="ready-verdict" tabindex="-1" autofocus>${headline}</h1>
      <p>${first ? escape(first.detail) : 'The homepage opens, contains readable content, and gives agents a way to find more pages.'}</p>
      ${first ? `<a class="cta ready-product" href="${canBuild ? '#sitemap-builder' : productUrl}">${canBuild ? 'Build a sitemap in Domains.Domains' : 'Continue in Domains.Domains'} <span aria-hidden="true">→</span></a>` : ''}
    </div>
    <section class="ready-checks" aria-labelledby="checks-title">
      <h2 id="checks-title">Readiness checks</h2>
      <ul>
        ${result.checks
          .map(
            (check) => `<li>
          <div><strong>${escape(check.title)}</strong><span class="check-state" data-state="${check.state}">${statusLabels[check.state]}</span></div>
          <p>${escape(check.detail)}</p>
          ${check !== first && check.fix ? `<p><strong>${escape(check.fix.label)}.</strong> ${escape(check.fix.steps)}</p>` : ''}
        </li>`,
          )
          .join('')}
      </ul>
      <p class="scope">Checked ${escape(result.checkedAt.replace('T', ' ').slice(0, 19))} UTC. This report covers public homepage access, content, search crawler rules, and page discovery.</p>
    </section>
    ${canBuild ? sitemapBuilder(result.url) : ''}
    ${
      first?.fix
        ? `<section class="next-fix" aria-labelledby="fix-title">
      <p class="fix-label">Repair guidance</p>
      <h3 id="fix-title">${escape(first.fix.label)}</h3>
      ${!canBuild ? '<p>Add the domain to your portfolio to review its setup. Your existing website host controls its content, crawl rules, and HTTPS certificate.</p>' : ''}
      <p>${escape(first.fix.steps)}</p>
      ${first.fix.resource ? `<p><a href="${escape(first.fix.resource)}" rel="noreferrer">${escape(first.fix.resourceLabel ?? 'Open source')} ↗</a></p>` : ''}
      <details><summary>Give this fix to your developer or coding agent</summary>
        <label for="ready-fix">Instructions</label>
        <textarea id="ready-fix" rows="7" readonly>${escape(prompt)}</textarea>
        <div class="ready-actions"><button type="button" data-copy="ready-fix" data-copy-label="Instructions">Copy instructions</button><span role="status" data-copy-status></span></div>
      </details>
    </section>`
        : ''
    }
    <button class="ready-recheck" type="submit" form="readiness-form">Check again</button>
  </section>`;
}

export function readinessPage({ domain, result, error }: Screen) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Is your domain agent-ready? · Domains.Domains</title>
<meta name="description" content="Check whether agents can reach, read, and discover the public content on your domain. Get a practical fix and check again.">
<style>${publicPageStyles}${styles}</style>
<script src="${scannerScriptPath}" defer></script>
</head><body>
<a class="skip-link" href="#main-content">Skip to content</a>
<header class="public-header"><a class="wordmark" href="${hostedOrigin}/">domains.domains</a></header>
<main id="main-content">
  ${result ? report(result) : ''}
  <section class="${result ? 'ready-intro ready-repeat' : 'ready-intro'}">
    ${result ? '<h2>Check a domain</h2>' : '<h1>Is your domain agent-ready?</h1>'}
    ${result ? '' : '<p>See whether AI agents can reach and read your site. Get the next fix when something blocks them.</p>'}
    <form id="readiness-form" method="get" action="/" data-scan-form>
      <label for="ready-domain">Domain name</label>
      <div class="ready-input"><input id="ready-domain" name="domain" required maxlength="253" autocomplete="off" spellcheck="false" autocapitalize="none" placeholder="example.com" value="${escape(domain)}"${error ? ' aria-describedby="ready-error"' : ''}>
      <button type="submit"><span data-scan-label>Check my domain</span> <span aria-hidden="true">→</span></button></div>
      ${error ? `<p role="alert" id="ready-error">${escape(error)}</p>` : ''}
      <p role="status" class="ready-progress"></p>
    </form>
    ${result ? '' : '<a class="try-domain" href="/?domain=domains.domains">Try the report for domains.domains</a>'}
  </section>
</main>
<footer class="public-footer"><a href="${hostedOrigin}/source">Source · AGPL</a>
<p class="attribution">domains.domains is a hosted, multi-tenant version of <a href="https://github.com/aoxborrow/dombot">aoxborrow/dombot</a>.</p></footer>
</body></html>`;
}

const styles = `
main,.public-header,.public-footer{max-width:760px}
.ready-intro{padding:clamp(28px,7vw,68px) 0 24px}
.ready-intro h1{margin:0;max-width:21ch;font-size:clamp(35px,7vw,61px);font-weight:780;text-wrap:wrap;line-height:1.03}
.ready-intro p{margin:10px 0 0;color:var(--muted)}
.ready-intro form{margin-top:20px}
.ready-intro label,.next-fix label{display:block;margin-bottom:5px;font-size:14px;font-weight:650}
.ready-input{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;max-width:650px}
.ready-progress:empty{margin:0}
.try-domain{display:inline-block;margin-top:12px;font-weight:650}
.verdict{background:#18382c;color:#fbfff5;padding:clamp(16px,4vw,26px);border-radius:12px}
.result-domain{font-size:14px;font-weight:660;color:#c9f0b6}
.verdict h1{font-size:clamp(26px,5vw,42px);margin:2px 0 0;text-wrap:wrap;font-weight:750}
.verdict p{margin:5px 0 0}
.ready-report{margin-top:clamp(15px,4vw,36px)}
.ready-product{margin-top:12px;background:#c9f0b6;color:#173527;border-color:#c9f0b6}
.ready-repeat{padding:20px 0 0;margin-top:18px;border-top:1px solid var(--line)}
.ready-repeat h2,.ready-checks h2,.next-fix h2{margin:0;font-size:20px;font-weight:720}
.ready-repeat form{margin-top:7px}
#sitemap-builder{scroll-margin-top:1rem}
#sitemap-builder form{margin-top:12px}#sitemap-builder button{margin-top:6px}
.next-fix{margin-top:15px;background:var(--subtle);border-left:3px solid var(--accent);padding:12px 16px;border-radius:5px}
.next-fix h3,.next-fix p{margin:4px 0}
.next-fix .fix-label{font-size:14px;color:var(--muted);font-weight:650}
.next-fix textarea{width:100%;resize:vertical;font-size:14px}
.ready-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ready-checks{margin-top:13px;border-top:1px solid var(--line)}
.next-fix summary{min-height:44px;padding:8px 0;font-weight:660;cursor:pointer}
.ready-checks ul{list-style:none;margin:6px 0 0;padding:0}
.ready-checks li{border-top:1px solid var(--line);padding:9px 0}
.ready-checks li div{display:flex;align-items:center;gap:8px 18px;flex-wrap:wrap;justify-content:space-between}
.ready-checks li p,.scope{margin:3px 0 0;color:var(--muted)}
.check-state{font-size:14px;font-weight:650;color:var(--muted)}
.check-state[data-state=pass]{color:var(--accent)}
.ready-recheck{margin-top:10px;background:var(--surface);color:var(--ink);border-color:var(--line)}
@media(max-width:520px){.ready-input{grid-template-columns:1fr}.ready-input button{justify-self:start}}
`;
