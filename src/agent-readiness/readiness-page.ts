import { publicPageStyles } from '../shared/public-page-style';
import { salesEscape as escape } from '../shared/render-sales-lander';
import { hostedOrigin } from './scan';
import { scannerScriptPath } from './page';
import { agentReadySetupLink } from './setup-link';
import type { checkWebsiteReadiness } from './website-readiness';

import type { SaleVisibility } from './sale-visibility';

type Result = Awaited<ReturnType<typeof checkWebsiteReadiness>>;
type Screen = {
  domain: string;
  result?: Result;
  sale?: SaleVisibility;
  error?: string;
};

const states = {
  pass: 'Passed',
  fix: 'Needs attention',
  unknown: 'Couldn’t verify',
  skipped: 'Pending',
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
    primary?.title === 'Check page discovery' &&
    result.checks.slice(0, 3).every((check) => check.state === 'pass');
  const passed = result.checks.filter((check) => check.state === 'pass').length;
  const title = !primary
    ? 'Public homepage checks passed'
    : discoveryOnly
      ? primary.state === 'unknown'
        ? 'Homepage checks passed. Verify page discovery.'
        : 'Homepage checks passed. Improve page discovery.'
      : primary.state === 'unknown'
        ? 'Couldn’t confirm readiness'
        : 'Needs attention';

  return { primary, passed, title };
}

type Check = Result['checks'][number];

export function codingAgentPrompt(
  result: Result,
  checks: readonly Check[] = result.checks,
) {
  const findings = checks.flatMap((check) =>
    check.fix && (check.state === 'fix' || check.state === 'unknown')
      ? [{ ...check, fix: check.fix }]
      : [],
  );
  if (!findings.length) return '';
  return [
    'Use this scan of ' +
      result.domain +
      ' to investigate the findings below. The evidence was collected at ' +
      result.checkedAt +
      '.',
    'Work only on ' +
      result.domain +
      ' and the configuration I control. Reproduce each finding with a signed-out GET before editing. Trace the URL to the deployment, route, or file that serves it. If you cannot locate or access that source, give me the exact setting or file to find and the evidence I need to check it.',
    'Keep edits local or in a reviewable diff. Ask before publishing or changing DNS, access controls, or crawler policy. Protect private pages and training restrictions.',
    ...findings.map((finding, index) =>
      [
        index +
          1 +
          '. ' +
          finding.title +
          (finding.state === 'unknown' ? ' (verify first)' : ''),
        'Observed: ' + finding.detail,
        ...(finding.evidence ?? []).map(
          ({ label, url, response }) =>
            'Evidence: ' + label + ' at ' + url + ' returned ' + response + '.',
        ),
        finding.state === 'unknown'
          ? 'Verify first: Repeat the request and inspect the source, hosting, or edge logs for the cause. A temporary or blocked response is inconclusive. Leave configuration as-is until you can reproduce a specific problem.'
          : 'Change if reproduced: ' + finding.fix.steps,
        finding.fix.resource ? 'Reference: ' + finding.fix.resource : '',
        'Retest: ' + finding.fix.retest,
      ]
        .filter(Boolean)
        .join('\n'),
    ),
    'Run the retest against your preview when available, then repeat it on the public URL after an approved deployment. Report the file or setting, the observed response and expected result, and any decision or access you still need from me.',
  ].join('\n\n');
}

function copyPrompt(
  id: string,
  label: string,
  status: string,
  prompt: string,
  heading: string,
) {
  return `<div class="copy-line"><button type="button" data-copy="${id}" data-copy-label="${status}"${heading ? ` aria-describedby="${heading}"` : ''}>${label}</button><span role="status" data-copy-status></span></div>
    <details class="manual-fix"><summary>View prompt</summary>
      <label for="${id}">${status} prompt</label>
      <textarea id="${id}" rows="${heading ? 7 : 10}" readonly>${escape(prompt)}</textarea>
    </details>`;
}

