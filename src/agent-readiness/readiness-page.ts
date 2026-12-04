import { publicPageStyles } from '../shared/public-page-style';
import { salesEscape as escape } from '../shared/render-sales-lander';
import { hostedOrigin } from './scan';
import { scannerScriptPath } from './page';
import { agentReadySetupLink, type ReadinessTask } from './setup-link';
import type { checkWebsiteReadiness } from './website-readiness';

type Result = Awaited<ReturnType<typeof checkWebsiteReadiness>>;
type Screen = { domain: string; result?: Result; error?: string };

const states = {
  pass: 'Passed',
  fix: 'Needs attention',
  unknown: 'Couldn’t verify',
  skipped: 'Pending',
};

const tasks: Record<string, ReadinessTask> = {
  'Open the homepage': 'domain',
  'Read the homepage': 'content',
  'Allow AI search crawlers': 'crawlers',
  'Find other pages': 'discovery',
};

function lookup(domain: string, error: string | undefined, repeat: boolean) {
  return `<form id="readiness-form" method="get" action="/" data-scan-form>
    <label for="ready-domain">${repeat ? 'Check a domain or website URL' : 'Domain or website URL'}</label>
    <div class="lookup-input">
      <input id="ready-domain" name="domain" required maxlength="2048" autocomplete="off" spellcheck="false" autocapitalize="none" placeholder="domains.domains" value="${escape(domain)}"${error ? ' aria-invalid="true" aria-describedby="ready-error"' : ''}>
      <button type="submit"><span data-scan-label>${repeat ? 'Run another check' : 'Check my domain'}</span></button>
    </div>
    ${error ? `<p role="alert" id="ready-error" tabindex="-1" autofocus>${escape(error)}</p>` : ''}
    <p role="status" class="lookup-progress"></p>
  </form>`;
}

function readinessSummary(result: Result) {
  const primary = result.checks.find(
    (check) => check.state === 'fix' || check.state === 'unknown',
  );
  const discoveryOnly =
    primary?.title === 'Find other pages' &&
    result.checks.slice(0, 3).every((check) => check.state === 'pass');
  const passed = result.checks.filter((check) => check.state === 'pass').length;
  const state = !primary ? 'pass' : discoveryOnly ? 'fix' : primary.state;
  const title = !primary
    ? 'Ready for public content'
    : discoveryOnly
      ? 'Homepage ready. Improve page discovery.'
      : state === 'unknown'
        ? 'Couldn’t confirm readiness'
        : 'Needs attention';

  return { primary, passed, title };
}

