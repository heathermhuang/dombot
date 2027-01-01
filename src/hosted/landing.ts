import {
  mobileSection,
  appleUrl,
  playUrl,
  iosStatus,
} from './mobile-downloads';
import { landingAStyles } from './landing-a-styles';
import { landingScriptPath } from './landing-interactions';
import { landingCountScriptPath, managedCountLabel } from './landing-counts';
import { registrarLogos } from './registrar-logos';

export const listingCheck = 'https://scan.domains.domains/listing-check';
export const bangkokReport = listingCheck + '?domain=bangkok.vc';
const demo = 'https://demo.dombot.ai/';
const arrow = '<span aria-hidden="true">→</span>';
const external = '<span aria-hidden="true">↗</span>';
const portfolio = [
  { name: 'data.app', registrar: 'Dynadot', days: 12, autoRenew: false },
  { name: 'mail.app', registrar: 'Cloudflare', days: 28, autoRenew: false },
  { name: 'sdk.io', registrar: 'Spaceship', days: 21, autoRenew: true },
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
    <a href="${summit ? '/' : ''}#mobile">Mobile app</a>
    <a href="/security">Security</a>
  </nav>
  <div class="nav-actions"><a href="/login">Sign in</a>${summit ? '' : `<a href="/signup" class="btn">${registrationOpen ? 'Get started' : 'Request access'} ${external}</a>`}</div>
</header>`;

export const portfolioClip =
  '<img class="portfolio-clip" src="/summit/portfolio-clip.svg" alt="An orange MCP clip brings domains, renewals and listings together." width="1448" height="1086">';

const renewalScene = {
  id: 'renewals',
  label: 'Upcoming renewals',
  title: 'Domain inventory',
  question: 'Which domains renew in the next 30 days with auto-renew off?',
  result: 'Renew data.app first',
  detail:
    'It expires in 12 days, then mail.app in 28. Auto-renew is off for both.',
  play: 'Play renewal check',
  evidence: `<table class="portfolio-table" aria-label="Domain inventory">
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
  label: 'Before you share a listing',
  title: 'sdk.io across marketplaces',
  question: 'A buyer asked about sdk.io. Which link should I send them?',
  result: 'Send the Afternic listing',
  detail: 'It’s active and has Buy Now. Atom is still pending.',
  play: 'Play listing check',
  evidence: `<table class="portfolio-table" aria-label="Connected marketplace listings">
    <thead><tr><th scope="col">Marketplace</th><th scope="col">Status</th><th scope="col">Terms</th></tr></thead>
    <tbody>
      <tr class="matched" data-demo-match><th scope="row">Afternic</th><td><span class="renew renew-on">Active</span></td><td>Buy Now</td></tr>
      <tr><th scope="row">Atom</th><td><span class="renew renew-off">Pending</span></td><td>—</td></tr>
    </tbody>
  </table>`,
};

const draftScene = {
  id: 'draft',
  label: 'Give a domain its own page',
  title: 'Proposed listing page',
  question: 'Can sdk.io have its own page and still send buyers to Afternic?',
  result: 'Here’s a draft for sdk.io',
  detail:
    'It points buyers to Afternic. Verify domain control before publishing.',
  play: 'Play draft proposal',
  evidence: `<div class="demo-listing matched" data-demo-match>
    <div class="demo-listing-title"><strong>sdk.io</strong><span>Unsaved proposal</span></div>
    <dl>
      <div><dt>Where buyers go</dt><dd>Afternic listing</dd></div>
      <div><dt>Domain control</dt><dd>Review required</dd></div>
    </dl>
  </div>`,
};

const buyerScene = {
  id: 'catalog',
  label: 'Find a domain to inquire about',
  title: 'Sample public listing',
  question: 'How do I ask about a domain with no published price?',
  result: 'Use the inquiry link on the seller’s page',
  detail:
    'Open the public listing to check the current terms and see how the seller wants to be contacted.',
  play: 'Find the seller’s contact route',
  evidence: `<div class="demo-listing matched" data-demo-match>
    <div class="demo-listing-title"><strong>Seller’s terms</strong><span>Open to inquiries</span></div>
    <dl>
      <div><dt>Asking price</dt><dd>On request</dd></div>
      <div><dt>Contact</dt><dd><a href="/help/continue-with-a-listing">How to contact a seller ${external}</a></dd></div>
    </dl>
  </div>`,
};