function checkRow(result: Result, check: Check, index: number) {
  const heading = 'check-title-' + index;
  const diagnostic = check.state === 'unknown';
  return `<li>
    <div class="check-heading"><strong id="${heading}" tabindex="-1">${escape(check.title)}</strong><span class="check-state" data-state="${check.state}">${states[check.state]}</span></div>
    <p>${escape(check.detail)}</p>
    ${
      check.evidence?.length
        ? `<dl class="check-evidence" aria-label="Evidence">
      ${check.evidence.map((item) => `<div><dt>${escape(item.label)}</dt><dd><a rel="noreferrer" href="${escape(item.url)}">${escape(item.url)}</a><span>${escape(item.response)}${item.destination ? ' · Redirect to ' + escape(item.destination) : ''}</span></dd></div>`).join('')}
    </dl>`
        : ''
    }
    ${
      check.fix
        ? `<p class="check-action"><strong>${escape(check.fix.label)}.</strong> ${escape(diagnostic ? 'Repeat the public check to confirm the problem before changing your site.' : check.fix.steps)}${check.fix.resource && check.fix.resourceLabel ? ` <a href="${escape(check.fix.resource)}" rel="noreferrer">${escape(check.fix.resourceLabel)} ↗</a>` : ''}</p>
      <p class="check-action"><strong>Retest.</strong> ${escape(check.fix.retest)}</p>
      <div class="check-prompt">${copyPrompt('ready-fix-' + index, diagnostic ? 'Copy diagnostic prompt' : 'Copy repair prompt', diagnostic ? 'Diagnostic' : 'Repair', codingAgentPrompt(result, [check]), heading)}</div>`
        : ''
    }
  </li>`;
}

function destinationList(destinations: SaleVisibility['destinations']) {
  type Item = SaleVisibility['destinations'][number];
  const groups = new Map<
    string,
    Map<string, { item: Item; sources: Set<Item['source']> }>
  >();
  for (const item of destinations) {
    const key = item.marketplace ?? item.title;
    const group = groups.get(key) ?? new Map();
    const address = item.href ?? item.address;
    const existing = group.get(address);
    if (existing) existing.sources.add(item.source);
    else group.set(address, { item, sources: new Set([item.source]) });
    groups.set(key, group);
  }
  return `<ul class="sale-destinations" aria-label="Public sale destinations">
    ${Array.from(
      groups,
      ([title, group]) => `<li><strong>${escape(title)}</strong>
      ${Array.from(
        group.values(),
        ({ item, sources }) => `<div class="sale-destination">
        <span class="sale-source">${escape([...sources].join(' · '))}</span>
        ${item.href ? `<a href="${escape(item.href)}" rel="noreferrer">${escape(item.address)} <span aria-hidden="true">↗</span></a>` : `<span class="sale-address">${escape(item.address)}</span>`}
      </div>`,
      ).join('')}
    </li>`,
    ).join('')}
  </ul>`;
}

