import {
  lookup,
  mcpDiscoveryUrl,
  scoreReadiness,
} from '../agent-readiness/scan';
import { salesEscape as e } from '../shared/render-sales-lander';
import { workspacePage } from './views';
import { ownerReferralActivity } from './agent-referrals';
import { salePriceLabel } from '../shared/hosted-sales';
import {
  ownerAgentRows,
  ownerReceiptActivity,
  readAgentListing,
  type LiveAgentListing,
} from './agent-catalog';

export function addAgentMetadata(
  response: Response,
  live: LiveAgentListing,
  buyerHandoff = false,
  referral?: { ticket: string; partnerName: string },
) {
  const { listing } = live;
  if (response.headers.get('X-Domains-Sales-Revision') !== listing.revision)
    return response;
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store, no-transform');
  headers.append(
    'Link',
    '<' + listing.urls.detail + '>; rel="alternate"; type="application/json"',
  );
  headers.append(
    'Link',
    '<' + listing.urls.discovery + '>; rel="llms-txt"; type="text/plain"',
  );
  if (!response.body)
    return new Response(null, { status: response.status, headers });
  headers.delete('Content-Length');
  const rewriter = new HTMLRewriter().on('head', {
    element(head) {
      head.append(
        `<link rel="alternate" type="application/json" href="${e(listing.urls.detail)}">
<link rel="llms-txt" type="text/plain" href="${e(listing.urls.discovery)}">`,
        { html: true },
      );
    },
  });
  if (buyerHandoff || referral)
    rewriter.on('form[action$="/inquiries"]', {
      element(form) {
        form.setAttribute(
          'action',
          '/' +
            listing.domain +
            '/inquiries?' +
            (referral
              ? 'referral=' + encodeURIComponent(referral.ticket)
              : 'from=agent'),
        );
        if (referral)
          form.prepend(
            `<p class="note">This offer will be marked as a referral from ${e(referral.partnerName)}.</p>`,
            { html: true },
          );
      },
    });
  if (referral) {
    rewriter
      .on('.listing-action-shortcut-label', {
        element(label) {
          label.setInnerContent('Make an offer');
        },
      })
      .on('.inquiry-intent input[value="offer"]', {
        element(input) {
          input.setAttribute('checked', '');
        },
      })
      .on('.inquiry-intent input[value="question"]', {
        element(input) {
          input.removeAttribute('checked');
          input.setAttribute('disabled', '');
        },
      })
      .on('head', {
        element(head) {
          head.append(
            '<style>.inquiry-intent label:has(input[value=question]){display:none}</style>',
            { html: true },
          );
        },
      });
  }
  return rewriter.transform(
    new Response(response.body, { status: response.status, headers }),
  );
}

const labels = {
  query: 'Search appearance',
  price: 'Price check',
  offer: 'Offer submitted',
  broker: 'Buyer brief submitted',
  provider: 'Provider handoff opened',
};
const date = (at: number) =>
  new Date(at).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

type Counts = Awaited<ReturnType<typeof ownerAgentRows>>['counts'];
function countsFor(counts: Counts, listing: string) {
  const stages = new Map(
    counts
      .filter((row) => row.listing_id === listing)
      .map((row) => [row.event, row.total]),
  );
  return {
    query: stages.get('query') ?? 0,
    price: stages.get('price') ?? 0,
    offer: stages.get('offer') ?? 0,
    broker: stages.get('broker') ?? 0,
    provider: stages.get('provider') ?? 0,
  };
}

async function ownerListing(
  env: HostedEnv,
  owner: string,
  domain: string,
  listingId: string,
  dnsDomain: string,
) {
  const live = await readAgentListing(env, domain, { owner });
  if (!live || live.route.listing_id !== listingId) return null;
  const { listing } = live;
  const evidence: Parameters<typeof scoreReadiness>[0] = {
    lander: 'The approved listing has a public lander.',
    llms: 'The approved listing has a public discovery file.',
  };
  if (listing.askingPrice) {
    evidence.structuredPrice =
      'The approved listing has a confirmed structured price.';
    evidence.anonymousPrice = 'The catalog exposes the confirmed price.';
  }
  if (listing.route)
    evidence.completion = 'The seller has a public completion route.';
  let dnsStatus = 'Check DNS to include the discovery points.';
  const unknown: ('mcp' | 'dns')[] = ['mcp', 'dns'];
  if (dnsDomain === domain) {
    try {
      const txt = await lookup('_mcp.' + domain, 'TXT');
      const matching = txt.some(
        (row) => mcpDiscoveryUrl(row.data) === listing.urls.mcp,
      );
      unknown.length = 0;
      if (matching) {
        evidence.mcp = 'DNS points to this listing’s public MCP catalog.';
        evidence.dns = 'The public _mcp record is parseable.';
        dnsStatus = 'Public DNS points to this catalog.';
      } else {
        if (txt.some((row) => mcpDiscoveryUrl(row.data)))
          evidence.dns = 'DNS publishes a parseable MCP record.';
        dnsStatus = 'The catalog record was not found in public DNS.';
      }
    } catch {
      dnsStatus = 'Public DNS could not be verified. Try again shortly.';
    }
  }
  return {
    listing,
    ...scoreReadiness(evidence, unknown),
    dnsStatus,
    linkedSales: live.probe.sales,
  };
}

