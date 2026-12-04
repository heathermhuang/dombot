import { publicPageStyles } from '../shared/public-page-style';
import { salesEscape as escape } from '../shared/render-sales-lander';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { hostedOrigin } from './scan';
import { scannerStyles } from './styles';
import { scannerScriptPath } from './page';
import type { AskingPrice, SaleSignal } from './sale-signal';

type HostedListing = { address: string; price: AskingPrice | null };
type Screen = {
  mode: 'buyer' | 'seller';
  domain: string;
  destination?: string;
  result?: SaleSignal;
  hosted?: HostedListing | null;
  error?: string;
};

export async function hostedListing(
  domain: string,
): Promise<HostedListing | null> {
  try {
    const address = hostedOrigin + '/' + domain;
    const response = await fetch(
      hostedOrigin + '/api/agent/listings/' + domain,
      {
        redirect: 'manual',
        signal: AbortSignal.timeout(2500),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const listing = JSON.parse(await readBoundedUtf8(response.body, 32768));
    if (
      listing?.domain !== domain ||
      listing.forSale !== true ||
      listing.availability !== 'published' ||
      listing.urls?.listing !== address
    )
      return null;
    const price = listing.askingPrice;
    return {
      address,
      price:
        typeof price?.currency === 'string' &&
        /^[A-Z]+$/.test(price.currency) &&
        typeof price.amount === 'string' &&
        /^[0-9]+(?:[.][0-9]+)?$/.test(price.amount)
          ? { currency: price.currency, amount: price.amount }
          : null,
    };
  } catch {
    return null;
  }
}

function evidence(result: SaleSignal) {
  const dns = result.dns;
  return `<details class="sale-evidence"><summary>View DNS evidence</summary>
    <dl><dt>Record name</dt><dd><code>${escape(dns.name)}</code></dd>
    <dt>DNSSEC</dt><dd>${dns.dnssecAuthenticated === true ? 'Authenticated by the resolver' : 'Authentication not confirmed'}</dd>
    <dt>Checked at</dt><dd><time datetime="${escape(result.checkedAt)}">${escape(result.checkedAt.replace('T', ' ').slice(0, 19))} UTC</time></dd>
    ${dns.ttl === null ? '' : `<dt>Resolver cache time remaining</dt><dd>${dns.ttl} seconds</dd>`}
    </dl>
    ${dns.records.length ? `<ul>${dns.records.map((row) => `<li><code>${escape(row)}</code></li>`).join('')}</ul>` : ''}
    ${dns.ignoredContent ? '<p>Some optional details in the record could not be read.</p>' : ''}
  </details>`;
}

const statusLabels = {
  published: 'Sale signal found',
  absent: 'No public sale signal found',
  invalid: 'The DNS record has no valid sale signal',
  unavailable: 'Couldn’t check DNS',
};

const contactLabels = {
  website: 'Open seller page',
  email: 'Email seller',
  phone: 'Call seller',
};
function priceKey({ currency, amount }: AskingPrice) {
  const [whole, fraction = ''] = amount.split('.');
  return (
    currency +
    ' ' +
    whole.replace(/^0+(?=[0-9])/, '') +
    '.' +
    fraction.replace(/0+$/, '')
  );
}

const priceLabel = (price: AskingPrice) =>
  escape(price.currency + ' ' + price.amount);

function buyerResult(result: SaleSignal, hosted: HostedListing | null) {
  const prices = result.prices.map(priceLabel);
  const hostedPrice = hosted?.price ? priceLabel(hosted.price) : '';
  const uniquePrices = new Set(result.prices.map(priceKey));
  if (hosted?.price) uniquePrices.add(priceKey(hosted.price));
  const openedHosted = result.contacts.some(
    (contact) => contact.uri === hosted?.address,
  );
  return `<section class="sale-result scan-sample" aria-labelledby="sale-domain">
    <p class="sale-status">${statusLabels[result.status]}</p>
    <h2 id="sale-domain">${escape(result.domain)}</h2>
    ${result.status === 'published' ? `<p>${prices.length ? `Asking price in public DNS · ${prices.join(' / ')}` : 'No asking price published in DNS'}</p>` : ''}
    ${result.contacts
      .map(
        (contact) => `<div class="sale-contact">
      <a class="cta" rel="noreferrer" href="${escape(contact.uri)}">${contactLabels[contact.kind]} ${contact.kind === 'website' ? '↗' : ''}</a>
      <small>${escape(contact.uri)}</small>
    </div>`,
      )
      .join('')}
    ${hosted && !openedHosted ? `<div class="sale-contact"><a class="cta" href="${escape(hosted.address)}">Open Domains.Domains listing ↗</a><small>${escape(hosted.address)}</small></div>` : ''}
    ${hostedPrice ? `<p>Asking price on Domains.Domains · ${hostedPrice}</p>` : ''}
    ${
      uniquePrices.size > 1
        ? '<p>Different asking prices are published. Confirm the current price with the seller.</p>'
        : prices.length
          ? '<p>Confirm the asking price with the seller.</p>'
          : ''
    }
    ${result.status === 'published' && !result.contacts.length && !hosted ? '<p>The record has no usable contact link.</p>' : ''}
    <div class="sale-secondary">
      <a href="/verify?domain=${encodeURIComponent(result.domain)}">I own this domain</a>
      <a href="/listing-check">Check a buyer page</a>
    </div>
    ${evidence(result)}
  </section>`;
}

function copyValue({ domain, destination }: Screen) {
  if (!domain || !destination?.startsWith('https://')) return null;
  const value = 'v=FORSALE1;furi=' + destination;
  return new TextEncoder().encode(value).length <= 255 ? value : null;
}

function sellerPanel(screen: Screen, copy: string | null) {
  const name = '_for-sale.' + screen.domain;
  const result = screen.result;
  const verification =
    result &&
    (result.status === 'published'
      ? result.contacts.some((contact) => contact.uri === screen.destination)
        ? 'Record matches your listing'
        : result.contacts.length
          ? 'Record points somewhere else'
          : 'Record has no usable contact link'
      : result.status === 'absent'
        ? 'Record hasn’t appeared yet'
        : statusLabels[result.status]);

  return `<section class="sale-setup scan-form" aria-labelledby="sale-setup-title">
    <h2 id="sale-setup-title">Your for-sale record</h2>
    ${
      copy
        ? `<p>Add a TXT record at your DNS provider. Use <code>_for-sale</code> if the provider adds the domain name for you.</p>
      <label for="sale-record-name">Full record name</label>
      <input id="sale-record-name" value="${escape(name)}" readonly>
      <label for="sale-txt">TXT value</label>
      <textarea id="sale-txt" rows="2" readonly>${escape(copy)}</textarea>
      <div class="form-actions"><button type="button" class="sale-copy" data-copy="sale-txt">Copy TXT</button>
      <button type="submit" form="sale-form"><span data-scan-label>Check public DNS</span> <span aria-hidden="true">→</span></button></div>
      <span class="scan-progress" data-copy-status role="status"></span>`
        : `<p>${screen.destination && screen.domain ? 'Use a public HTTPS listing link short enough to fit in one TXT record.' : 'Enter your domain and public HTTPS listing link to see what to copy.'}</p>`
    }
    ${
      verification && result
        ? `<div class="sale-verification">
      <strong>${verification}</strong>
      ${result.status === 'absent' ? '<p>If you just added the record, allow time for DNS caches to refresh and check again.</p>' : ''}
      ${result.status === 'published' && result.contacts.length ? `<p>Public DNS lists ${result.contacts.map((contact) => escape(contact.uri)).join(' · ')}</p>` : ''}
    </div>${evidence(result)}`
        : ''
    }
  </section>`;
}

export function salePage(screen: Screen) {
  const own = screen.mode === 'seller';
  const copy = own ? copyValue(screen) : null;
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${own ? 'Verify your for-sale record' : 'Domain sale lookup'} · Domains.Domains</title>
<meta name="description" content="Check whether a domain is advertised for sale in public DNS and find the seller’s listing.">
<style>${publicPageStyles}${scannerStyles}${saleStyles}</style>
<script src="${scannerScriptPath}" defer></script>
</head><body>
<a class="skip-link" href="#main-content">Skip to content</a>
<header class="public-header"><a class="wordmark" href="${hostedOrigin}/">domains.domains</a><a class="portfolio-link" href="${hostedOrigin}/app">My portfolio ↗</a></header>
<main id="main-content">
  <nav class="sale-nav" aria-label="Scanner">
    <a href="/" ${own ? '' : 'aria-current="page"'}>Buyer lookup</a>
    <a href="/verify" ${own ? 'aria-current="page"' : ''}>Seller verification</a>
    <a href="/listing-check">Check buyer page</a>
  </nav>
  <div class="scan-grid sale-grid">
    <section class="scan-intro" aria-labelledby="sale-title">
      <h1 id="sale-title">${own ? 'Help buyers find your listing.' : 'Is this domain for sale?'}</h1>
      <p>${own ? 'Check that the sale record in public DNS points to your listing.' : 'Check public DNS for a sale notice and a link to the seller’s page.'}</p>
      <form class="scan-form" method="${own ? 'post' : 'get'}" action="${own ? '/verify' : '/'}" data-scan-form id="sale-form">
        <label for="sale-domain-input">Domain name</label>
        <input id="sale-domain-input" name="domain" required maxlength="253" autocomplete="off" spellcheck="false" autocapitalize="none" placeholder="015.io" value="${escape(screen.domain)}"${screen.error ? ' aria-describedby="sale-error"' : ''}>
        ${
          own
            ? `<label for="sale-link">Public listing link</label>
          <input id="sale-link" name="listing" type="url" required maxlength="2048" placeholder="https://domains.domains/015.io" value="${escape(screen.destination)}">`
            : ''
        }
        ${screen.error ? `<p id="sale-error" class="error" role="alert" tabindex="-1" autofocus>${escape(screen.error)}</p>` : ''}
        <div class="form-actions">${copy ? '' : '<button type="submit"><span data-scan-label>' + (own ? 'Check public DNS' : 'Check sale status') + '</span> <span aria-hidden="true">→</span></button>'}<span class="scan-progress" role="status"></span></div>
      </form>
    </section>
    ${
      own
        ? sellerPanel(screen, copy)
        : screen.result
          ? buyerResult(screen.result, screen.hosted ?? null)
          : '<aside class="scan-sample"><h2>Try a real listing</h2><p>Look up 015.io and see where the seller’s public DNS points.</p><a class="cta sale-example" href="/?domain=015.io">Check 015.io →</a></aside>'
    }
  </div>
</main>
<footer class="public-footer"><nav aria-label="More from Domains.Domains"><a href="${hostedOrigin}/account/agent-listings">Manage my listings</a><a href="${hostedOrigin}/source">Source · AGPL</a></nav>
<p class="attribution">domains.domains is a hosted, multi-tenant version of <a href="https://github.com/aoxborrow/dombot">aoxborrow/dombot</a>.</p></footer>
</body></html>`;
}

const saleStyles = `
.sale-nav { display:flex; flex-wrap:wrap; gap:6px; padding-top:20px }
.sale-nav a { padding:8px 11px; min-height:44px; border:1px solid transparent; border-radius:7px; font-size:14px; font-weight:650; text-decoration:none }
.sale-nav a:hover, .sale-nav a[aria-current] { border-color:var(--line); background:var(--surface); color:var(--ink) }
.sale-grid { align-items:start; padding-top:clamp(16px,4vw,42px) }
.sale-grid .scan-form input, .sale-setup input { width:100% }
.sale-grid label:not(:first-child), .sale-setup label { margin-top:9px }
.sale-grid .sale-status { color:var(--scan-mint); font-size:14px; font-weight:700; margin:0 0 6px }
.sale-result h2 { font-size:clamp(34px,6vw,57px); letter-spacing:-.05em }
.sale-result p { margin:9px 0 14px }
.sale-contact { margin:10px 0 }
.sale-contact small { display:block; margin-top:2px; color:#d4e3d2; overflow-wrap:anywhere }
.sale-contact .cta, .scan-sample .sale-example { background:var(--scan-mint); border-color:var(--scan-mint); color:var(--scan-forest) }
.sale-secondary { display:flex; flex-wrap:wrap; gap:4px 16px; margin-top:12px }
.sale-secondary a { color:#e2efdc }
.sale-evidence { margin-top:12px; padding-top:10px; border-top:1px solid var(--line); font-size:14px }
.sale-result .sale-evidence { border-color:#587667 }
.sale-evidence summary { cursor:pointer; min-height:44px; padding:7px 0; font-weight:650 }
.sale-evidence dl { display:grid; grid-template-columns:auto minmax(0,1fr); gap:5px 12px; margin:8px 0 }
.sale-evidence dd { margin:0 }
.sale-evidence ul { padding-left:20px }
.sale-evidence code { overflow-wrap:anywhere }
.sale-setup h2 { margin:0 }
.sale-setup textarea { min-height:66px; resize:vertical; overflow-wrap:anywhere; font-family:monospace; font-size:14px }
.sale-copy { background:var(--surface); color:var(--ink); border-color:var(--line) }
.sale-verification { padding-top:12px; margin-top:15px; border-top:1px solid var(--line) }
.sale-verification p { margin:5px 0 0 }
`;