function salePanel(domain: string, sale: SaleVisibility) {
  const status = sale.dns?.status ?? 'unavailable';
  const active = sale.listings.filter((listing) => listing.status === 'active');
  const other = sale.listings.filter((listing) => listing.status !== 'active');
  const title = active.length
    ? active.length +
      (active.length === 1
        ? ' active listing verified'
        : ' active listings verified')
    : 'No active listing verified';
  const dnsLabel = {
    published: 'Published',
    absent: 'No TXT record',
    invalid: 'Record not recognized',
    unavailable: 'Couldn’t verify',
  }[status];
  const setup = hostedOrigin + agentReadySetupLink(domain, 'sale');
  return `<section class="report-panel sale-panel" aria-labelledby="for-sale-title">
    <header><h2 id="for-sale-title">Sale visibility</h2><p class="sale-verdict">${escape(title)}</p></header>
    <ul class="sale-destinations buyer-listings" aria-label="Marketplace listing checks">
      ${[...active, ...other]
        .map((listing) => {
          const state =
            listing.status === 'active'
              ? 'Active'
              : listing.status === 'not-shown'
                ? 'No listing shown'
                : 'Couldn’t verify';
          return `<li>
          <div class="listing-check-heading"><a href="${escape(listing.url)}" rel="noreferrer">${escape(listing.marketplace)} <span aria-hidden="true">↗</span></a>
            <span class="listing-status" data-state="${listing.status}">${state}</span></div>
          <div class="listing-check-detail"><span>${escape(listing.detail)}${listing.checkedAt ? ` <time datetime="${escape(listing.checkedAt)}">· ${escape(listing.checkedAt.slice(11, 16))} UTC</time>` : ''}</span>
          ${listing.price ? `<strong>${escape(listing.price.currency)} ${escape(listing.price.amount)}</strong>` : ''}
          </div>
          ${listing.status === 'active' ? '' : `<p class="listing-check-detail">If you list here, confirm the exact domain is published in your marketplace account, then open the public link above.</p>`}
        </li>`;
        })
        .join('')}
    </ul>
    <h3 class="sale-signal-heading">DNS and routing signals</h3>
    <dl class="sale-dns"><div><dt>For-sale DNS</dt><dd>${dnsLabel}${sale.dns?.dns.dnssecAuthenticated ? ' · DNSSEC authenticated' : ''}</dd></div>
      <div><dt>Record checked</dt><dd><code>${escape(sale.dns?.dns.name ?? '_for-sale.' + domain)}</code></dd></div>
    </dl>
    ${sale.destinations.length ? destinationList(sale.destinations) : ''}
    ${
      sale.prices.length
        ? `<dl class="sale-prices" aria-label="Advertised asking prices">${sale.prices
            .map(
              ({ amount, source }) =>
                `<div><dt>${escape(source)}</dt><dd>${escape(amount.currency)} ${escape(amount.amount)}</dd></div>`,
            )
            .join('')}</dl>`
        : ''
    }
    ${
      status !== 'published' || !sale.destinations.length
        ? `<div class="sale-next">
      <h3>${active.length || sale.destinations.length ? 'Make your sale link discoverable' : status === 'published' ? 'Add a way for buyers to reach you' : 'Selling this domain?'}</h3>
      <p>Open or create a Sales page, then build the For-sale DNS record for your domain.</p>
      <a class="cta sale-action" href="${escape(setup)}">Set up in Domains.Domains <span aria-hidden="true">→</span></a>
    </div>`
        : ''
    }
    <p class="sale-scope">A public lookup can only report what the page showed. DNS and routing signals show where a domain points.</p>
  </section>`;
}

function report(result: Result, sale?: SaleVisibility) {
  const { primary, passed, title } = readinessSummary(result);
  const active =
    sale?.listings.filter((listing) => listing.status === 'active') ?? [];
  const listing =
    active.find((item) => item.marketplace === 'Domains.Domains') ?? active[0];
  const headline = !primary && listing ? 'Public listing verified' : title;
  const detail = primary?.detail ?? result.checks[1].detail;
  const prompt = codingAgentPrompt(result);
  return `<section class="report" aria-labelledby="ready-verdict">
    <div class="report-heading">
      <div>
        <p class="domain"><span>Domain report</span><strong>${escape(result.domain)}</strong></p>
        <h1 id="ready-verdict" tabindex="-1" autofocus>${headline}</h1>
        <p>${escape(detail)}</p>
      </div>
      <dl class="headline-metrics">
        <div><dt>Baseline checks passed</dt><dd>${passed} of ${result.checks.length}</dd></div>
        <div><dt>Homepage checked</dt><dd><a rel="noreferrer" href="${escape(result.url)}">${escape(result.url)}</a></dd></div>
      </dl>
    </div>

    <div class="report-actions" aria-label="Readiness actions">
      <div class="action-group">
        ${
          primary
            ? `<a class="cta product-action" href="#check-title-${result.checks.indexOf(primary)}">${primary.state === 'unknown' ? 'See what to verify' : 'See the first fix'} <span aria-hidden="true">↓</span></a>`
            : `<a class="cta product-action" rel="noreferrer" href="${escape(listing?.url ?? result.url)}">${listing ? 'Open public listing' : 'Open homepage'} <span aria-hidden="true">↗</span></a>`
        }
        ${
          primary?.title === 'Check page discovery' && primary.state === 'fix'
            ? `<a href="${escape(hostedOrigin + agentReadySetupLink(result.domain, 'discovery'))}">Build a sitemap in Domains.Domains</a>`
            : ''
        }
        <button class="ready-recheck" type="submit" form="readiness-form"><span data-scan-label>Check again</span></button>
      </div>
      ${prompt ? `<details class="coding-agent"><summary>Action plan for an assistant</summary>${copyPrompt('ready-fix', 'Copy action plan', 'Action plan', prompt, '')}</details>` : ''}
    </div>

    <div class="report-layout">
      ${sale ? salePanel(result.domain, sale) : ''}
      <div class="report-details">
        <section class="report-panel" aria-labelledby="checks-title">
          <header><h2 id="checks-title">Readiness checks</h2></header>
          <ul class="checks">
          ${result.checks.map((check, index) => checkRow(result, check, index)).join('')}
          </ul>
        </section>
        ${result.evidence
          .map(
            (
              group,
              index,
            ) => `<section class="report-panel" aria-labelledby="evidence-${index}">
          <header><h2 id="evidence-${index}">${escape(group.title)}</h2>${group.title === 'Agent services' ? '<p>Shows published service descriptors. Tool calls and account access are outside this check.</p>' : ''}</header>
          <dl class="observations">${group.observations.map((row) => `<div><dt>${escape(row.label)}</dt><dd>${escape(row.value)}${row.href ? `<span><a rel="noreferrer" href="${escape(row.href)}">${escape(row.detail ?? row.href)} ↗</a></span>` : row.detail ? `<span>${escape(row.detail)}</span>` : ''}</dd></div>`).join('')}</dl>
        </section>`,
          )
          .join('')}
        <p class="report-scope">Checked <time datetime="${escape(result.checkedAt)}">${escape(result.checkedAt.replace('T', ' ').slice(0, 19))} UTC</time>. Public homepage, crawler rules, page discovery, and any published agent service descriptors.</p>
      </div>
    </div>
  </section>`;
}

