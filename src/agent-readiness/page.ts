import { brandFontPath } from '../shared/brand-font';
import { publicPageStyles } from '../shared/public-page-style';
import { salesEscape as escape } from '../shared/render-sales-lander';
import {
  hostedOrigin as home,
  listingAddress,
  type ListingTarget,
  type scanReadiness,
} from './scan';
import { scannerStyles } from './styles';

type Result = Awaited<ReturnType<typeof scanReadiness>> & ListingTarget;
type Status = Result['checks'][number]['status'];

const manageListings = home + '/account/agent-listings';

export const scannerScriptPath = '/scanner.js';
export const scannerScript = `
for (const form of document.querySelectorAll('[data-scan-form]')) {
  const progress = form.querySelector('[role=status]');
  form.addEventListener('submit', (event) => {
    progress.textContent = 'Checking public information…';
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
}
for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const field = document.getElementById(button.dataset.copy);
    const status = button.parentElement.querySelector('[data-copy-status]');
    try {
      await navigator.clipboard.writeText(field.value);
      status.textContent = 'TXT value copied.';
    } catch {
      field.focus();
      field.select();
      status.textContent = 'TXT value selected. Use your copy shortcut.';
    }
  });
}
`;

function scanButton(label: string, url: string, className = 'inline-scan') {
  return `<form class="${className}" method="post" action="/" data-scan-form>
    <input type="hidden" name="domains" value="${escape(url)}">
    <button type="submit"><span data-scan-label>${label}</span> <span aria-hidden="true">→</span></button>
    <span class="scan-progress" role="status"></span>
  </form>`;
}

const sellerLink = `<a class="cta" href="${manageListings}">Open listing dashboard <span aria-hidden="true">↗</span></a>`;
const publishSteps = `<ol>
  <li>Choose <strong>Manage published listings</strong>. If your domain has no draft, choose <strong>Create sales pages</strong>.</li>
  <li>Under <strong>What can a buyer do?</strong>, choose <strong>Send an inquiry</strong> or <strong>Make an offer</strong>.</li>
  <li>Save, choose <strong>Review changes</strong>, then publish. Open the public page to check the button.</li>
</ol>`;

function sellerPlan(
  result: Result,
  lander: Status,
  contact: Status,
  price: Status,
) {
  const address = escape(listingAddress(result));
  const buyerLink = (label: string) =>
    `<a href="${address}" target="_blank" rel="noreferrer">${label} <span aria-hidden="true">↗</span></a>`;

  if (lander !== 'pass') {
    if (result.source === 'hosted')
      return {
        title: 'Check whether this listing is published',
        detail: `We couldn’t confirm a sale page at this link. ${buyerLink('Open buyer page')} and see what it displays. If the page is missing and you’re selling this name, publish it from your dashboard.`,
        action: sellerLink + publishSteps,
        tone: 'review',
      };
    const hostedAddress = listingAddress({
      domain: result.domain,
      source: 'hosted',
    });
    return {
      title:
        lander === 'missing'
          ? 'We didn’t find a sale page at this address'
          : 'We couldn’t verify what opens at this address',
      detail: `If you’re selling this domain, ${buyerLink('open the address')} to see where buyers land. A sale page can work at a separate link even when this address doesn’t open it.`,
      action: `<div class="seller-paths">
        <section><h4>Already listed?</h4><p>Check your Domains.Domains listing directly. If you use another marketplace, open your published link and look for its offer or contact button.</p>
        ${scanButton('Check hosted listing', hostedAddress)}</section>
        <section><h4>Need a sale page?</h4><p>You can start by accepting inquiries. Set an asking price only if you want buyers to see one.</p>
        ${sellerLink}${publishSteps}</section>
      </div>`,
      tone: 'review',
    };
  }

  if (contact !== 'pass')
    return {
      title:
        contact === 'missing'
          ? 'Check how buyers can contact you'
          : 'Confirm that your contact button works',
      detail: `We found a sale page. ${buyerLink('Open buyer page')} and look for a button such as “Make an offer” or “Contact seller.” If you don’t see one, add it using the steps below.`,
      action: `<div class="seller-paths">
        <section><h4>On Domains.Domains</h4><p>Open your listing and set <strong>What can a buyer do?</strong> to <strong>Send an inquiry</strong> or <strong>Make an offer</strong>. Save, review, and publish the change.</p>${sellerLink}</section>
        <section><h4>On another website</h4><p>Turn on the marketplace’s inquiry or offer option. If you manage the page yourself, add a contact button that opens your inquiry form.</p></section>
      </div>`,
      tone: 'review',
    };

  return {
    title: 'Your sale page gives buyers a next step',
    detail:
      'We found your sale page and an inquiry, offer, or purchase option. Open the page and confirm the button goes where you expect.',
    action: `<div class="seller-actions">${buyerLink('Open buyer page')}</div>${
      price === 'pass'
        ? '<p class="price-note">We also found a public price that buyer tools can read.</p>'
        : `<details class="seller-help"><summary>How to show an asking price</summary>
        <p>Leave the price open if you prefer to receive inquiries. To show a price on Domains.Domains, set <strong>Public price source</strong> to <strong>Owner asking price</strong> or <strong>Public/channel price override</strong>. Save, review, and publish the change.</p>
        ${sellerLink}
      </details>`
    }`,
    tone: 'confirmed',
  };
}

