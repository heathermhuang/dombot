import { brandFontPath } from '../shared/brand-font';
import { publicPageStyles } from '../shared/public-page-style';
import { salesEscape as escape } from '../shared/render-sales-lander';
import type { scanReadiness } from './scan';
import { scannerStyles } from './styles';

type Result = Awaited<ReturnType<typeof scanReadiness>>;
type Status = Result['checks'][number]['status'];

const home = 'https://domains.domains';
const manageListings = home + '/account/agent-listings';

export const scannerScriptPath = '/scanner.js';
export const scannerScript = `
const form = document.querySelector('#listing-check');
const progress = document.querySelector('#scan-progress');
form.addEventListener('submit', (event) => {
  progress.textContent = 'Checking public pages and DNS…';
  const label = event.submitter?.querySelector('[data-scan-label]');
  if (label) {
    label.dataset.scanLabel = label.textContent;
    label.textContent = 'Checking…';
  }
  for (const control of form.elements) {
    if (control.type === 'submit') control.disabled = true;
  }
});
window.addEventListener('pageshow', () => {
  progress.textContent = '';
  for (const control of form.elements) {
    if (control.type !== 'submit') continue;
    control.disabled = false;
    const label = control.querySelector('[data-scan-label]');
    if (label?.dataset.scanLabel) label.textContent = label.dataset.scanLabel;
  }
});
`;

const statusText = {
  pass: 'Found',
  missing: 'Not found',
  unverified: 'Couldn’t verify',
};
const statusSymbol = { pass: '✓', missing: '−', unverified: '?' };

function outcome(label: string, status: Status, detail: string) {
  return `<li class="outcome">
    <span class="signal" data-status="${status}" aria-hidden="true">${statusSymbol[status]}</span>
    <div><strong>${label}</strong><span class="outcome-detail">${detail}</span></div>
  </li>`;
}

function nextStep(lander: Status, contact: Status, price: Status) {
  const manage = `<a class="cta" href="${manageListings}">Manage my listings <span aria-hidden="true">↗</span></a>`;
  if (lander === 'unverified' || contact === 'unverified')
    return {
      title: 'Try the scan again',
      detail:
        'We couldn’t verify the public listing or its inquiry link. Recheck before changing your listing.',
      action:
        '<button type="submit" form="listing-check"><span data-scan-label>Run scan again</span> <span aria-hidden="true">↻</span></button>',
      tone: 'review',
    };
  if (lander === 'missing')
    return {
      title: 'Publish a public listing first',
      detail:
        'If you want inquiries for this domain, publish a listing and have the domain open that page. Then scan again.',
      action: manage,
      tone: 'review',
    };
  if (contact === 'missing')
    return {
      title: 'Add a clear way to get in touch',
      detail:
        'Add an inquiry form or a link to your offer or broker page, then run the scan again.',
      action: manage,
      tone: 'review',
    };
  return {
    title: 'Your listing advertises a way to get in touch',
    detail:
      price === 'pass'
        ? 'We also found a machine-readable asking price. Rescan after changes to your listing.'
        : price === 'unverified'
          ? 'We couldn’t verify the asking price. Rescan if you publish a firm price.'
          : 'If you want buyers to see a firm asking price, publish it in a format their assistants can read.',
    action: '',
    tone: 'confirmed',
  };
}

function report(result: Result, index: number) {
  const checks = new Map(
    result.checks.map((check) => [check.id, check.status]),
  );
  const lander = checks.get('lander') ?? 'unverified';
  const contact = checks.get('completion') ?? 'unverified';
  const price = checks.get('structuredPrice') ?? 'unverified';
  const next = nextStep(lander, contact, price);
  const found = result.checks.filter((check) => check.status === 'pass').length;
  const unknown = result.checks.filter(
    (check) => check.status === 'unverified',
  ).length;

  const evidence = result.checks
    .map(
      (check) => `<li>
    <strong>${escape(check.label)}</strong><span>${statusText[check.status]}</span>
    <p>${check.status === 'unverified' ? 'We couldn’t confirm this from public evidence. Try again later.' : escape(check.detail)}</p>
  </li>`,
    )
    .join('');

  return `<article class="scan-result" id="listing-${index + 1}" aria-labelledby="domain-${index + 1}">
    <h2 id="domain-${index + 1}">${escape(result.domain)}</h2>
    <div class="next-step" data-tone="${next.tone}">
      <div><h3>${next.title}</h3><p>${next.detail}</p></div>
      ${next.action}
    </div>
    <ul class="outcomes" aria-label="What buyers’ assistants can read">
      ${outcome('Public listing', lander, statusText[lander])}
      ${outcome('Asking price', price, price === 'missing' ? 'Not found · optional for inquiry-only listings' : statusText[price])}
      ${outcome('Inquiry or offer link', contact, lander === 'missing' ? 'No listing page found' : statusText[contact])}
    </ul>
    <details class="evidence"><summary><span>Technical evidence</span>
      <span class="evidence-count">${found} of ${result.checks.length} signals found${unknown ? ` · ${unknown} unverified` : ''}</span>
    </summary><ul>${evidence}</ul></details>
  </article>`;
}

