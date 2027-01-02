import { publicPageStyles } from '../shared/public-page-style';
import { salesEscape as escape } from '../shared/render-sales-lander';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import {
  hostedOrigin,
  listingPageProbe,
  type BuyerPage,
  type ProbeFetch,
} from './scan';
import { scannerScriptPath } from './page';
import { agentReadySetupLink } from './setup-link';
import {
  listingUrl,
  readSaleSignal,
  type AskingPrice,
  type SaleSignal,
} from './sale-signal';

type HostedListing = {
  address: string;
  price: AskingPrice | null;
  action: boolean;
  priceNeedsReview: boolean;
};
type Report = Awaited<ReturnType<typeof readDomainReport>>;
type Screen = {
  domain: string;
  report?: Report;
  expected?: string;
  owner?: boolean;
  error?: string;
};
export async function hostedListing(
  domain: string,
  send: ProbeFetch = fetch,
): Promise<HostedListing | null> {
  try {
    const address = hostedOrigin + '/' + domain;
    const response = await send(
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
      priceNeedsReview: listing.priceStatus === 'needs-reconfirmation',
      action: ['offer', 'broker-brief', 'provider-handoff'].includes(
        listing.route?.type,
      ),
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

export async function readDomainReport(
  domain: string,
  send: ProbeFetch = fetch,
) {
  const inspect = listingPageProbe(send);
  const saleSignal = readSaleSignal(domain, send);
  const advertised = saleSignal.then((dns) => {
    const link = dns.contacts.find((contact) =>
      contact.uri.startsWith('https://'),
    );
    return link ? inspect(link.uri) : null;
  });
  const [dns, hosted, home, hostedPage, advertisedPage] = await Promise.all([
    saleSignal,
    hostedListing(domain, send),
    inspect('https://' + domain),
    inspect(hostedOrigin + '/' + domain),
    advertised,
  ]);
  const prices = [
    ...dns.prices.map((price) => ({ ...price, source: 'Public DNS' })),
    ...(hosted?.price
      ? [{ ...hosted.price, source: 'Domains.Domains listing' }]
      : []),
  ];
  for (const page of [advertisedPage, home]) {
    if (
      page?.price &&
      page.finalAddress !== hostedPage?.finalAddress &&
      !prices.some((price) => price.source === page.finalAddress)
    ) {
      prices.push({ ...page.price, source: page.finalAddress ?? page.address });
    }
  }
  return { dns, hosted, home, advertisedPage, hostedPage, prices };
}

const dnsStatus: Record<SaleSignal['status'], string> = {
  published: 'DNS advertises the domain for sale',
  absent: 'No sale signal found in public DNS',
  invalid: 'DNS record needs correction',
  unavailable: 'Couldn’t check public DNS',
};

function priceKey({ amount, currency }: AskingPrice) {
  const [whole, fraction = ''] = amount.split('.');
  return (
    currency +
    ' ' +
    whole.replace(/^0+(?=[0-9])/, '') +
    '.' +
    fraction.replace(/0+$/, '')
  );
}

function pageFinding(page: BuyerPage) {
  if (!page.finalAddress) return 'We couldn’t open this page over HTTPS.';
  if (page.offer && page.action)
    return 'The page opens and shows an inquiry, offer, or purchase link.';
  if (page.offer)
    return 'The page advertises a sale. We couldn’t identify a buyer action.';
  return 'The page opens. We didn’t find a recognizable domain sale listing.';
}
function link(label: string, url: string, prominent = false) {
  return `<a class="${prominent ? 'cta' : 'report-link'}" href="${escape(url)}" rel="noreferrer">${escape(label)} <span aria-hidden="true">↗</span></a>`;
}

function buyerRoute(report: Report) {
  const { home, hosted, hostedPage, advertisedPage, dns } = report;
  for (const page of [advertisedPage, hostedPage, home]) {
    if (
      page?.finalAddress &&
      ((page.offer && page.action) || (page === hostedPage && hosted?.action))
    )
      return { url: page.address, label: 'Open seller page', checked: true };
  }
  const direct = dns.contacts.find((contact) => contact.kind !== 'website');
  if (direct)
    return {
      url: direct.uri,
      label: direct.kind === 'email' ? 'Email seller' : 'Call seller',
      checked: false,
    };
  const page = [advertisedPage, hostedPage, home].find(
    (item) => item?.finalAddress && item.offer,
  );
  if (page)
    return { url: page.address, label: 'Open seller page', checked: false };
  if (hosted)
    return {
      url: hosted.address,
      label: 'Open hosted listing',
      checked: false,
    };
  const advertised = dns.contacts.find(
    (contact) =>
      contact.kind === 'website' && contact.uri.startsWith('https://'),
  );
  if (advertised)
    return {
      url: advertised.uri,
      label: 'Open advertised page',
      checked: false,
    };
  return null;
}

function ownerAdvice(
  report: Report,
  route: ReturnType<typeof buyerRoute>,
  priceConflict: boolean,
) {
  const { dns, hosted, hostedPage, advertisedPage, home } = report;
  if (priceConflict)
    return {
      title: 'Make the asking prices agree',
      detail:
        'Confirm the current price, then update the source showing an older amount. Buyers and agents can see both prices today.',
    };
  if (hosted?.priceNeedsReview)
    return {
      title: 'Review the asking price in Sales',
      detail:
        'The catalog has withheld the asking price until you reconfirm the listing. Open Sales, review the current terms, and publish the update.',
    };
  if (advertisedPage && !advertisedPage.finalAddress && route?.checked)
    return {
      title: 'Update the seller link in DNS',
      detail:
        'The link advertised in DNS didn’t open. Point your sale record to the working page shown above.',
    };
  if (
    route?.checked &&
    (!dns.contacts.length || dns.status !== 'published') &&
    dns.status !== 'unavailable'
  )
    return {
      title: 'Point DNS to your sale page',
      detail:
        'Your sale page works. Add its link in public DNS so buyers and agents can find it from the domain name alone.',
    };
  if (
    route?.checked &&
    hostedPage?.address === route.url &&
    !(home.offer && home.action)
  )
    return {
      title: 'Share the working hosted listing',
      detail:
        'Your hosted listing gives buyers a next step. If you want visits to the domain itself to land there, set up forwarding to that listing and check again.',
    };
  if (route?.checked)
    return {
      title: 'Share the seller page with buyers',
      detail:
        'The page gives buyers a way to respond. Open it once as a visitor to confirm the button takes them where you expect.',
    };
  if (route)
    return {
      title: 'Check the published buyer route',
      detail:
        'Open the advertised destination and make sure a buyer can reach you. Replace the link in your sale record if the destination has changed.',
    };
  if (hosted || home.offer || advertisedPage?.offer)
    return {
      title: 'Give buyers a next step',
      detail:
        'Open your listing editor, enable inquiries or offers, and publish the updated page.',
    };
  return {
    title: 'Publish a page if you’re selling',
    detail:
      'Create a sale page, enable inquiries or offers, and publish it. Then enter the domain here to check what buyers can find.',
  };
}

function technicalEvidence(report: Report) {
  const { dns, hostedPage, advertisedPage, home } = report;
  return `<details class="report-details">
    <summary>Sources and checks</summary>
    <dl>
      <dt>Public DNS</dt><dd><code>${escape(dns.dns.name)}</code> · ${dns.dns.dnssecAuthenticated === true ? 'Authenticated by the resolver' : 'DNSSEC not confirmed'}</dd>
      <dt>Checked at</dt><dd><time datetime="${escape(dns.checkedAt)}">${escape(dns.checkedAt.replace('T', ' ').slice(0, 19))} UTC</time></dd>
      ${[hostedPage, advertisedPage, home]
        .filter(
          (page, i, pages) =>
            page &&
            pages.findIndex((other) => other?.address === page.address) === i,
        )
        .map(
          (page) =>
            `<dt>Page checked</dt><dd>${escape(page!.address)}. ${pageFinding(page!)}${page!.finalAddress && page!.finalAddress !== page!.address ? ` Opens ${escape(page!.finalAddress)}.` : ''}</dd>`,
        )
        .join('')}
    </dl>
    ${dns.dns.records.length ? `<ul>${dns.dns.records.map((row) => `<li><code>${escape(row)}</code></li>`).join('')}</ul>` : ''}
  </details>`;
}

function reportMarkup(
  report: Report,
  expected: string | undefined,
  openOwner: boolean,
) {
  const { dns, hosted, home, advertisedPage, hostedPage, prices } = report;
  const route = buyerRoute(report);
  const priceConflict = new Set(prices.map(priceKey)).size > 1;
  const advice = ownerAdvice(report, route, priceConflict);
  const headline = route?.checked
    ? 'Buyers have a page they can use'
    : route
      ? 'A seller route is published'
      : hosted || home.offer || advertisedPage?.offer
        ? 'A sale page exists'
        : dns.status === 'published'
          ? 'Sale intent found. No usable contact link.'
          : 'We couldn’t confirm a sale listing';
  const agent =
    dns.status === 'published'
      ? 'An agent looking up the name can see the sale signal' +
        (dns.contacts.length
          ? ' and the seller’s contact link.'
          : '. The record has no usable contact link.')
      : dns.status === 'unavailable'
        ? 'The DNS lookup didn’t finish. Check again before drawing a conclusion.'
        : 'An agent looking up the name in DNS has no explicit sale signal.';
  const agentPage = hosted
    ? 'Domains.Domains also returned a public listing that software can read.'
    : prices.some(({ source }) => source !== 'Public DNS')
      ? 'The public page exposes a structured asking price.'
      : '';
  const target = expected ?? hosted?.address ?? route?.url;
  const website = target ? listingUrl(target) : null;
  const copy = website?.startsWith('https://')
    ? 'v=FORSALE1;furi=' + website
    : '';
  const canCopy = copy && new TextEncoder().encode(copy).length <= 255;
  const recordMatches =
    website && dns.contacts.some((contact) => contact.uri === website);
  const recordFinding = recordMatches
    ? 'The public DNS record matches this listing.'
    : dns.status === 'published' && dns.contacts.length
      ? 'Public DNS points somewhere else.'
      : dnsStatus[dns.status] + '.';
  const needsSetup =
    !route?.checked ||
    priceConflict ||
    hosted?.priceNeedsReview ||
    (dns.status !== 'unavailable' && !recordMatches);
  return `<section class="domain-report" aria-labelledby="domain-result">
    <div class="report-lead">
      <div>
        <p class="report-name">${escape(dns.domain)}</p>
        <h1 id="domain-result" tabindex="-1">${headline}</h1>
        <p>${route?.checked ? 'We opened the page and found a buyer action.' : route ? 'Here’s the destination published for buyers.' : 'Here’s what we found at the domain and in public DNS.'}</p>
      </div>
      ${route ? `<div class="lead-action">${link(route.label, route.url, true)}<small>${escape(route.url)}</small></div>` : ''}
    </div>
    <div class="report-findings">
      <section><h3>What buyers see</h3>
        <p><strong>At the domain</strong> ${pageFinding(home)}${home.finalAddress && home.finalAddress !== home.address ? ' Visitors land on ' + escape(home.finalAddress) + '.' : ''}</p>
        ${(hosted || hostedPage.offer) && hostedPage.finalAddress !== home.finalAddress ? `<p><strong>Hosted listing</strong> ${pageFinding(hostedPage)}</p>` : ''}
        ${advertisedPage && !advertisedPage.finalAddress ? '<p><strong>Seller link in DNS</strong> We couldn’t open the advertised page over HTTPS.</p>' : ''}
      </section>
      <section><h3>What agents can read</h3><p>${agent} ${agentPage}</p>${hosted?.priceNeedsReview ? '<p>The catalog is withholding the asking price until the seller confirms it again.</p>' : ''}
        ${
          prices.length
            ? `<p><strong>${priceConflict ? 'Published prices differ' : 'Published asking price'}</strong></p><ul>${prices.map(({ currency, amount, source }) => `<li>${escape(currency + ' ' + amount)} <span>· ${escape(source)}</span></li>`).join('')}</ul>`
            : '<p>No machine-readable asking price found. An inquiry-only listing can leave the price open.</p>'
        }
      </section>
    </div>
    <section class="owner-next" id="owner" aria-labelledby="next-action">
      <p class="report-name">Your next step as the owner</p>
      <h3 id="next-action">${advice.title}</h3><p>${advice.detail}</p>
      ${needsSetup ? link('Open seller setup for ' + dns.domain, hostedOrigin + agentReadySetupLink(dns.domain, 'sale')) : ''}
      ${
        canCopy
          ? `<details class="report-details"${openOwner ? ' open' : ''}><summary>Publish or verify your DNS link</summary>
        <p>${recordFinding}</p>
        <p>${recordMatches ? 'Use this value if you need to restore the record.' : 'Add this TXT record at your DNS provider. Use <code>_for-sale</code> if your provider adds the domain name.'}</p>
        <label for="report-txt">${escape(dns.dns.name)}</label>
        <textarea rows="2" readonly id="report-txt">${escape(copy)}</textarea>
        <div class="form-actions"><button type="button" data-copy="report-txt">Copy TXT</button>
        <button type="submit" form="domain-search" name="owner" value="1">Check again</button><span data-copy-status role="status"></span></div>
      </details>`
          : expected
            ? `<p>${recordFinding}</p>`
            : ''
      }
    </section>
    ${technicalEvidence(report)}
  </section>`;
}

export function salePage({ domain, report, expected, owner, error }: Screen) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${report ? escape(report.dns.domain) + ' · Domain report' : 'Domain report'} · Domains.Domains</title>
<meta name="description" content="Check what buyers and agents can see about a domain and what the owner can improve.">
<style>${publicPageStyles}${reportStyles}</style>
<script src="${scannerScriptPath}" defer></script>
</head><body>
<a class="skip-link" href="#main-content">Skip to content</a>
<header class="public-header"><a class="wordmark" href="${hostedOrigin}/">domains.domains</a><a href="${hostedOrigin}/app">My portfolio ↗</a></header>
<main id="main-content">
  ${report ? reportMarkup(report, expected, Boolean(owner)) : ''}
  <section class="report-intro">
    ${report ? '<h2>Check another listing</h2>' : '<h1>Check a domain listing</h1>'}
    ${report ? '' : '<p>Check where buyers land, which price is published, and how they can contact the seller.</p>'}
    <form id="domain-search" method="get" action="/listing-check" data-scan-form>
      <label for="report-domain">Domain name or Domains.Domains listing link</label>
      <div class="report-search"><input id="report-domain" name="domain" required maxlength="300" autocomplete="off" spellcheck="false" autocapitalize="none" placeholder="example.com" value="${escape(domain)}"${error ? ' aria-describedby="domain-error"' : ''}>
      <button type="submit"><span data-scan-label>Check domain</span> <span aria-hidden="true">→</span></button></div>
      ${error ? `<p id="domain-error" role="alert">${escape(error)}</p>` : ''}
      <p class="report-progress" role="status"></p>
    </form>
    ${report ? '' : '<a href="https://domains.domains/catalog">Browse published listings →</a> · <a href="/">Check a website instead</a>'}
  </section>
</main>
<footer class="public-footer"><a href="${hostedOrigin}/source">Source · AGPL</a>
<p class="attribution">domains.domains is a hosted, multi-tenant version of <a href="https://github.com/aoxborrow/dombot">aoxborrow/dombot</a>.</p></footer>
</body></html>`;
}

const reportStyles = `
main,.public-header,.public-footer{max-width:960px}
.public-header>a:last-child{font-size:14px;font-weight:650}
.report-intro{padding:24px 0;max-width:700px}.domain-report{margin-top:24px}.report-intro h2{margin:0;font-size:20px}
.report-intro h1{margin:0;font-size:clamp(28px,4vw,40px);font-weight:760;max-width:23ch;text-wrap:wrap}
.report-intro>p{margin:10px 0 0;color:var(--muted)}
.report-intro form{margin-top:16px;max-width:650px}
.report-intro label,.report-details label{display:block;font-size:14px;font-weight:650;margin-bottom:5px}
.report-search{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px}
.report-progress{margin:0;color:var(--muted)}
.report-progress:not(:empty){margin-top:6px}
.report-intro>a{display:inline-block;margin-top:12px;font-weight:650}
.report-intro [role=alert]{margin:6px 0;color:var(--ink);font-weight:650}
.domain-report{min-width:0}
.report-lead{display:flex;justify-content:space-between;align-items:center;gap:12px 24px;flex-wrap:wrap;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:clamp(16px,2.5vw,24px)}
.report-name{font-size:14px;font-weight:660}
.report-lead .report-name{color:var(--muted);margin:0}
.report-lead h1{margin:3px 0 0;font-size:clamp(23px,4vw,35px);font-weight:730;text-wrap:wrap}
.report-lead p:last-child{margin:4px 0 0}
.lead-action{min-width:0}
.lead-action .cta{background:var(--accent);color:var(--on-accent);border-color:var(--accent)}
.lead-action small{display:block;margin-top:4px;overflow-wrap:anywhere;color:var(--muted)}
.report-findings{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 22px;margin-top:18px}
.report-findings section{border-top:1px solid var(--line);padding:10px 0 0}
.report-findings h3,.owner-next h3{margin:0;font-weight:720}
.report-findings p{margin:6px 0 0}
.report-findings ul,.report-details ul{margin:3px 0 0;padding-left:20px}
.report-findings li span{color:var(--muted)}
.owner-next{margin-top:18px;border-left:3px solid var(--accent);padding:12px 14px;background:var(--subtle);border-radius:5px}
.owner-next p{margin:4px 0}
.report-details{margin-top:10px;border-top:1px solid var(--line);padding-top:4px}
.report-details summary{min-height:44px;padding:8px 0;font-weight:660;cursor:pointer}
.report-details dl{margin:4px 0;display:grid;gap:2px 9px;grid-template-columns:max-content minmax(0,1fr)}
.report-details dd{margin:0;overflow-wrap:anywhere}
.report-details textarea{width:100%;max-width:580px;resize:vertical;overflow-wrap:anywhere;font-family:monospace}
.form-actions{display:flex;gap:7px 12px;align-items:center;flex-wrap:wrap;margin-top:8px}
@media(max-width:580px){.report-findings,.report-search{grid-template-columns:1fr}.report-search button{justify-self:start}.report-details dl{grid-template-columns:1fr}}
`;