export function codingAgentPrompt(result: Result) {
  const findings = result.checks.flatMap((check) =>
    check.fix && (check.state === 'fix' || check.state === 'unknown')
      ? [
          {
            title: check.title,
            evidence: check.detail,
            action: check.fix.steps,
            resource: check.fix.resource,
            verifyFirst: check.state === 'unknown',
          },
        ]
      : [],
  );
  if (!findings.length) return '';
  const pending = result.checks.filter((check) => check.state === 'skipped');
  return [
    'Help me make the public website for ' +
      result.domain +
      ' easier for AI agents to reach, read, and navigate.',
    'Homepage checked: ' + result.url,
    'Work in the site repository or hosting project. Review the public evidence and existing configuration. Prepare the changes below and confirm with me before publishing or changing DNS, access controls, or intentional crawler policies. Keep private pages and training restrictions protected.',
    ...findings.map((finding, index) =>
      [
        index +
          1 +
          '. ' +
          finding.title +
          (finding.verifyFirst ? ' (verify first)' : ''),
        'Observed: ' + finding.evidence,
        'Action: ' + finding.action,
        finding.resource ? 'Reference: ' + finding.resource : '',
      ]
        .filter(Boolean)
        .join('\n'),
    ),
    pending.length
      ? 'After the homepage opens, rerun the scan to check what is still pending: ' +
        pending.map((check) => check.title).join(', ') +
        '.'
      : '',
    'After an approved deployment, verify the public homepage response without JavaScript, check the intended search crawler rules, and confirm that the sitemap or page guide lists the expected public URLs. Rerun https://scan.domains.domains/?domain=' +
      encodeURIComponent(result.domain) +
      ' and summarize what changed, what passed, and what still needs an owner decision.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function report(result: Result) {
  const { primary, passed, title } = readinessSummary(result);
  const task = primary ? (tasks[primary.title] ?? 'domain') : 'connect';
  const next = hostedOrigin + agentReadySetupLink(result.domain, task);
  const fix = primary?.fix;
  const prompt = codingAgentPrompt(result);
  return `<section class="report" aria-labelledby="ready-verdict">
    <div class="report-heading">
      <div>
        <p class="domain"><span>Domain report</span><strong>${escape(result.domain)}</strong></p>
        <h1 id="ready-verdict" tabindex="-1" autofocus>${title}</h1>
        <p>${primary ? escape(primary.detail) : 'The homepage opens, contains readable content, and gives agents a way to find more pages.'}</p>
      </div>
      <dl class="headline-metrics">
        <div><dt>Baseline checks passed</dt><dd>${passed} of ${result.checks.length}</dd></div>
        <div><dt>Homepage checked</dt><dd><a rel="noreferrer" href="${escape(result.url)}">${escape(result.url)}</a></dd></div>
      </dl>
    </div>

    <div class="report-layout">
      <aside class="product-panel" aria-labelledby="product-title">
        <p class="product-brand">domains.domains</p>
        <h2 id="product-title">${primary ? 'Get this domain ready' : 'Put your portfolio to work with agents'}</h2>
        <p>${fix ? escape(fix.label) + '.' : 'Set up MCP access to your Domains.Domains portfolio.'}</p>
        <a class="cta product-action" href="${escape(next)}">${primary ? 'Fix in Domains.Domains' : 'Connect my portfolio to agents'} <span aria-hidden="true">→</span></a>
        <p class="handoff">Your domain carries into setup after sign-in.</p>
        ${
          prompt
            ? `<div class="coding-agent">
          <div class="copy-line"><button type="button" data-copy="ready-fix" data-copy-label="Prompt">Copy coding-agent prompt</button><span role="status" data-copy-status></span></div>
          <p class="handoff">Give your coding agent every actionable finding and the checks to run after publishing.</p>
          <details class="manual-fix"><summary>View prompt</summary>
            <label for="ready-fix">Coding-agent prompt</label>
            <textarea id="ready-fix" rows="10" readonly>${escape(prompt)}</textarea>
          </details>
        </div>`
            : ''
        }
        <button class="ready-recheck" type="submit" form="readiness-form"><span data-scan-label>Check again</span></button>
      </aside>

      <div class="report-details">
        <section class="report-panel" aria-labelledby="checks-title">
          <header><h2 id="checks-title">Readiness checks</h2></header>
          <ul class="checks">
          ${result.checks
            .map(
              (check) => `<li>
            <div><strong>${escape(check.title)}</strong><span class="check-state" data-state="${check.state}">${states[check.state]}</span></div>
            <p>${escape(check.detail)}</p>
            ${check.fix ? `<p><strong>${escape(check.fix.label)}.</strong> ${escape(check.fix.steps)}${check.fix.resource && check.fix.resourceLabel ? ` <a href="${escape(check.fix.resource)}" rel="noreferrer">${escape(check.fix.resourceLabel)} ↗</a>` : ''}</p>` : ''}
          </li>`,
            )
            .join('')}
          </ul>
        </section>
        ${result.evidence
          .map(
            (
              group,
              index,
            ) => `<section class="report-panel" aria-labelledby="evidence-${index}">
          <header><h2 id="evidence-${index}">${escape(group.title)}</h2>${group.title === 'Agent services' ? '<p>Public descriptors tell agents where to start. Tool access depends on the service’s permissions.</p>' : ''}</header>
          <dl class="observations">${group.observations.map((row) => `<div><dt>${escape(row.label)}</dt><dd>${escape(row.value)}${row.detail ? `<span>${escape(row.detail)}</span>` : ''}</dd></div>`).join('')}</dl>
        </section>`,
          )
          .join('')}
        <p class="report-scope">Checked <time datetime="${escape(result.checkedAt)}">${escape(result.checkedAt.replace('T', ' ').slice(0, 19))} UTC</time>. Public homepage, crawler rules, page discovery, and any published agent service descriptors.</p>
      </div>
    </div>
  </section>`;
}

export function readinessPage({ domain, result, error }: Screen) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${result ? escape(result.domain) + ' · Agent readiness' : 'Is your domain agent-ready?'} · Domains.Domains</title>
<meta name="description" content="Check whether agents can reach, read, and discover the public content on your domain. See the evidence and fix gaps in Domains.Domains.">
<style>${publicPageStyles}${styles}</style>
<script src="${scannerScriptPath}" defer></script>
</head><body>
<a class="skip-link" href="#main-content">Skip to content</a>
<header class="public-header"><a class="wordmark" href="${hostedOrigin}/">domains.domains</a><a class="portfolio-link" href="${hostedOrigin}/app">My portfolio ↗</a></header>
<main id="main-content">
  ${
    result
      ? `${report(result)}
    <section class="repeat-scan" aria-labelledby="check-another"><h2 id="check-another">Check a domain</h2>${lookup(domain, error, true)}</section>`
      : `<section class="entry" aria-labelledby="readiness-title">
      <div><h1 id="readiness-title">Is your domain agent-ready?</h1><p>See what agents can reach, read, and discover on your domain. Get the next fix in Domains.Domains.</p></div>
      <div class="entry-tool">${lookup(domain, error, false)}<a class="try-domain" href="/?domain=domains.domains">View a live report for domains.domains ↗</a></div>
    </section>`
  }
</main>
<footer class="public-footer"><a href="${hostedOrigin}/source">Source · AGPL</a>
<p class="attribution">domains.domains is a hosted, multi-tenant version of <a href="https://github.com/aoxborrow/dombot">aoxborrow/dombot</a>.</p></footer>
</body></html>`;
}

const styles = `
main,.public-header,.public-footer{max-width:1080px}
.public-header{padding-block:18px;align-items:center}
.portfolio-link{font-size:14px;font-weight:650}
.entry{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,.8fr);gap:clamp(18px,8vw,92px);align-items:center;padding:clamp(36px,10vw,110px) 0}
.entry h1{margin:0;max-width:15ch;font-size:clamp(42px,6.5vw,78px);font-weight:780;line-height:.97;letter-spacing:-.064em;text-wrap:wrap}
.entry p{margin:14px 0 0;color:var(--muted);max-width:35ch;line-height:1.5}
.entry-tool,.report-panel,.repeat-scan{border:1px solid var(--line);background:var(--surface);border-radius:10px}
.entry-tool{padding:clamp(16px,3vw,26px)}
#readiness-form label,.manual-fix label{display:block;margin-bottom:5px;font-size:14px;font-weight:680}
.lookup-input{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px}
.lookup-input input{width:100%}
.lookup-input button{white-space:nowrap}
.lookup-progress{margin:3px 0 0;color:var(--muted)}
.lookup-progress:empty{margin:0}
.try-domain{display:inline-block;margin-top:12px;font-weight:650;font-size:14px}
.report{margin-top:clamp(20px,4vw,44px)}
.report-heading{display:grid;grid-template-columns:minmax(0,1fr) minmax(200px,.37fr);gap:20px;align-items:end;padding:clamp(17px,3.8vw,34px);border-radius:12px;background:#19392d;color:#fbfff5}
.domain{display:flex;flex-wrap:wrap;gap:4px 10px;margin:0;color:#dcead5;font-size:14px}
.domain strong{overflow-wrap:anywhere;color:#c9f0b6}
.report-heading h1{margin:5px 0 0;font-size:clamp(30px,4.5vw,51px);text-wrap:wrap;font-weight:760;line-height:1.04}
.report-heading h1:focus{outline:none}
.report-heading p:last-child{margin:7px 0 0;color:#e0ebdf;line-height:1.5}
.headline-metrics{margin:0;border-left:1px solid #547064;padding-left:16px;min-width:0}
.headline-metrics>div+div{margin-top:9px}
.headline-metrics dt{color:#dcead5;font-size:13px}
.headline-metrics dd{margin:1px 0 0;font-weight:650;overflow-wrap:anywhere}
.headline-metrics a{color:inherit}
.report-layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(260px,.43fr);grid-template-areas:"details owner";gap:18px;align-items:start;margin-top:17px}
.report-details{grid-area:details;min-width:0;display:grid;gap:13px}
.product-panel{grid-area:owner;position:sticky;top:14px;padding:clamp(14px,2.8vw,23px);background:var(--subtle);border:1px solid var(--line);border-radius:10px;min-width:0}
.product-brand{font-weight:740;letter-spacing:-.04em;font-size:19px;margin:0}
.product-panel h2{margin:5px 0 0;font-size:clamp(22px,3vw,28px);font-weight:730;text-wrap:wrap}
.product-panel p:not(.product-brand){margin:6px 0 0}
.product-action{width:100%;margin-top:12px}
.handoff{font-size:13px;color:var(--muted)}
.coding-agent{margin-top:13px;border-top:1px solid var(--line);padding-top:13px}
.coding-agent .copy-line button{background:var(--surface);color:var(--ink);border-color:var(--line);text-align:left}
.manual-fix{margin-top:2px}
.manual-fix summary{cursor:pointer;min-height:44px;padding:8px 0;font-weight:660;font-size:14px}
.manual-fix textarea{width:100%;resize:vertical;font-size:14px}
.copy-line{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ready-recheck{margin-top:10px;background:var(--surface);color:var(--ink);border-color:var(--line)}
.report-panel{overflow:hidden;min-width:0}
.report-panel header{padding:12px 15px}
.report-panel h2,.repeat-scan h2{margin:0;font-size:20px;font-weight:720;text-wrap:wrap}
.report-panel header p{margin:3px 0 0;color:var(--muted);font-size:14px}
.checks{list-style:none;margin:0;padding:0}
.checks li,.observations>div{border-top:1px solid var(--line);padding:9px 15px}
.checks li div{display:flex;align-items:baseline;gap:5px 12px;flex-wrap:wrap;justify-content:space-between}
.checks li p,.report-scope{margin:3px 0 0;color:var(--muted);font-size:14px;line-height:1.5}
.check-state{font-size:13px;font-weight:670;color:var(--muted)}
.check-state[data-state=pass]{color:var(--accent)}
.observations{margin:0}
.observations>div{display:grid;grid-template-columns:minmax(0,.7fr) minmax(0,1fr);gap:5px 12px}
.observations dt{font-size:14px;font-weight:650}
.observations dd{margin:0;overflow-wrap:anywhere;font-size:14px}
.observations dd span{display:block;color:var(--muted);font-size:13px}
.repeat-scan{margin-top:18px;padding:14px 15px;max-width:710px}
.repeat-scan h2{margin-bottom:6px}
@media(max-width:810px){.entry{grid-template-columns:1fr;gap:22px}.entry-tool{max-width:650px}.report-heading{grid-template-columns:1fr}.headline-metrics{display:flex;flex-wrap:wrap;gap:6px 18px;border-left:0;border-top:1px solid #547064;padding:10px 0 0}.headline-metrics>div+div{margin:0}}
@media(max-width:700px){.report-layout{grid-template-columns:1fr;grid-template-areas:"owner" "details";gap:12px}.product-panel{position:static}.product-action{width:auto}}
@media(max-width:440px){.lookup-input{grid-template-columns:1fr}.lookup-input button{justify-self:start}.observations>div{grid-template-columns:1fr;gap:1px}.portfolio-link{font-size:13px}.entry h1{font-size:43px}}
`;
