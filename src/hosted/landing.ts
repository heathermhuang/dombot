import { landingAStyles } from './landing-a-styles';
import { landingScriptPath } from './landing-interactions';
import { registrarLogos } from './registrar-logos';

const scanner = 'https://scan.domains.domains/';
const demo = 'https://demo.dombot.ai/';
const arrow = '<span aria-hidden="true">→</span>';
const external = '<span aria-hidden="true">↗</span>';
const check = '<span aria-hidden="true">✓</span>';
const portfolio = [
  { name: 'data.app', registrar: 'Dynadot', days: 12, autoRenew: false },
  { name: 'mail.app', registrar: 'Cloudflare', days: 28, autoRenew: false },
  { name: 'sdk.io', registrar: 'Spaceship', days: 46, autoRenew: true },
  { name: 'capital.markets', registrar: 'GoDaddy', days: 123, autoRenew: true },
];

export const landingStyles = landingAStyles;

export const landingHeader = (
  summit: boolean,
  registrationOpen: boolean,
) => `<header class="container site-nav">
  <a class="brand" href="/" aria-label="domains.domains">domains<span>.</span>domains</a>
  <nav class="nav-center" aria-label="Product">
    <a href="${summit ? '/' : ''}#readiness">Agent readiness</a>
    <a href="${summit ? '/' : ''}#features">Workflow</a>
    <a href="/security">Security</a>
  </nav>
  <div class="nav-actions"><a href="/login">Sign in</a>${summit ? '' : `<a href="/signup" class="btn">${registrationOpen ? 'Get started' : 'Request access'} ${external}</a>`}</div>
</header>`;

export const portfolioClip =
  '<img class="portfolio-clip" src="/summit/portfolio-clip.svg" alt="An orange MCP clip brings domains, renewals and listings together." width="1448" height="1086">';

export function portfolioDemo(): string {
  return `<section class="demo-section" id="mcp" aria-labelledby="demo-title"><div class="container demo-heading"><h2 id="demo-title">Bring your own AI.</h2><p>One question across your connected registrars.</p></div>
  <figure class="container showcase" aria-labelledby="mcp-heading">
    <div class="folio">
      <div class="ledger">
        <div class="browser-chrome" aria-hidden="true"><i></i><i></i><i></i><span>domains.domains</span></div>
        <div class="ledger-content">
          <div class="ledger-title"><div><small>Sample portfolio</small><h2>Domain inventory</h2></div><span>Inventory</span></div>
          <table class="portfolio-table" aria-label="Sample portfolio">
            <thead><tr><th scope="col">Domain</th><th scope="col" class="registrar">Registrar</th><th scope="col">Expires in</th><th scope="col">Auto-renew</th></tr></thead>
            <tbody>${portfolio
              .map(
                ({
                  name,
                  registrar,
                  days,
                  autoRenew,
                }) => `<tr${!autoRenew && days <= 30 ? ' class="matched" data-renewal-match' : ''}>
                <th scope="row">${name}</th><td class="registrar">${registrar}</td><td>${days} days</td><td><span class="renew renew-${autoRenew ? 'on' : 'off'}">${autoRenew ? 'On' : 'Off'}</span></td>
              </tr>`,
              )
              .join('')}</tbody>
          </table>
        </div>
      </div>
      <div class="querycard">
        <div class="query-header"><span aria-hidden="true" class="query-glyph">↳</span><h2 id="mcp-heading">Portfolio assistant</h2><small>MCP</small></div>
        <div class="query-text"><p data-renewal-question>Which domains expire in 30 days with auto-renew off?</p><span aria-hidden="true">↑</span></div>
        <div class="query-result" role="status" aria-atomic="true"><span class="result-icon" aria-hidden="true">✓</span><div><strong data-renewal-status>2 domains need review</strong><span data-renewal-domains>data.app in 12 days and mail.app in 28 days.</span></div></div>
      </div>
    </div>
    <figcaption class="showcase-caption"><span>Sample data · No registrar calls</span><button type="button" data-renewal-play hidden>Play renewal check</button></figcaption>
  </figure></section>`;
}