function report(result: Result, index: number) {
  const status = (id: Result['checks'][number]['id']) =>
    result.checks.find((check) => check.id === id)?.status ?? 'unverified';
  const plan = sellerPlan(
    result,
    status('lander'),
    status('completion'),
    status('structuredPrice'),
  );
  const address = escape(listingAddress(result));

  return `<article class="scan-result" id="listing-${index + 1}" aria-labelledby="domain-${index + 1}">
    <h2 id="domain-${index + 1}">${escape(result.domain)}</h2>
    <p class="scanned-address">Checked <span>${address}</span></p>
    <div class="next-step" data-tone="${plan.tone}">
      <h3>${plan.title}</h3>
      <p>${plan.detail}</p>
    </div>
    ${plan.action}
  </article>`;
}

const exampleListing = `<aside class="scan-sample" aria-labelledby="sample-title">
  <h2 id="sample-title">Try a real listing</h2>
  <p>See what the scanner finds on the public Domains.Domains page for <strong>working.io</strong>.</p>
  ${scanButton('Check working.io’s listing', home + '/working.io')}
</aside>`;

export function scannerPage(
  domains: string,
  results: Result[],
  error: string,
  maxDomains: number,
  maxBrowserInput: number,
  invalidInput: boolean,
) {
  const hasReports = results.length > 0;
  const form = `<form class="scan-form" method="post" action="/" id="listing-check" data-scan-form>
    <label for="domains">Domain names or listing links</label>
    <p id="scan-hint">Enter a domain name or paste a Domains.Domains listing link. Add up to ${maxDomains}, one per line or separated by commas.</p>
    <textarea id="domains" name="domains" rows="3" required maxlength="${maxBrowserInput}" spellcheck="false" autocapitalize="off" autocomplete="off"
      placeholder="yourdomain.com" aria-describedby="scan-hint${error ? ' scan-error' : ''}"${invalidInput ? ' aria-invalid="true"' : ''}>${escape(domains)}</textarea>
    ${error ? `<p class="error" id="scan-error" role="alert" tabindex="-1" autofocus>${escape(error)}</p>` : ''}
    <div class="form-actions">
      <button type="submit"><span data-scan-label>${hasReports ? 'Check again' : 'Check my listing'}</span> <span aria-hidden="true">→</span></button>
      <span id="scan-progress" class="scan-progress" role="status"></span>
    </div>
  </form>`;

  const reports = `<div class="results-header">
    <h1 tabindex="-1" autofocus>What buyers can do</h1>
    <a href="#listing-check">Check another address ↓</a>
  </div>
  ${
    results.length > 1
      ? `<nav class="report-index" aria-label="Jump to a domain">${results
          .map(
            (result, index) =>
              `<a href="#listing-${index + 1}">${escape(result.domain)}${result.source === 'hosted' ? ' · hosted' : ''}</a>`,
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
  <title>${hasReports ? 'What buyers can do' : 'Domain listing checker'} · Domains.Domains</title>
  <meta name="description" content="Check whether your public domain listing gives buyers a way to contact you, and see how to fix it.">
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
        <h1>Can buyers reach you?</h1>
        <p>Selling a domain? Check the page buyers see and find out what to fix so they can get in touch.</p>
        ${form}
      </section>
      ${exampleListing}
    </div>`
    }
  </main>
  <footer class="public-footer">
    <nav aria-label="More from Domains.Domains"><a href="/">Check sale status</a><a href="${manageListings}">Manage my listings</a><a href="${home}/connect-agent">Buyer catalog</a><a href="${home}/source">Source · AGPL</a></nav>
    <p class="attribution">domains.domains is a hosted, multi-tenant version of <a href="https://github.com/aoxborrow/dombot">aoxborrow/dombot</a>.</p>
  </footer>
</body>
</html>`;
}
