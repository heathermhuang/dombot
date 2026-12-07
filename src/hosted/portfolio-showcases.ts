import { productImages } from './product-images';
import { globe } from './portfolio-globe';

const forecast = productImages.renewals;
const scanner = 'https://scan.domains.domains/';
function switcher(group: string, label: string, options: [string, string][]) {
  return `<div class="switcher" data-switcher="${group}" role="group" aria-label="${label}" hidden>${options.map(([id, name], i) => `<button type="button" data-choice="${id}" aria-controls="${group}-${id}" aria-pressed="${i === 0}">${name}</button>`).join('')}</div>`;
}
const scope = '<span class="sample-tag">Sample portfolio</span>';
export const portfolioShowcase = `<section class="portfolio-stage" id="mcp" aria-label="Try the private portfolio assistant"><div class="portfolio-top"><strong>Portfolio assistant</strong>${scope}</div>
  ${switcher('assistant', 'Choose a portfolio question', [
    ['renewals', 'Renewal budget'],
    ['markets', 'Marketplace listings'],
  ])}
  <div class="assistant-scene" id="assistant-renewals" data-panel="assistant" data-option="renewals">
    <p class="question">“What should I budget for the next 90 days?”</p>
    <div class="answer"><strong>$147</strong><span>in estimated renewals<br>across <b>5 domains</b></span></div>
    <div class="forecast-window"><picture><source media="(max-width: 600px)" srcset="${forecast.mobile.path}"><img src="${forecast.path}" width="${forecast.width}" height="${forecast.height}" alt="Sample renewal planner showing $696 in estimated annual renewals and $147 due in the next 90 days."></picture></div>
    <a class="stage-link" href="${forecast.path}">Inspect the full renewal planner ↗</a>
  </div>
  <div class="assistant-scene" id="assistant-markets" data-panel="assistant" data-option="markets" hidden>
    <p class="question">“Which sdk.io listing should I share?”</p>
    <p class="market-answer">Share the <em>Afternic</em> listing.</p><div class="market-slip"><span>Afternic</span><strong>Active · Buy Now</strong></div><div class="market-slip pending"><span>Atom</span><strong>Pending review</strong></div>
    <p class="source-note">Two marketplace records for the same name. Only the active listing has a buyer destination.</p>
  </div><noscript><p class="source-note">You can also compare active and pending marketplace listings before sharing a buyer link.</p></noscript></section>`;

