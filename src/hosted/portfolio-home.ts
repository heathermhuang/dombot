import { createHash } from 'node:crypto';
import {
  portfolioHomeScript,
  portfolioHomeStyles,
} from '../../hosted/generated-auth';
import { brandFontPath } from '../shared/brand-font';
import { softwareCredit } from './attribution';
import {
  portfolioShowcase,
  sellerShowcase,
  discoveryShowcase,
} from './portfolio-showcases';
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
    <main id="main-content"><section class="front col-wide" id="product"><div class="front-copy" id="renewals"><h1>Manage your domains across registrars <em>with AI.</em></h1><p>${portfolioLead}</p>
    <div class="actions"><a class="action primary" href="/signup">${signup} <span aria-hidden="true">→</span></a><a class="action" href="${scanner}">Check AI readiness <span aria-hidden="true">↗</span></a></div>
    ${registrationOpen ? '' : '<small class="gate-note">By invitation, as accounts become available.</small>'}</div>
    ${portfolioShowcase}</section>
    ${sellerShowcase}
    ${discoveryShowcase(agentCatalog)}
    <section id="supported-registrars" class="col-wide sources"><div><h2>Supported registrars</h2><p>Connect an account or import a CSV.</p></div><ul>${registrarLogos.map((r) => `<li><img width="18" height="18" alt="" src="${r.path}">${r.label}</li>`).join('')}</ul></section></main>
    <footer class="band-charcoal footer-band" ><div class="col-wide footer-top">${softwareCredit}${footerGroup('Resources', resources)}${footerGroup(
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
    ])}</div></footer></body></html>`;
}