const sample = `<aside class="scan-sample" aria-labelledby="sample-title">
  <div class="sample-header"><h2 id="sample-title">Example report</h2><span>Sample data</span></div>
  <ul class="outcomes">
    ${outcome('Public listing', 'pass', 'Found')}
    ${outcome('Asking price', 'pass', 'Found')}
    ${outcome('Inquiry or offer link', 'missing', 'Not found')}
  </ul>
  <p class="sample-action"><strong>Add an inquiry link</strong><span>Give interested buyers a way to reach you.</span></p>
</aside>`;

export function scannerPage(
  domains: string,
  results: Result[],
  error: string,
  maxDomains: number,
  invalidInput: boolean,
) {
  const hasReports = results.length > 0;
  const form = `<form class="scan-form" method="post" action="/" id="listing-check">
    <label for="domains">Domain names</label>
    <p id="scan-hint">Up to ${maxDomains}, one per line or separated by commas. Use names without https://.</p>
    <textarea id="domains" name="domains" rows="3" required maxlength="1300" spellcheck="false" autocapitalize="off" autocomplete="off"
      placeholder="yourdomain.com" aria-describedby="scan-hint${error ? ' scan-error' : ''}"${invalidInput ? ' aria-invalid="true"' : ''}>${escape(domains)}</textarea>
    ${error ? `<p class="error" id="scan-error" role="alert" tabindex="-1" autofocus>${escape(error)}</p>` : ''}
    <div class="form-actions">
      <button type="submit"><span data-scan-label>${hasReports ? 'Run scan again' : 'Check listings'}</span> <span aria-hidden="true">→</span></button>
      <span id="scan-progress" role="status"></span>
    </div>
  </form>`;

  const reports = `<div class="results-header">
    <div><h1 tabindex="-1" autofocus>Listing report</h1><p>Checked the public pages and DNS for ${results.length} ${results.length === 1 ? 'domain' : 'domains'}.</p></div>
    <a href="#listing-check">Edit and rescan ↓</a>
  </div>
  ${
    results.length > 1
      ? `<nav class="report-index" aria-label="Jump to a domain">${results
          .map(
            (result, index) =>
              `<a href="#listing-${index + 1}">${escape(result.domain)}</a>`,
          )
          .join('')}</nav>`
      : ''
  }
  ${results.map(report).join('')}
  ${form}`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${hasReports ? 'Listing report' : 'Domain listing checker'} · Domains.Domains</title>
  <meta name="description" content="See what buyers’ assistants can find on your public domain listing and what to fix next.">
  <link rel="preload" as="font" type="font/woff2" href="${brandFontPath}" crossorigin>
  <style>${publicPageStyles}${scannerStyles}</style>
  <script src="${scannerScriptPath}" defer></script>
</head>
<body>
  <a class="skip-link" href="#main-content">Skip to content</a>
  <header class="public-header">
    <a class="wordmark" href="${home}/">domains.domains</a>
    <a class="portfolio-link" href="${home}/app">My portfolio <span aria-hidden="true">↗</span></a>
  </header>
  <main id="main-content">
    ${
      hasReports
        ? reports
        : `<div class="scan-grid">
      <section class="scan-intro">
        <h1>Check your<br class="wide-break"> domain listing.</h1>
        <p>See if a buyer’s AI can find your listing, read an asking price, and find a way to reach you.</p>
        ${form}
        <p class="scan-scope">We check each domain’s public website and DNS, including where the homepage redirects.</p>
      </section>
      ${sample}
    </div>`
    }
  </main>
  <footer class="public-footer">
    <nav aria-label="More from Domains.Domains"><a href="${manageListings}">Manage my listings</a><a href="${home}/connect-agent">Buyer catalog</a><a href="${home}/source">Source · AGPL</a></nav>
    <p class="attribution">domains.domains is a hosted, multi-tenant version of <a href="https://github.com/aoxborrow/dombot">aoxborrow/dombot</a>.</p>
  </footer>
</body>
</html>`;
}