const readiness = `<section class="container readiness" id="readiness" aria-labelledby="ready-title">
  <div class="ready-copy">
    <h2 id="ready-title">Can a buyer’s AI <em>read your listing?</em></h2>
    <p>Can an AI agent discover your listing, read your asking price, and find where to make an offer?</p>
    <a class="btn" href="${scanner}">Check a domain ${external}</a>
    <small>Free for up to 5 public domains. No registrar connection needed.</small>
  </div>
  <div class="sample-report" aria-label="Illustrative Agent Readiness report">
    <div class="report-header"><span>Sample report</span><span>data.app</span></div>
    <div class="report-body">
      <div class="report-score"><strong>85<span>/100</span></strong><span class="score-meter" aria-hidden="true"></span></div>
      <ul><li>${check} Listing discoverable</li><li>${check} Asking price readable</li></ul>
      <div class="report-fix"><strong>Offer route missing</strong><p>Add an offer or inquiry link to the listing.</p></div>
    </div>
  </div>
</section>`;

const workflow = `<section class="container workflow" id="features" aria-labelledby="workflow-title">
  <p class="section-caption">The workflow</p><h2 id="workflow-title">From inventory to inquiry.</h2>
  <div class="workflow-steps">
    <article>
      <div class="miniart importart" aria-hidden="true"><div class="sources"><span>Dynadot</span><span>Cloudflare</span><span>Spaceship</span></div><i class="merge"></i><span class="destination">Portfolio</span></div>
      <h3>Bring your domains in.</h3><p>Connect registrar accounts or import a CSV to build one inventory.</p>
    </article>
    <article id="renewals">
      <div class="miniart datesart" aria-hidden="true"><i class="timeline"></i><span class="date date-first"><b>12</b> days</span><span class="date date-next"><b>28</b> days</span><small>Renewal window</small></div>
      <h3>Plan the next renewal.</h3><p>Review expiry dates, renewal costs and auto-renew settings across registrars.</p>
    </article>
    <article id="inquiries">
      <div class="miniart listingart" aria-hidden="true"><div class="sample-listing"><small>Domain listing</small><b>sdk.io</b><span>Get in touch ${external}</span></div></div>
      <h3>Publish on your terms.</h3><p>Choose which domains to list publicly and receive buyer inquiries.</p>
    </article>
  </div>
  <details class="registrar-details"><summary>See supported registrars</summary><p>${registrarLogos.map(({ label }) => label).join(', ')}.</p></details>
  <p class="workflow-note">MCP access is scoped and revocable. Paid registrations, renewals and transfers stay off during early access.</p>
</section>`;

/** Public, server-rendered landing. The demo and report are illustrative. */
export function landingContent(
  hasPortfolio: boolean,
  registrationOpen = false,
  agentCatalog = false,
): string {
  const signupLabel = registrationOpen ? 'Get started' : 'Request access';
  return `<section class="container landing-intro" id="product">
    <div class="hero-copy"><h1>Is your domain<br><em>agent ready?</em></h1>
      <p>Connect your AI to all your domains across registrars with one MCP.</p>
      <div class="landing-actions"><a class="btn" href="/signup">${signupLabel} ${arrow}</a><a href="#mcp">See it in action ↓</a></div>
      <small>${registrationOpen ? 'Free early access. No invitation needed.' : 'By invitation, as accounts become available.'}</small>
    </div>${portfolioClip}
  </section>
  ${portfolioDemo()}
  ${readiness}
  ${workflow}
  <section class="container landing-end">
    <div class="security-summary"><div><h2>Your portfolio has its own database.</h2><p>Registrar credentials are encrypted at rest.</p></div><a href="/security">Explore security ${arrow}</a></div>
    <div class="landing-close"><h2>Bring your domains together.</h2><a href="${demo}">Open live demo ${external}</a><a href="/signup" class="btn">${registrationOpen ? 'Create free account' : 'Request free access'} ${arrow}</a></div>
    ${agentCatalog || hasPortfolio ? `<div class="landing-links">${agentCatalog ? '<a href="/connect-agent">Connect your agent to the public catalog →</a><a href="/help">Buyer help</a>' : ''}${hasPortfolio ? '<a href="/domains">Founder’s public portfolio ↗</a>' : ''}</div>` : ''}
  </section>
  <script src="${landingScriptPath}" defer></script>`;
}