function demoScene(scene: typeof renewalScene, index: number) {
  const { id, label, title, question, result, detail, play, evidence } = scene;
  return `<figure class="showcase" id="demo-${id}" data-demo-scene data-demo-label="${label}" aria-label="${label} example"${index ? ' hidden inert' : ''}>
    <div class="folio">
      <div class="querycard">
        <div class="query-header"><span aria-hidden="true" class="query-glyph">↳</span><span class="query-title">${id === 'catalog' ? 'Buyer assistant' : 'Portfolio assistant'}</span><small>${id === 'catalog' ? 'Public catalog' : 'Sample portfolio'}</small></div>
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
          <div class="ledger-title">${title}</div>
          ${evidence}
        </div>
      </div>
    </div>
    <figcaption class="showcase-caption">
      ${id === 'catalog' ? '<a href="/connect-agent">Connect public catalog →</a>' : ''}<button type="button" data-demo-play="${play}" hidden>${play}</button>
    </figcaption>
  </figure>`;
}

function portfolioDemo(agentCatalog: boolean): string {
  const scenes = [renewalScene, marketplaceScene, draftScene];
  if (agentCatalog) scenes.push(buyerScene);
  const slides = scenes.map(demoScene).join('');
  return `<section class="demo-section" id="mcp" aria-labelledby="demo-title" data-demo-stage>
    <div class="container demo-heading"><h2 id="demo-title">Bring your own AI.</h2></div>
    <div class="container">
      <div role="group" aria-roledescription="carousel" aria-label="MCP examples">
        <div class="demo-controls" role="group" aria-label="Slide navigation" data-demo-controls hidden>
          <div class="demo-slide-heading" role="status" aria-atomic="true"><span data-demo-position>1 of ${scenes.length}</span><strong data-demo-title>${scenes[0].label}</strong></div>
          <button type="button" aria-label="Previous slide" aria-controls="demo-slides" data-demo-prev><span aria-hidden="true">←</span></button>
          <button type="button" aria-label="Next slide" aria-controls="demo-slides" data-demo-next>${arrow}</button>
        </div>
        <div class="demo-slides" id="demo-slides">${slides}</div>
      </div>
    </div>
  </section>`;
}

const readiness = `<section class="container readiness" id="readiness" aria-labelledby="ready-title">
  <div class="ready-copy">
    <h2 id="ready-title">Connect your AI to <em>your portfolio.</em></h2>
    <p>Bring in your domains, then let a compatible assistant read their renewal dates across registrars. You choose which assistant gets access and can revoke it in Settings.</p>
    <a class="btn" href="/account/mcp">Set up private AI access →</a>
  </div>
  <ol class="setup-steps">
    <li><b>Bring in your domains</b><span>Add one domain, import a list or connect a supported registrar.</span></li>
    <li><b>Enable MCP in Settings</b><span>Add this remote MCP address in your assistant.</span><code>https://domains.domains/mcp</code></li>
    <li><b>Sign in and approve access</b><span>Try asking which domains you should renew before your next trip.</span></li>
  </ol>
</section>`;