export async function agentOwnerPage(
  env: HostedEnv,
  owner: string,
  cursor: string,
  dnsDomain: string,
) {
  const [{ rows, recent, counts }, activity, referrals] = await Promise.all([
    ownerAgentRows(env, owner, cursor),
    ownerReceiptActivity(env, owner).catch(() => null),
    ownerReferralActivity(env, owner),
  ]);
  const visible = rows.slice(0, 10);
  const results: PromiseSettledResult<
    Awaited<ReturnType<typeof ownerListing>>
  >[] = [];
  for (let i = 0; i < visible.length; i += 5)
    results.push(
      ...(await Promise.allSettled(
        visible
          .slice(i, i + 5)
          .map((row) =>
            ownerListing(env, owner, row.domain, row.listing_id, dnsDomain),
          ),
      )),
    );
  const detail = results.flatMap((result) =>
    result.status === 'fulfilled' && result.value ? [result.value] : [],
  );
  const interest = new Map<string, { query: number; price: number }>();
  for (const row of counts) {
    if (row.event !== 'query' && row.event !== 'price') continue;
    const total = interest.get(row.domain) ?? { query: 0, price: 0 };
    total[row.event] += row.total;
    interest.set(row.domain, total);
  }
  const leaders = [...interest.entries()]
    .sort(([, a], [, b]) => b.price - a.price || b.query - a.query)
    .slice(0, 5);
  const stats = ['query', 'price', 'offer', 'broker', 'provider'].map((stage) =>
    counts
      .filter((row) => row.event === stage)
      .reduce((total, row) => total + row.total, 0),
  );
  const stages = [
    'Search appearances',
    'Price checks',
    'Offers submitted',
    'Buyer briefs',
    'Provider handoffs',
    'Linked sale evidence',
  ];
  const linked = activity
    ? activity.linked + (activity.partial ? '+' : '')
    : '—';
  const pagination =
    rows.length > visible.length
      ? `<p><a href="?cursor=${encodeURIComponent(visible.at(-1)!.domain)}">More published names →</a></p>`
      : '';
  const cards = detail
    .map((row) => {
      const { listing } = row;
      const current = rows.find((item) => item.domain === listing.domain)!;
      const count = countsFor(counts, current.listing_id);
      const record = listing.dnsRecord.value;
      const submissions = activity?.verified.filter(
        (row) => row.listing_id === current.listing_id,
      );
      const offers = submissions
        ? submissions.filter((row) => row.event === 'offer').length
        : '—';
      const briefs = submissions
        ? submissions.filter((row) => row.event === 'broker').length
        : '—';
      const receiptSuffix = activity?.partial ? '+' : '';
      const referred = referrals?.approvals.get(current.listing_id);
      const referralForm =
        referrals &&
        (referred || (listing.route?.type === 'offer' && listing.askingPrice))
          ? `<form method="post" action="/account/agent-listings/referrals">
          <input type="hidden" name="domain" value="${e(listing.domain)}">
          <input type="hidden" name="listing" value="${e(current.listing_id)}">
          <input type="hidden" name="revision" value="${e(listing.revision)}">
          <p>Referral listing for ${e(referrals.partnerName)}. ${referred === listing.revision ? 'Current revision shared.' : 'Choose whether to share these terms.'}</p>
          <button name="enabled" value="${referred === listing.revision ? 'false' : 'true'}">${referred === listing.revision ? 'Stop sharing' : 'Share this revision'}</button>
        </form>`
          : '';
      return `<article class="panel report-card">
      <header><h3><a href="${e(listing.urls.listing)}">${e(listing.domain)}</a></h3><strong>${row.score}/100</strong></header>
      <p>${e(listing.priceStatus === 'needs-reconfirmation' ? 'Price needs review' : salePriceLabel(listing.askingPrice))}
        · Last reviewed ${e(date(Date.parse(listing.lastVerified)))}</p>
      <p>${count.query} search appearances · ${count.price} price checks · ${offers}${receiptSuffix} email-verified offers · ${briefs}${receiptSuffix} email-verified buyer briefs</p>
      <p>${row.linkedSales} sale evidence links across all channels</p>
      <details${dnsDomain === listing.domain ? ' open' : ''}><summary>Agent readiness and DNS</summary>
        <ul>${row.checks.map((check) => `<li><b>${e(check.label)}</b> · ${e(check.status)}. ${e(check.detail)}</li>`).join('')}</ul>
        <p>${e(row.dnsStatus)}</p>
        <p>Add a TXT record at your DNS provider. Use <code>_mcp</code> as the record name and paste this value.</p>
        <input type="text" aria-label="TXT record value for ${e(listing.domain)}" readonly value="${e(record)}">
        <p><a href="?cursor=${encodeURIComponent(cursor)}&amp;dns=${encodeURIComponent(listing.domain)}">Check MCP DNS</a> ·
        <a href="https://scan.domains.domains/verify?domain=${encodeURIComponent(listing.domain)}">Check for-sale DNS</a> ·
        <a href="${e(listing.urls.detail)}">View listing JSON</a> · <a href="${e(listing.urls.discovery)}">Discovery file</a></p>
      </details>
      ${referralForm}
    </article>`;
    })
    .join('');
  const recentHtml = recent
    .map(
      (row) =>
        `<li><strong>${e(row.domain)}</strong> · ${e(labels[row.event])}<br><span>${e(row.source)} · ${e(date(row.at))}</span>${row.query ? `<br><span>Search “${e(row.query)}”</span>` : ''}</li>`,
    )
    .join('');
  const hasActivity =
    stats.some((n) => n > 0) ||
    recent.length > 0 ||
    !activity ||
    activity.partial ||
    activity.linked > 0;
  const html = workspacePage(
    'Agent listing activity',
    `
    <section class="agent-report">
      <header class="report-heading"><div><h1>Agent listing activity</h1><p>Activity on your published sales pages over the last 30 days.</p></div><a class="button" href="/w/${e(owner)}/#/sales/listings">Manage sales pages</a></header>
      ${
        hasActivity
          ? `<div class="stage-counts">${stages.map((stage, index) => `<div><strong>${index === stats.length ? linked : stats[index]}</strong><span>${e(stage)}</span></div>`).join('')}</div>
      <details><summary>About these counts</summary><p>Counts are listing events. Client names are reported by callers. Linked sale evidence is matched to offers or briefs.</p></details>
      ${leaders.length || recentHtml ? `<div class="interest">${leaders.length ? `<section><h2>Most interest</h2><ol>${leaders.map(([domain, total]) => `<li>${e(domain)} · ${total.price} price checks · ${total.query} searches</li>`).join('')}</ol></section>` : ''}${recentHtml ? `<section><h2>Recent activity</h2><ul>${recentHtml}</ul></section>` : ''}</div>` : ''}`
          : '<div class="report-empty"><h2>No agent activity in the last 30 days</h2><p>Searches, price checks and inquiries will appear here as assistants use your published listings.</p></div>'
      }
    ${referrals?.recent.length ? `<section><h2>Referred offers</h2><ul>${referrals.recent.map((row) => `<li><a href="/w/${e(owner)}/#/sales/inbox/${e(row.receipt)}">${e(row.domain)} · ${e(row.partner_name)}</a></li>`).join('')}</ul></section>` : ''}
    ${cards || results.some((result) => result.status === 'rejected') || cursor ? `<h2>Published names</h2>${results.some((result) => result.status === 'rejected') ? '<p role="status">Some listing details are temporarily unavailable.</p>' : ''}${cards || '<p>No eligible listings on this page.</p>'}` : ''}
    ${pagination}${cursor ? '<p><a href="/account/agent-listings">Back to the first page</a></p>' : ''}
    <details><summary>Discovery tools</summary><p><a href="/api/agent">Catalog API</a> · <a href="https://scan.domains.domains/">Check website readiness</a></p></details>
  </section>`,
    owner,
    'readiness',
  );
  return html.replace(
    '</head>',
    `<style>
    .agent-report{max-width:74rem;margin:0 auto}.agent-report h1{font-size:clamp(25px,3vw,32px);margin:4px 0}.report-heading{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin:0 0 16px}.report-heading p{margin:0}.report-empty,.report-card{background:var(--surface,#fff);border:1px solid var(--line);border-radius:8px;padding:16px}.report-empty h2,.report-empty p{margin:4px 0}.agent-report details{margin:8px 0}.agent-report h2 small{font-size:13px;font-weight:400;margin-left:8px;color:var(--muted)}.agent-report nav{font-size:14px}.stage-counts{display:grid;grid-template-columns:repeat(auto-fit,minmax(122px,1fr));gap:12px}.stage-counts>div,.interest>section{border:1px solid var(--line);border-radius:var(--radius);padding:16px;background:var(--surface)}.stage-counts strong,.stage-counts span{display:block}.stage-counts strong{font-size:25px}.stage-counts span,.interest span{color:var(--muted);font-size:13px}.interest{display:grid;grid-template-columns:1fr 2fr;gap:18px;margin:28px 0}.interest ul,.interest ol{margin:0;padding-left:22px;max-height:310px;overflow:auto}.interest li{padding:5px 0;overflow-wrap:anywhere}.interest h2{margin-top:0}.report-card{margin:12px 0}.report-card header{display:flex;justify-content:space-between;gap:12px}.report-card h3{margin:0;overflow-wrap:anywhere;min-width:0}.report-card header strong{white-space:nowrap}.report-card input{font-family:ui-monospace,monospace}.report-card p{margin:9px 0}.report-card details li{margin:8px 0}@media(max-width:650px){.interest{grid-template-columns:1fr}.agent-report{margin-top:28px}}
    </style></head>`,
  );
}