export function readinessPage({ domain, result, sale, error }: Screen) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${result ? escape(result.domain) + ' · Agent readiness' : 'See what an agent can read on your website.'} · Domains.Domains</title>
<meta name="description" content="Check whether agents can reach, read, and discover the public content on your domain. See what the scan verified and how to retest a finding.">
<style>${publicPageStyles}${styles}</style>
<script src="${scannerScriptPath}" defer></script>
</head><body>
<a class="skip-link" href="#main-content">Skip to content</a>
<header class="public-header"><a class="wordmark" href="${hostedOrigin}/">domains.domains</a><a class="portfolio-link" href="${hostedOrigin}/app">My portfolio ↗</a></header>
<main id="main-content">
  ${
    result
      ? `${report(result, sale)}
    <section class="repeat-scan" aria-labelledby="check-another"><h2 id="check-another">Check a domain</h2>${lookup(domain, error, true)}</section>`
      : `<section class="entry" aria-labelledby="readiness-title">
      <div><h1 id="readiness-title">See what an agent can read on your website.</h1><p>See the response each check received, what you can fix, and how to test it again.</p></div>
      <div class="entry-tool">${lookup(domain, error, false)}<a class="try-domain" href="/?domain=domains.domains">View a live report for domains.domains ↗</a> <a class="try-domain" href="/listing-check">Check a sale listing →</a></div>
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
.entry{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;max-width:700px;padding:24px 0}
.entry h1{margin:0;max-width:100%;font-size:clamp(28px,4vw,40px);font-weight:780;line-height:1.12;letter-spacing:-.04em;text-wrap:wrap}
.entry p{margin:14px 0 0;color:var(--muted);max-width:62ch;line-height:1.5}
.entry-tool,.report-panel,.repeat-scan{border:1px solid var(--line);background:var(--surface);border-radius:10px}
.entry-tool{padding:clamp(16px,3vw,26px)}
#readiness-form label,.manual-fix label{display:block;margin-bottom:5px;font-size:14px;font-weight:680}
.lookup-input{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px}
.lookup-input input{width:100%}
.lookup-input button{white-space:nowrap}
.lookup-progress{margin:3px 0 0;color:var(--muted)}
.lookup-progress:empty{margin:0}
.try-domain{display:inline-block;margin-top:12px;font-weight:650;font-size:14px}
.report{margin-top:clamp(18px,3.3vw,38px)}
.report-heading{display:grid;grid-template-columns:minmax(0,1fr) minmax(210px,.34fr);gap:24px;align-items:end;padding:clamp(20px,4vw,39px);border-radius:var(--radius) var(--radius) 0 0;background:var(--surface);color:var(--ink);border:1px solid var(--line)}
.domain{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;margin:0;color:var(--muted);font-size:14px}
.domain strong{overflow-wrap:anywhere;color:var(--ink);font-size:clamp(20px,3vw,32px);font-weight:700;letter-spacing:-.035em}
.report-heading h1{margin:8px 0 0;font-size:clamp(29px,4.4vw,49px);text-wrap:balance;font-weight:760;line-height:1.05}
.report-heading h1:focus{outline:none}
.report-heading p:last-child{margin:10px 0 0;color:var(--muted);line-height:1.5}
.headline-metrics{margin:0;border-left:1px solid var(--line);padding-left:20px;min-width:0}
.headline-metrics>div+div{margin-top:10px}
.headline-metrics dt{color:var(--muted);font-size:13px}
.headline-metrics dd{margin:2px 0 0;font-weight:650;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.headline-metrics a{color:inherit}
.report-actions{display:flex;align-items:start;justify-content:space-between;gap:12px 24px;flex-wrap:wrap;padding:13px clamp(14px,3vw,24px);background:var(--surface);border:1px solid var(--line);border-top:0;border-radius:0 0 var(--radius) var(--radius)}
.action-group{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.coding-agent{display:flex;flex-wrap:wrap;gap:0 12px;align-items:start;max-width:100%}
.coding-agent:has(details[open]){flex:1 1 100%}
.coding-agent details[open]{width:100%}
.report-layout:not(:has(.sale-panel)){grid-template-columns:minmax(0,1fr);grid-template-areas:"details"}.report-layout{display:grid;grid-template-columns:minmax(0,1.65fr) minmax(270px,1fr);grid-template-areas:"details sale";gap:18px;align-items:start;margin-top:18px}
.report-details{grid-area:details;min-width:0;display:grid;gap:16px}
.coding-agent>summary{cursor:pointer;min-height:40px;padding:8px 0;font-size:14px}.coding-agent .copy-line button,.check-prompt .copy-line button,.ready-recheck{background:var(--surface);color:var(--ink);border-color:var(--line)}
.manual-fix{margin-top:2px}
.manual-fix summary{cursor:pointer;min-height:44px;padding:8px 0;font-weight:660;font-size:14px}
.manual-fix textarea{width:100%;resize:vertical;font-size:14px}
.copy-line{display:flex;gap:8px;flex-wrap:wrap;align-items:center}

.report-panel{overflow:hidden;min-width:0}
.report-panel header{padding:16px clamp(14px,2.5vw,21px)}
.report-panel h2,.repeat-scan h2{margin:0;font-size:20px;font-weight:720;text-wrap:wrap}
.report-panel header p{margin:3px 0 0;color:var(--muted);font-size:14px}
.checks{list-style:none;margin:0;padding:0}
.checks>li,.observations>div{border-top:1px solid var(--line);padding:13px clamp(14px,2.5vw,21px)}
.check-heading{display:flex;align-items:baseline;gap:5px 12px;flex-wrap:wrap;justify-content:space-between}
.checks>li p,.report-scope{margin:3px 0 0;color:var(--muted);font-size:14px;line-height:1.5}
.check-evidence{margin:9px 0 8px;padding:7px 10px;border-left:2px solid var(--line);background:var(--subtle);font-size:13px}
.check-evidence>div{display:grid;grid-template-columns:minmax(116px,.35fr) minmax(0,1fr);gap:2px 9px;padding:3px 0}
.check-evidence dt{font-weight:650}
.check-evidence dd{margin:0;overflow-wrap:anywhere}
.check-evidence dd span{display:block;color:var(--muted)}
.check-prompt{margin-top:9px}
.check-prompt .copy-line button{background:var(--surface);color:var(--ink);border-color:var(--line)}
.check-prompt .manual-fix summary{color:var(--muted)}
.sale-panel{grid-area:sale;min-width:0}
.sale-panel header{background:var(--subtle)}
.sale-panel header h2{font-size:14px;font-weight:690;letter-spacing:0}
.sale-panel header .sale-verdict{font-size:clamp(22px,2.6vw,30px);font-weight:740;letter-spacing:-.042em;color:var(--ink);line-height:1.13;margin-top:5px}
.sale-signal-heading{margin:0;padding:11px clamp(14px,2.5vw,21px) 0;border-top:1px solid var(--line);font-size:14px;font-weight:710}
.listing-check-heading,.listing-check-detail{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:2px 10px}
.listing-check-heading>a{font-size:15px;font-weight:710}
.listing-status,.listing-check-detail{font-size:13px;color:var(--muted)}
.listing-status[data-state=active]{color:var(--accent);font-weight:700}
.listing-check-detail{margin-top:3px}
.listing-check-detail strong{color:var(--ink);font-variant-numeric:tabular-nums}
.sale-dns,.sale-prices{margin:0;padding:12px clamp(14px,2.5vw,21px);font-size:13px;line-height:1.4}
.sale-dns>div,.sale-prices>div{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:2px 10px}
.sale-dns>div+div,.sale-prices>div+div{margin-top:8px}
.sale-dns dt,.sale-prices dt{color:var(--muted)}
.sale-dns dd,.sale-prices dd{margin:0;overflow-wrap:anywhere;font-weight:650;min-width:0}
.sale-dns code{font:inherit}
.sale-prices{border-top:1px solid var(--line);font-variant-numeric:tabular-nums}
.sale-destinations{margin:0;padding:0;list-style:none}
.sale-destinations li{border-top:1px solid var(--line);padding:9px clamp(14px,2.5vw,21px);line-height:1.45}
.sale-destination{display:grid;gap:1px;margin-top:3px}
.sale-destination+.sale-destination{margin-top:6px}
.sale-source,.sale-destinations a,.sale-address{font-size:13px}
.sale-source,.sale-address{color:var(--muted)}
.sale-address,.sale-destinations a{overflow-wrap:anywhere}
.sale-scope{margin:0;padding:12px clamp(14px,2.5vw,21px);border-top:1px solid var(--line);color:var(--muted);font-size:13px;line-height:1.5}
.sale-next{background:var(--subtle);border-top:1px solid var(--line);padding:14px clamp(14px,2.5vw,21px) 17px}
.sale-next h3{margin:0;font-size:16px;font-weight:720}
.sale-next p{margin:4px 0 10px;color:var(--muted);font-size:14px;line-height:1.45}
.sale-action{font-size:14px;min-height:44px;padding:8px 13px}
.check-state{font-size:13px;display:inline-flex;align-items:center;gap:6px;font-weight:670;color:var(--muted)}
.check-state[data-state=pass]{color:var(--accent)}
.check-state:before{content:"";height:6px;width:6px;border-radius:50%;background:currentColor}
.check-state[data-state=fix]{color:var(--ink)}
.check-state[data-state=fix]:before{color:var(--focus)}
.observations{margin:0}
.observations>div{display:grid;grid-template-columns:minmax(0,.7fr) minmax(0,1fr);gap:5px 12px}
.observations dt{font-size:14px;font-weight:650}
.observations dd{margin:0;overflow-wrap:anywhere;font-size:14px}
.observations dd span{display:block;color:var(--muted);font-size:13px}
.repeat-scan{margin-top:18px;padding:14px 15px;max-width:710px}
.repeat-scan h2{margin-bottom:6px}
@media(max-width:810px){.entry{grid-template-columns:1fr;gap:22px}.entry-tool{max-width:650px}.report-heading{grid-template-columns:1fr}.headline-metrics{display:flex;flex-wrap:wrap;gap:6px 18px;border-left:0;border-top:1px solid #547064;padding:10px 0 0}.headline-metrics>div+div{margin:0}}
@media(max-width:720px){.report-layout{grid-template-columns:1fr;grid-template-areas:"sale" "details";gap:13px}.report-actions{gap:8px 12px}.action-group button,.action-group .cta,.coding-agent button{min-height:44px;padding:8px 12px;font-size:14px}}
@media(max-width:540px){.report-heading{gap:14px;padding:17px 16px}.report-heading h1{font-size:clamp(27px,7.2vw,34px);text-wrap:pretty}.headline-metrics{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1fr);gap:8px}.report-actions{padding:10px}.sale-next{padding-top:12px}}
@media(max-width:440px){.check-evidence>div{grid-template-columns:1fr}.lookup-input{grid-template-columns:1fr}.lookup-input button{justify-self:start}.observations>div{grid-template-columns:1fr;gap:1px}.portfolio-link{font-size:13px}.entry h1{font-size:43px}}
`;