const workflow = `<section class="container workflow" id="features" aria-labelledby="workflow-title">
  <p class="section-caption">The workflow</p><h2 id="workflow-title">From inventory to inquiry.</h2>
  <div class="workflow-steps">
    <article>
      <div class="miniart importart" aria-hidden="true"><div class="sources"><span>Dynadot</span><span>Cloudflare</span><span>Spaceship</span></div><i class="merge"></i><span class="destination">Portfolio</span></div>
      <h3>Bring in your domains.</h3><p>Connect a supported registrar or import a CSV to build one inventory.</p>
    </article>
    <article id="renewals">
      <div class="miniart datesart" aria-hidden="true"><i class="timeline"></i><span class="date date-first"><b>12</b> days</span><span class="date date-next"><b>28</b> days</span><small>Renewal window</small></div>
      <h3>Review renewals.</h3><p>Review upcoming expiries, available renewal costs and auto-renew settings across registrars.</p>
    </article>
    <article id="inquiries">
      <div class="miniart listingart" aria-hidden="true"><div class="sample-listing"><small>Domain listing</small><b>sdk.io</b><span>Get in touch ${external}</span></div></div>
      <h3>Publish a seller page.</h3><p>Prepare a description, choose a price or invite inquiries, then review and publish.</p><a class="listing-check-link" href="${listingCheck}">Check a public listing ${external}</a>
    </article>
  </div>
  <p class="listing-proof"><strong>Can AI agents find your domains?</strong> <a href="https://scan.domains.domains/">Check your domain’s AI readiness</a> or <a href="${listingCheck}">inspect your public listing and for-sale DNS</a>.</p>
  <details class="registrar-details" id="supported-registrars"><summary>See supported registrars</summary><p>${registrarLogos.map(({ label }) => label).join(', ')}.</p></details>
  <p class="workflow-note">MCP access is scoped and revocable. Paid registrations, renewals and transfers stay off during early access.</p>
</section>`;

/** Public, server-rendered landing. The demo and report are illustrative. */
export function landingContent(
  hasPortfolio: boolean,
  registrationOpen = false,
  agentCatalog = false,
  managed: number | null = null,
  apple = false,
): string {
  const signupLabel = registrationOpen
    ? 'Create your portfolio'
    : 'Request access';
  return `<section class="container landing-intro" id="product">
    <div class="hero-copy"><h1>Ask your AI about <em>your domain portfolio.</em></h1>
      <p>Bring your domains together across registrars. Check upcoming renewals, compare marketplace listings, and choose which names to publish.</p>
      <div class="landing-actions"><a class="btn" href="/signup">${signupLabel} ${arrow}</a><a href="${demo}">Explore the demo portfolio ${external}</a></div>
      <small>${registrationOpen ? 'Free early access. No invitation needed.' : 'By invitation, as accounts become available.'} <a href="#supported-registrars">${registrarLogos.length} supported registrars</a>${managedCountLabel(managed)}</small>
      <div class="app-shortcut"><a href="#mobile">Mobile app ↓</a><a href="${playUrl}" rel="noreferrer">Google Play ${external}</a>${apple ? `<a href="${appleUrl}" rel="noreferrer">App Store ↗</a>` : iosStatus}</div>
    </div><div class="hero-example">${portfolioClip}
      <a href="#mcp" class="sample-answer"><small>Sample portfolio · See how it works ↘</small>
      <strong>Which domains need me this month?</strong>
      <span>Check data.app in 12 days and mail.app in 28. Auto-renew is off for both.</span></a>
    </div>
  </section>
  ${portfolioDemo(agentCatalog)}
  ${readiness}
  ${workflow}
  ${mobileSection(apple)}
  <section class="container landing-end">
    <div class="security-summary"><div><h2>Your portfolio has its own database.</h2><p>Registrar credentials are encrypted at rest.</p></div><a href="/security">Explore security ${arrow}</a></div>
    <div class="landing-close"><h2>Bring your domains together.</h2><a href="#mcp">See an AI example ↑</a><a href="/signup" class="btn">${registrationOpen ? 'Create free account' : 'Request free access'} ${arrow}</a></div>
    ${agentCatalog || hasPortfolio ? `<div class="landing-links">${agentCatalog ? '<a href="/catalog">Browse domains</a><a href="/connect-agent">Connect your agent to the public catalog<span data-published-count></span> →</a><a href="/help">Buyer help</a>' : ''}${hasPortfolio ? '<a href="/domains">Founder’s public portfolio ↗</a>' : ''}</div>` : ''}
  </section>
  ${agentCatalog ? `<script src="${landingCountScriptPath}" defer></script>` : ''}
  <script src="${landingScriptPath}" defer></script>`;
}
