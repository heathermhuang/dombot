import { currencyInfo } from '../shared/money';
import { RATE_CURRENCIES } from '../shared/currencies';
import {
  adminInventoryQuerySchema,
  adminInventorySchema,
  type AdminInventory,
} from '../shared/admin-inventory';
import { escapeHtml as e } from '../shared/html-escape';
import { readWorkspace } from './workspace-observation';
import { workspacePage } from './views';

export async function readHealth(
  env: HostedEnv,
  id: string,
  search: string,
  offset: number,
) {
  const body = adminInventoryQuerySchema.parse({
    q: search.slice(0, 120),
    offset,
    limit: 50,
    state: 'owned',
  });
  const { value } = await readWorkspace(
    env,
    id,
    'admin-inventory',
    (v) => adminInventorySchema.parse(v),
    { body, timeoutMs: 20000, attempts: 1 },
  );
  return value;
}
export function healthPage(
  id: string,
  data: AdminInventory | null,
  limitedPricing = false,
) {
  const base = '/w/' + encodeURIComponent(id) + '/';
  const link = (offset: number) =>
    '/account/health?offset=' +
    offset +
    '&amp;q=' +
    encodeURIComponent(data?.query.q ?? '');
  const list = data?.rows
    .map((row) => {
      const due = row.expiresAt;
      const date = (at: number) => new Date(at).toISOString().slice(0, 10);
      const expiry = !due
        ? 'Unknown'
        : date(due) +
          (due < Date.now()
            ? ' · Past saved date. Verify with registrar'
            : due < Date.now() + 30 * 86400000
              ? ' · Due within 30 days'
              : '');
      const amount =
        row.renewal && row.currency
          ? row.renewal + ' ' + row.currency
          : 'Unknown';
      return `<tr><td><a href="${base}#/?q=${encodeURIComponent(row.domain)}">${e(row.domain)}</a><br>${e(row.registrar || row.source)}${row.inventoryStale ? ' · Stale inventory' : ''}</td><td data-label="Saved expiry">${expiry}</td><td data-label="Renewal evidence">${e(amount)}${amount === 'Unknown' ? '<br><a href="' + base + '#/renewals">Review fee</a>' : '<br>' + e(row.priceSource) + (row.priceSource === row.priceAge ? '' : ' · ' + e(row.priceAge))}${row.quoteAt ? ' · ' + date(row.quoteAt) : ''}</td></tr>`;
    })
    .join('');
  const details = !data
    ? '<p role="status">Inventory unavailable. Try again shortly. No holdings have been changed.</p>'
    : !data.available &&
        (data.unobservedAccounts || data.failedAccounts || data.staleAccounts)
      ? '<p role="status">Your registrar inventory has not been confirmed. Check the connection before importing these names again.</p>'
      : data.owned === 0
        ? `<p>No owned domains are saved in this portfolio. If your last upload stopped before saving, select the original file or paste your list again. Check the preview before saving.</p><p><a class="button" href="/account/setup/import">Resume import</a> <a href="/account/setup/add-domain">Add one domain</a></p>`
        : `<p><strong>${data.owned} owned</strong> · ${data.priced} priced · ${data.unpriced} unpriced · ${data.stalePrices} stale prices</p>
 ${limitedPricing || data.unpriced || data.stalePrices ? `<aside class="notice"><strong>${limitedPricing ? 'Your registrar could not quote every renewal.' : 'Some renewal fees need review.'}</strong> Last known fees retain their dates. Unknown fees are excluded from totals. <a href="${base}#/renewals">Review renewal records</a> for individual price checks, or <a href="/account/renewal-capture">add an itemized receipt or dashboard observation</a>.</aside>` : ''}
 <p>Registrar accounts with errors ${data.failedAccounts} · Stale ${data.staleAccounts} · Unobserved ${data.unobservedAccounts}</p>
 <p>Saved estimates by currency · ${data.totals.map((t) => e(t.amount + ' ' + t.currency) + ' (' + t.domains + ' names)').join(' · ') || 'No totals available'}</p>
 <p>Confirm past dates and stale prices in your registrar account. Registry dates alone cannot confirm payment. Estimates and past payments can differ from the next bill.</p>
 <details data-compare><summary>Compare two renewal offers</summary><p>Use confirmed quotes for the same domain, currency and period, including any premium charges and taxes. Include transfer fees only once. Entries stay on this page.</p>
 <label>Currency<select>${RATE_CURRENCIES.map((code) => '<option data-places="' + currencyInfo(code)!.decimals + '"' + (code === 'USD' ? ' selected' : '') + '>' + code + '</option>').join('')}</select></label>
 <label>Current total<input inputmode="decimal" autocomplete="off"></label>
 <label>Alternative total<input inputmode="decimal" autocomplete="off"></label>
 <label>Other switching fees<input inputmode="decimal" autocomplete="off" value="0"></label>
 <label class="check"><input type="checkbox">I checked the full costs, matching terms and any transfer restrictions.</label>
 <button type="button">Compare costs</button><p><output aria-live="polite"></output></p></details><script type="module" src="/auth/compare-costs.js"></script>
 <form action="/account/health" method="get"><label>Find a domain<input type="search" name="q" maxlength="120" value="${e(data.query.q)}"></label><button type="submit">Search</button></form>
 <p>${data.matched} matching ${data.matched === 1 ? 'domain' : 'domains'}</p><div style="overflow:auto"><table><thead><tr><th>Domain</th><th>Saved expiry</th><th>Renewal evidence</th></tr></thead><tbody>${list}</tbody></table></div>
 <p>${data.query.offset ? '<a href="' + link(Math.max(0, data.query.offset - 50)) + '">Previous</a>' : ''} ${data.matched > data.query.offset + 50 ? '<a href="' + link(data.query.offset + 50) + '">Next</a>' : ''}</p>`;
  return workspacePage(
    'Portfolio health',
    `<style>.holdings{margin:32px auto;max-width:980px;padding:0 18px}.holdings details{padding:16px 0;border-block:1px solid var(--line)}.holdings summary{cursor:pointer;font-weight:650}.holdings details label{max-width:400px}.holdings details select{margin-left:10px;padding:9px;font:inherit}.holdings table{border-collapse:collapse;width:100%}.holdings th,.holdings td{padding:12px 8px;text-align:left;border-bottom:1px solid var(--line);overflow-wrap:anywhere}.holdings nav{display:flex;gap:12px 20px;flex-wrap:wrap;margin-bottom:24px}.holdings nav a{padding:8px 0}@media(max-width:620px){.holdings table,.holdings tbody,.holdings tr,.holdings td{display:block}.holdings thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}.holdings tr{padding:10px 0;border-bottom:1px solid var(--line)}.holdings td{border:0;padding:5px 0}.holdings td:first-child a{font-weight:650}.holdings td[data-label]::before{content:attr(data-label);display:block;font-size:13px;font-weight:600}} </style><section class="holdings"><h1>Portfolio health</h1><nav><a href="${base}#/renewals">Review renewals</a><a href="${base}#/settings?tab=registrars">Manage connections</a><a href="${base}#/settings?tab=notifications">Weekly overview and reminders</a><a href="/account/setup/import">Import domains</a></nav>${details}</section>`,
    id,
    'setup',
  );
}
