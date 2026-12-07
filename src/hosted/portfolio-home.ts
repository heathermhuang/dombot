import { createHash } from 'node:crypto';
import {
  portfolioHomeScript,
  portfolioHomeStyles,
} from '../../hosted/generated-auth';
import { brandFontPath } from '../shared/brand-font';
import { softwareCredit } from './attribution';
import { globe } from './portfolio-globe';
import { registrarLogos } from './registrar-logos';

export const portfolioHomeScriptPath =
  '/product/portfolio-ledger-' +
  createHash('sha256').update(portfolioHomeScript).digest('hex').slice(0, 12) +
  '.js';
export const portfolioHeadline =
  'Manage your domains across registrars with AI.';
export const portfolioLead =
  'Ask your AI about renewals across accounts. Give buyers’ AI a seller page and a for-sale DNS record for the names you publish.';
const scanner = 'https://scan.domains.domains/';
const externalDemo = 'https://demo.dombot.ai/';
const portfolio = [
  { domain: 'data.app', registrar: 'Dynadot', days: 12, autoRenew: false },
  { domain: 'mail.app', registrar: 'Cloudflare', days: 28, autoRenew: false },
  { domain: 'sdk.io', registrar: 'Spaceship', days: 21, autoRenew: true },
];
const scenes = [
  {
    id: 'renewals',
    name: 'Renewals',
    action: 'Check renewals',
    title: 'Upcoming renewals',
    question: 'Which domains expire soon with auto-renew off?',
    answer:
      'Review data.app first. It expires in 12 days. Mail.app follows in 28.',
    rows: portfolio.map((row) => ({
      name: row.domain,
      detail: row.registrar,
      value: row.days + ' days · ' + (row.autoRenew ? 'On' : 'Off'),
      focus: !row.autoRenew,
    })),
  },
  {
    id: 'marketplaces',
    name: 'Marketplaces',
    action: 'Compare listings',
    title: 'sdk.io · Marketplace listings',
    question: 'Which sdk.io listing should I share?',
    answer: 'Share the Afternic listing. The Atom listing is still pending.',
    rows: [
      { name: 'Afternic', detail: 'Buy Now', value: 'Active', focus: true },
      {
        name: 'Atom',
        detail: 'Listing review',
        value: 'Pending',
        focus: false,
      },
    ],
  },
  {
    id: 'draft',
    name: 'Seller preview',
    action: 'Preview draft',
    title: 'sdk.io · Private draft',
    question: 'How will my sdk.io page look to buyers?',
    answer:
      'The page sends buyers to your Afternic listing. You decide when to publish.',
    rows: [
      {
        name: 'Buyer destination',
        detail: 'Existing marketplace listing',
        value: 'Afternic',
        focus: true,
      },
      {
        name: 'Publication',
        detail: 'Owner review',
        value: 'Draft',
        focus: false,
      },
    ],
  },
];
const tour = `<dialog id="product-tour" aria-labelledby="tour-title">
  <div class="tour-head"><div><small>Sample portfolio</small><h2 id="tour-title">Inside Domains.Domains</h2></div><button type="button" data-close aria-label="Close walkthrough" autofocus>×</button></div>
  <div class="tour-tabs" role="group" aria-label="Choose a product example">${scenes.map((s, i) => `<button type="button" data-tour-scene="${s.id}" aria-pressed="${i === 0}" aria-controls="tour-${s.id}">${s.name}</button>`).join('')}</div>
  ${scenes.map((s, i) => `<section class="tour-stage" id="tour-${s.id}" data-tour-panel="${s.id}" aria-label="${s.name}"${i ? ' hidden' : ''}><div class="tour-window"><div class="tour-chrome">Private portfolio</div><h3 class="tour-title">${s.title}</h3><dl class="tour-lines">${s.rows.map((r) => `<div${r.focus ? ' class="focus-row"' : ''}><dt><strong>${r.name}</strong><small>${r.detail}</small></dt><dd>${r.value}</dd></div>`).join('')}</dl></div><div class="tour-answer"><p><strong>${s.question}</strong></p><span class="scene-action">${s.action} →<svg aria-hidden="true" viewBox="0 0 16 20"><path d="M2 1l12 9-6 1-2 6z" fill="#192a22" stroke="#fff"/></svg></span><p class="response">${s.answer}</p></div></section>`).join('')}
  <div class="tour-foot"><span>Illustrative portfolio records</span><button type="button" data-replay>↻ Replay scene</button></div>
</dialog>`;
const buyerTable = `<table><caption>After you publish</caption><thead><tr><th>Public signal</th><th>What a buyer’s AI can read</th></tr></thead><tbody><tr><th>Listing terms</th><td>Price on request</td></tr><tr><th>Contact</th><td>Seller’s inquiry link</td></tr><tr><th><code>_for-sale</code> TXT</th><td>Points to your listing</td></tr></tbody></table>`;
function footerGroup(title: string, links: [string, string][]) {
  return `<div><h2 class="footer-col-head">${title}</h2><ul class="footer-links">${links.map(([href, label]) => `<li><a href="${href}">${label}</a></li>`).join('')}</ul></div>`;
}
export function home(
  hasPortfolio = false,
  registrationOpen = false,
  agentCatalog = false,
) {
  const signup = registrationOpen ? 'Create your portfolio' : 'Request access';
  const resources: [string, string][] = [
    [scanner, 'AI scanner'],
    [scanner + 'listing-check', 'Check a listing'],
    ['/account/mcp', 'Private AI setup'],
  ];
  if (agentCatalog)
    resources.push(
      ['/help', 'Buyer help'],
      ['/connect-agent', 'Public AI search'],
    );
  if (hasPortfolio) resources.push(['/domains', 'Founder’s public portfolio']);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${portfolioHeadline} · Domains.Domains</title><meta name="description" content="${portfolioLead}"><meta property="og:title" content="${portfolioHeadline}"><meta property="og:description" content="${portfolioLead}"><meta property="og:url" content="https://domains.domains/"><link rel="canonical" href="https://domains.domains/">
    <style>@font-face{font-family:Archivo;src:url("${brandFontPath}") format("woff2");font-weight:400 800;font-style:normal;font-display:swap}${portfolioHomeStyles}</style>
    <script src="${portfolioHomeScriptPath}" defer></script></head>
    <body id="top"><a class="skip" href="#main-content">Skip to content</a><header class="nav-wrap"><nav class="nav-bar col-wide" aria-label="Primary"><a class="brand" href="/" aria-label="domains.domains">domains<span>.</span>domains</a><div class="mainlinks"><a href="#features">Product</a><a href="#supported-registrars">Registrars</a>${agentCatalog ? '<a href="/help">Buyer help</a>' : ''}</div><a class="signin" href="/login">Sign in ↗</a></nav></header>
    <main id="main-content"><section class="front col-wide" id="product"><div class="front-copy"><h1>Manage your domains across registrars <em>with AI.</em></h1><p>${portfolioLead}</p>
    <div class="actions"><a class="action primary" href="/signup">${signup} <span aria-hidden="true">→</span></a><a class="action" href="${scanner}">Check AI readiness <span aria-hidden="true">↗</span></a></div>
    ${registrationOpen ? '' : '<small class="gate-note">By invitation, as accounts become available.</small>'}</div>
    <figure class="atlas" aria-label="An owner selects the domains to publish from a private portfolio.">${globe}<div class="atlas-top"><span>Private portfolio</span><span class="pin"></span></div><div class="atlas-bottom"><span class="pin"></span><span>Public seller page</span></div><figcaption><span>Domain discovery</span><span>DNS / TXT</span></figcaption></figure></section>
    <section class="record-band" id="features" aria-label="Portfolio and seller page examples"><div class="col-wide sheet" id="record"><div class="sheet-lead" id="mcp">
    <div data-view-content="owner"><span class="sample">Sample portfolio</span><h2 id="renewals">Inside your portfolio.</h2><p>See which registrar holds each name and which renewal needs a closer look.</p></div>
    <div data-view-content="buyer" hidden><span class="sample">Sample seller page</span><h2 id="inquiries">On your seller page.</h2><p>Choose your public terms. A buyer’s AI can read them and follow your preferred contact route.</p></div>
    <button type="button" class="tour-link" data-open-tour hidden><span aria-hidden="true">▷</span> Play walkthrough</button><noscript><a class="tour-link" href="${externalDemo}">Open product demo ↗</a></noscript></div>
    <div class="instrument"><div class="view-controls" role="group" aria-label="Choose a view" hidden><button type="button" data-view="owner" aria-pressed="true" aria-controls="owner-panel">Owner view</button><button type="button" data-view="buyer" aria-pressed="false" aria-controls="buyer-panel">Buyer view</button></div>
    <div id="owner-panel" data-view-content="owner"><table><caption>Upcoming renewals</caption><thead><tr><th>Domain</th><th>Registrar</th><th>Expires in</th><th>Auto-renew</th></tr></thead><tbody>${portfolio.map((r) => `<tr><th scope="row">${r.domain}</th><td>${r.registrar}</td><td>${r.days} days</td><td>${r.autoRenew ? 'On' : '<i aria-hidden="true"></i>Off'}</td></tr>`).join('')}</tbody></table></div>
    <div id="buyer-panel" data-view-content="buyer" hidden>${buyerTable}</div><noscript>${buyerTable}</noscript></div></div></section>
    <section id="supported-registrars" class="col-wide sources"><div><h2>Supported registrars</h2><p>Connect an account or import a CSV.</p></div><ul>${registrarLogos.map((r) => `<li><img width="18" height="18" alt="" src="${r.path}">${r.label}</li>`).join('')}</ul></section></main>
    <footer class="band-charcoal footer-band" id="readiness"><div class="col-wide footer-top">${softwareCredit}${footerGroup('Resources', resources)}${footerGroup(
      'Account &amp; code',
      [
        ['/signup', signup],
        ['/login', 'Sign in'],
        ['/source', 'Source code'],
        ['/changelog', 'Changelog'],
        [externalDemo, 'Product demo ↗'],
      ],
    )}${footerGroup('Legal &amp; support', [
      ['/terms', 'Terms of service'],
      ['/privacy', 'Privacy policy'],
      ['/security', 'Security'],
      ['mailto:domains@domains.domains', 'Support'],
    ])}</div></footer>${tour}</body></html>`;
}