export const sellerShowcase = `<section class="seller-band" id="features"><div class="col-wide">
  <div class="feature-heading" id="record"><div><span class="section-name">Seller pages</span><h2>From private draft <br>to buyer page.</h2></div><p>Start with an AI-drafted description. Choose your terms and where buyers go. You review the page before publishing.</p></div>
  <div class="seller-workbench" id="inquiries">
    <div class="editor"><div class="screen-heading"><span class="window-dots" aria-hidden="true">● ● ●</span><strong>Listing editor</strong><small>Sample draft</small></div>
      <div class="editor-body"><span class="field-label">Description</span><blockquote id="editor-copy">A concise name for a developer toolkit.</blockquote><button type="button" class="draft-toggle" data-draft="suggest" aria-controls="editor-copy buyer-copy" hidden>Try an AI suggestion</button><span class="draft-state" aria-live="polite"></span>
      <span class="field-label">Buyer destination</span>${switcher(
        'destination',
        'Preview the buyer destination',
        [
          ['inquiry', 'Accept inquiries'],
          ['market', 'Use marketplace'],
        ],
      )}
      <div class="choice-note" data-panel="destination" data-option="inquiry">Price on request · Email confirmation</div><div class="choice-note" data-panel="destination" data-option="market" hidden>Afternic · Existing marketplace listing</div>
      <div class="draft-privacy">Private until you approve publication</div></div>
    </div>
    <div class="buyer-screen"><div class="screen-heading"><strong>Buyer preview</strong><small>Sample seller page</small></div>
      <div class="lander-art" aria-hidden="true">${globe}</div><div class="lander-paper"><span class="field-label">Domain inquiries</span><h3>Your domain</h3><p id="buyer-copy">A concise name for a developer toolkit.</p>
      <div id="destination-inquiry" data-panel="destination" data-option="inquiry"><strong>Price on request</strong><button type="button" class="buyer-action" data-example-action="inquiry" aria-expanded="false" aria-controls="inquiry-outcome" hidden>Preview inquiry →</button></div>
      <div id="destination-market" data-panel="destination" data-option="market" hidden><strong>Marketplace listing</strong><button type="button" class="buyer-action" data-example-action="market" aria-expanded="false" aria-controls="market-outcome" hidden>Preview handoff →</button></div></div>
    </div>
  </div>
  <div class="handoff" data-panel="destination" data-option="inquiry"><strong>When a buyer inquires</strong><span>Buyer sends a message</span><span aria-hidden="true">→</span><span>Confirms their email</span><span aria-hidden="true">→</span><span>You reply from your inbox</span></div>
  <div class="handoff" data-panel="destination" data-option="market" hidden><strong>When a buyer follows the link</strong><span>Seller page</span><span aria-hidden="true">→</span><span>Your existing Afternic listing</span></div>
  <div class="sample-outcome" id="inquiry-outcome" hidden><b>Sample owner inbox</b><p>“Could you share the asking price?”</p><span>Confirmed email · Ready for your reply</span></div>
  <div class="sample-outcome" id="market-outcome" hidden><b>Sample marketplace handoff</b><p>The buyer continues to the Afternic listing you selected.</p></div>
  <noscript><p>You can also direct visitors to an existing marketplace listing.</p></noscript>
</div></section>`;

export function discoveryShowcase(catalog: boolean) {
  return `<section class="discovery-band" id="readiness"><div class="col-wide discovery-layout">
 <div class="discovery-intro"><span class="section-name">AI discovery</span><h2>What can an agent <br>find about your domain?</h2><p>Check the terms it can read, the DNS record it can resolve, and the link it can give a buyer.</p><a class="action light-action" href="${scanner}">Check my domain ↗</a></div>
 <div class="inspector"><div class="screen-heading"><strong>Public listing inspector</strong><small>Illustrative signals</small></div>
 ${switcher('inspect', 'Choose a public signal', [
   ['listing', 'Listing'],
   ['dns', 'For-sale DNS'],
   ['score', 'Readiness'],
 ])}
 <div class="inspect-panel" id="inspect-listing" data-panel="inspect" data-option="listing"><span class="file-label">listing.json</span><pre><code>{<br>  "availability": <em>"published"</em>,<br>  "priceStatus": <em>"request-price"</em><br>}</code></pre><p>A buyer’s AI can report “price on request” and follow the published inquiry route.</p></div>
 <div class="inspect-panel" id="inspect-dns" data-panel="inspect" data-option="dns" hidden><span class="file-label">Public DNS lookup</span><div class="dns-trace"><code>_for-sale</code><span>TXT ↓</span><code>v=FORSALE1;furi=…</code></div><p>Build the TXT record in Sales, add it at your DNS provider, then check that it points to your published seller page.</p></div>
 <div class="inspect-panel" id="inspect-score" data-panel="inspect" data-option="score" hidden><span class="file-label">Two checks you can run</span><div class="score-pair"><div><strong>100<small>/100</small></strong><span>Domains.Domains listing-score target</span></div><div><strong>12<small>/12</small></strong><span>Cloudflare scored checks in the verified website profile</span></div></div><p>Run each scanner on your own domain to see what passes and what needs work.</p></div>
 <div class="inspect-links"><a href="${scanner}listing-check">Inspect my listing ↗</a><a href="https://isitagentready.com/">Cloudflare scan ↗</a>${catalog ? '<a href="/connect-agent">Connect a buyer’s AI ↗</a>' : ''}</div></div>
 <noscript><p>A for-sale TXT record points to your seller page. Check it with the public listing inspector.</p></noscript>
 </div></section>`;
}
