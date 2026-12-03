import { CURRENCIES } from '../shared/currencies';
import { escapeHtml as e } from '../shared/html-escape';
import { page } from './views';
import type { agentListing } from './agent-projection';

export const browserCatalogPath = '/catalog';

type Listing = NonNullable<ReturnType<typeof agentListing>>;
type Filters = Partial<
  Record<'q' | 'currency' | 'minPrice' | 'maxPrice', string>
>;
type Results = {
  listings: Listing[];
  nextCursor: string | null;
  partial: boolean;
};

const styles = `
.catalog{max-width:1000px;margin:36px auto 64px}
.catalog h1{margin:0 0 12px}
.catalog form{max-width:none;margin:24px 0;padding:20px;border:1px solid var(--line);border-radius:10px;background:#fff}
.catalog form label{margin:0}
.catalog-filters{display:grid;grid-template-columns:minmax(0,2fr) repeat(3,minmax(0,1fr));gap:12px}
.catalog select{width:100%;min-height:44px;margin-top:6px;padding:10px;border:1px solid var(--line);border-radius:6px;background:#fff;color:var(--ink);font:inherit}
.catalog select:focus-visible{outline:3px solid var(--green);outline-offset:3px}
.catalog-actions{display:flex;flex-wrap:wrap;align-items:center;gap:12px 20px;margin-top:14px}
.catalog a{text-decoration:underline;text-underline-offset:3px}
.catalog-results{list-style:none;margin:12px 0 24px;padding:0;border-top:1px solid var(--line)}
.catalog-results li{display:grid;grid-template-columns:minmax(0,2fr) minmax(160px,1fr);gap:8px 24px;padding:16px 0;border-bottom:1px solid var(--line)}
.catalog-results h3{margin:0;font-size:20px}
.catalog-results p{margin:4px 0 0}
.catalog-price{color:var(--ink);font-weight:700}
.catalog-results a,.catalog-actions a{display:inline-flex;align-items:center;min-height:44px}
@media(max-width:700px){.catalog-filters{grid-template-columns:repeat(2,minmax(0,1fr))}.catalog-filters label:first-child{grid-column:1/-1}}
@media(max-width:460px){.catalog-results li{grid-template-columns:1fr;gap:4px}.catalog form{padding:14px}}
`;

function resultRow(listing: Listing) {
  const price = listing.askingPrice;
  const terms =
    listing.route?.type === 'provider-handoff'
      ? 'Continue with the listing provider'
      : listing.route?.type === 'offer'
        ? 'Make an offer'
        : listing.route?.type === 'broker-brief'
          ? 'Contact the seller'
          : 'View listing details';
  return `<li><div><h3><a href="${e(listing.urls.listing)}">${e(listing.domain)}</a></h3>${listing.description ? `<p>${e(listing.description)}</p>` : ''}</div>
  <div><p class="catalog-price">${
    price
      ? `${e(price.currency)} ${e(price.amount)}`
      : listing.priceStatus === 'needs-reconfirmation'
        ? 'Price needs reconfirmation'
        : 'Price on request'
  }</p>${price ? `<p class="note">Seller confirmed <time datetime="${e(listing.lastVerified)}">${e(listing.lastVerified.slice(0, 10))}</time></p>` : ''}
  <p class="note">${terms}</p></div></li>`;
}

export function browserCatalog(
  filters: Filters = {},
  results?: Results,
  problem = '',
) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) {
    if (value) params.set(name, value);
  }
  const filtered = params.size > 0;
  if (results?.nextCursor) params.set('cursor', results.nextCursor);
  const resultsHtml = results
    ? `<section aria-labelledby="catalog-results"><h2 id="catalog-results">Published listings</h2>
       ${results.partial ? '<p role="status" class="notice">Some listings could not be checked. Try again for the full results.</p>' : ''}
       ${results.listings.length ? `<ul class="catalog-results">${results.listings.map(resultRow).join('')}</ul>` : results.nextCursor ? '<p>No matches on this page. More listings are available.</p>' : results.partial ? '' : filtered ? '<p>No matching listings. Try a different name or remove a price filter.</p>' : '<p>No listings are currently published.</p>'}
       ${results.nextCursor ? `<a class="button" href="${e(browserCatalogPath + '?' + params)}">Next page →</a>` : ''}
       </section>`
    : '';
  return page(
    'Browse domains',
    `<style>${styles}</style><section class="catalog"><h1>Browse domains</h1>
    <p>Search published listings by name or keyword. Open a listing for the seller’s contact or purchase options.</p>
    <form action="${browserCatalogPath}" method="get" aria-label="Search published listings">
    <div class="catalog-filters">
    <label>Name or keyword<input name="q" type="search" value="${e(filters.q ?? '')}" maxlength="120"></label>
    <label>Currency<select name="currency"><option value="">Any currency</option>${Object.keys(
      CURRENCIES,
    )
      .sort()
      .map(
        (code) =>
          `<option${code === filters.currency ? ' selected' : ''}>${e(code)}</option>`,
      )
      .join('')}</select></label>
    <label>Minimum price<input name="minPrice" inputmode="decimal" maxlength="17" value="${e(filters.minPrice ?? '')}" aria-describedby="catalog-prices"></label>
    <label>Maximum price<input name="maxPrice" inputmode="decimal" maxlength="17" value="${e(filters.maxPrice ?? '')}" aria-describedby="catalog-prices"></label>
    </div>
    <p class="note" id="catalog-prices">Currency and price filters only show listings with a current asking price.</p>
    ${problem ? `<p class="error" role="alert">${e(problem)}</p>` : ''}
    <div class="catalog-actions"><button>Search listings</button>${filtered ? `<a href="${browserCatalogPath}">Clear filters</a>` : ''}</div></form>
    ${resultsHtml}</section>`,
    undefined,
    { href: '/help', label: 'Buyer help →' },
  );
}
