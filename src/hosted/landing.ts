import { landingAStyles } from './landing-a-styles';
import { landingScriptPath } from './landing-interactions';
import { registrarLogos } from './registrar-logos';

const scanner = 'https://scan.domains.domains/';
const demo = 'https://demo.dombot.ai/';
const arrow = '<span aria-hidden="true">→</span>';
const external = '<span aria-hidden="true">↗</span>';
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
    <a href="${summit ? '/' : ''}#readiness">Connect your AI</a>
    <a href="${summit ? '/' : ''}#features">Workflow</a>
    <a href="/security">Security</a>
  </nav>
  <div class="nav-actions"><a href="/login">Sign in</a>${summit ? '' : `<a href="/signup" class="btn">${registrationOpen ? 'Get started' : 'Request access'} ${external}</a>`}</div>
</header>`;

export const portfolioClip =
  '<img class="portfolio-clip" src="/summit/portfolio-clip.svg" alt="An orange MCP clip brings domains, renewals and listings together." width="1448" height="1086">';

const renewalScene = {
  id: 'renewals',
  label: 'Renewals',
  title: 'Domain inventory',
  context: 'Sample portfolio',
  question: 'Which domains expire in 30 days with auto-renew off?',
  result: '2 domains need review',
  detail: 'data.app in 12 days and mail.app in 28 days.',
  tool: 'portfolio_query',
  play: 'Play renewal check',
  evidence: `<table class="portfolio-table" aria-label="Sample portfolio">
    <thead><tr><th scope="col">Domain</th><th scope="col" class="registrar">Registrar</th><th scope="col">Expires in</th><th scope="col">Auto-renew</th></tr></thead>
    <tbody>${portfolio
      .map(
        ({
          name,
          registrar,
          days,
          autoRenew,
        }) => `<tr${!autoRenew && days <= 30 ? ' class="matched" data-demo-match' : ''}>
          <th scope="row">${name}</th><td class="registrar">${registrar}</td><td>${days} days</td><td><span class="renew renew-${autoRenew ? 'on' : 'off'}">${autoRenew ? 'On' : 'Off'}</span></td>
        </tr>`,
      )
      .join('')}</tbody>
  </table>`,
};

const marketplaceScene = {
  id: 'marketplaces',
  label: 'Marketplace listings',
  title: 'Connected marketplaces',
  context: 'Last synced',
  question: 'Where is sdk.io listed, and are both listings active?',
  result: '1 active · 1 pending',
  detail: 'Afternic is active. Atom is still pending.',
  tool: 'domain_listing_get',
  play: 'Play listing check',
  evidence: `<table class="portfolio-table" aria-label="Sample marketplace listings">
    <thead><tr><th scope="col">Domain</th><th scope="col">Marketplace</th><th scope="col">Status</th></tr></thead>
    <tbody>
      <tr class="matched" data-demo-match><th scope="row">sdk.io</th><td>Afternic</td><td><span class="renew renew-on">Active</span></td></tr>
      <tr class="matched" data-demo-match><th scope="row">sdk.io</th><td>Atom</td><td><span class="renew renew-off">Pending</span></td></tr>
      <tr><th scope="row">data.app</th><td>Afternic</td><td><span class="renew renew-on">Active</span></td></tr>
    </tbody>
  </table>`,
};

const draftScene = {
  id: 'draft',
  label: 'Public page draft',
  title: 'Proposed listing page',
  context: 'Private preview',
  question: 'Suggest a public page for sdk.io using my Afternic listing.',
  result: 'Proposal ready to review',
  detail:
    'Review the marketplace terms and verify domain control before publishing.',
  tool: 'market_public_page_propose',
  play: 'Play draft proposal',
  evidence: `<div class="demo-listing matched" data-demo-match>
    <div class="demo-listing-title"><strong>sdk.io</strong><span>Unsaved proposal</span></div>
    <dl>
      <div><dt>Terms and destination</dt><dd>Afternic listing</dd></div>
      <div><dt>Domain control</dt><dd>Review required</dd></div>
    </dl>
  </div>`,
};

const buyerScene = {
  id: 'catalog',
  label: 'Buyer catalog',
  title: 'Public listing',
  context: 'Public catalog',
  question: 'Find 015.io in the public catalog and check its asking price.',
  result: 'Price on request',
  detail: 'Open the public listing to inquire.',
  tool: 'domain_search + domain_price',
  play: 'Play public price check',
  evidence: `<div class="demo-listing matched" data-demo-match>
    <div class="demo-listing-title"><strong>015.io</strong><span>Open to inquiries</span></div>
    <dl>
      <div><dt>Asking price</dt><dd>On request</dd></div>
      <div><dt>Public page</dt><dd><a href="/015.io">domains.domains/015.io ${external}</a></dd></div>
    </dl>
  </div>`,
};

function demoScene(scene: typeof renewalScene, index: number) {
  const {
    id,
    label,
    title,
    context,
    question,
    result,
    detail,
    tool,
    play,
    evidence,
  } = scene;
  return `<figure class="showcase" id="demo-${id}" data-demo-scene aria-label="${label} example"${index ? ' hidden' : ''}>
    <div class="folio">
      <div class="querycard">
        <div class="query-header"><span aria-hidden="true" class="query-glyph">↳</span><span class="query-title">${id === 'catalog' ? 'Buyer assistant' : 'Portfolio assistant'}</span><small>MCP</small></div>
        <div class="query-text"><p data-demo-question="${question}"><span data-demo-typed>${question}</span></p><span aria-hidden="true">↑</span></div>
        <div class="query-result">
          <span class="result-icon" aria-hidden="true">✓</span>
          <div class="query-answer" role="status" aria-atomic="true">
            <div data-demo-answer><strong>${result}</strong><span>${detail}</span></div>
            <div data-demo-progress aria-hidden="true"></div>
          </div>
        </div>
      </div>
      <div class="ledger">
        <div class="browser-chrome" aria-hidden="true"><i></i><i></i><i></i><span>domains.domains</span></div>
        <div class="ledger-content">
          <div class="ledger-title"><small>${context}</small><div>${title}</div></div>
          ${evidence}
        </div>
      </div>
    </div>
    <figcaption class="showcase-caption">
      <div><span>Sample data · No registrar calls</span><code>${tool}</code></div>
      <div>${id === 'catalog' ? '<a href="/connect-agent">Connect public catalog →</a>' : ''}<button type="button" data-demo-play="${play}" hidden>${play}</button></div>
    </figcaption>
  </figure>`;
}

export function portfolioDemo(expanded = false, agentCatalog = false): string {
  const scenes = expanded
    ? [renewalScene, marketplaceScene, draftScene]
    : [renewalScene];
  if (expanded && agentCatalog) scenes.push(buyerScene);
  return `<section class="demo-section" id="mcp" aria-labelledby="demo-title" data-demo-stage>
    <div class="container demo-heading"><h2 id="demo-title">Bring your own AI.</h2><p>${expanded ? 'Ask about renewals, listings, and public pages.' : 'One question across your connected registrars.'}</p></div>
    <div class="container">
      ${expanded ? `<div class="demo-scenarios" role="group" aria-label="Choose an MCP example" data-demo-choices hidden>${scenes.map(({ id, label }, index) => `<button type="button" aria-controls="demo-${id}" aria-pressed="${index === 0}">${label}</button>`).join('')}</div>` : ''}
      ${scenes.map(demoScene).join('')}
    </div>
  </section>`;
}

const readiness = `<section class="container readiness" id="readiness" aria-labelledby="ready-title">
  <div class="ready-copy">
    <h2 id="ready-title">Connect your AI to <em>your portfolio.</em></h2>
    <p>Bring in your domains, then let a compatible assistant read their renewal dates across registrars. You choose which assistant gets access and can revoke it in Settings.</p>
    <a class="btn" href="/account/mcp">Open MCP settings →</a>
  </div>
  <ol class="setup-steps">
    <li><b>Bring in your domains</b><span>Connect a supported registrar or import a CSV into your portfolio.</span></li>
    <li><b>Enable MCP in Settings</b><span>Add this remote MCP address in your assistant.</span><code>https://domains.domains/mcp</code></li>
    <li><b>Sign in and approve access</b><span>Ask your assistant which of your domains expire in the next 30 days.</span></li>
  </ol>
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
      <h3>Publish on your terms.</h3><p>Choose which names to publish and where buyers can inquire.</p><a class="listing-check-link" href="${scanner}">Check a public listing ${external}</a>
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
  ${portfolioDemo(true, agentCatalog)}
  ${readiness}
  ${workflow}
  <section class="container landing-end">
    <div class="security-summary"><div><h2>Your portfolio has its own database.</h2><p>Registrar credentials are encrypted at rest.</p></div><a href="/security">Explore security ${arrow}</a></div>
    <div class="landing-close"><h2>Bring your domains together.</h2><a href="${demo}">Open live demo ${external}</a><a href="/signup" class="btn">${registrationOpen ? 'Create free account' : 'Request free access'} ${arrow}</a></div>
    ${agentCatalog || hasPortfolio ? `<div class="landing-links">${agentCatalog ? '<a href="/connect-agent">Connect your agent to the public catalog →</a><a href="/help">Buyer help</a>' : ''}${hasPortfolio ? '<a href="/domains">Founder’s public portfolio ↗</a>' : ''}</div>` : ''}
  </section>
  <script src="${landingScriptPath}" defer></script>`;
}
