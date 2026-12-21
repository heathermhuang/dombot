# Renewal quote sources and background recovery

Dynadot keeps working exact classic price-only quotes. If that API rejects a key, the adapter remembers the rejection for one hour and uses the single-domain REST search. That endpoint can return per-name renewal prices for unavailable names; `bulk_search` omits them. Only an explicitly supported annual term is accepted; a two-year .ai renewal is annualized. Responses for a different domain and malformed prices are rejected. REST-unsupported extensions are remembered for one hour so an incompatible key or extension is not probed once for every holding. The host transport persists explicit rejection evidence for at most 24 hours using account, API-key and selected-route fingerprints (never credential values), so cold workers do not repeat failed probes. Saving credentials clears that evidence; key or route changes cannot inherit it. Cached negatives apply only to non-billable pricing reads.

Changing lookup strategy requeues the previous strategy's failed names once. Their failure records, saved quotes, retry state and actual cooldown remain until successful reads replace them. Pending retries are not counted twice as final failures. Repeated HTTP 429s retain the current domain and the rest of the queue; after three fast rejections, recovery pauses for at least 30 minutes (or the longer provider Retry-After). Shared/local cooldowns do not consume the short-retry count. The existing 15 pricing steps and 20 provider refresh requests per ten minutes, shared Dynadot lane, credentials and selected routes are unchanged.

A verified registrar-portal observation can be retained in the encrypted, account-scoped `registrar-portal-quotes` cache. The record has `renewal`, `currency` and `observedAt`; the importer must first verify the exact held name, authenticated account, annual term and displayed currency. These records are local, excluded from exports, and cleared with caches. They are cleared when the account identity is reset or removed. They do not create or replace manual prices. Manual overrides and API quotes retain priority.

Portal observations resolve with source `portal` and the original `observedAt` timestamp. The UI identifies a registrar portal snapshot, MCP retains the source and date, and the admin observer ages it from that date. This supplies a truthful last-known estimate when a registrar's API cannot yet quote the held domain; it does not qualify as an automatic API refresh. Keep captured evidence and import receipts private, and never relabel a portal observation as `api`.

An old engine ignores the separate portal namespace during rollback, and no permanent user override needs to be removed. Verify the rolled-out engine and source, actual provider continuation and the consumer's price provenance separately.

## Opted-in Dynadot checks

An opted-in hosted portfolio can recheck its seven saved annual USD portal quotes through the existing central pricing scheduler. DYNADOT_PORTAL_SCOPE must match the immutable workspace, registrar account, API key and managed route fingerprint, and sorted name set. All seven names must still be held, unexpired and backed by recent inventory. Removing the binding disables the check. Losing the enrollment or clearing the saved observations requires review.

The worker uses signed, read-only REST search. It never submits a renewal. Every step uses the existing central pricing budget and shared Dynadot queue. An explicit unsupported-extension response stops further searches for that extension for twelve hours. No timestamp or price is refreshed by an unsuccessful request. A matching domain, taken status, USD currency and one-year term are required before writing an API observation. Manual prices keep precedence. Provider errors back off independently of the last successful observation.

The existing private operations queue reports failed checks, unsupported extensions, portal estimates at 30 days, overdue verification at 90 days, upcoming expiry within 30 days with a week-old observation, recovery and verified price changes. Change details are encrypted at rest. No browser session or model is required for these checks. Coverage depends on Dynadot returning an exact renewal quote. An unsupported result never establishes a new price.

## Renewal records and independent checks

Open **Renewals → Renewal records** to record the original date, currency and one-year cost of a payment, upcoming notice, saved dashboard price or independent estimate. Choose the correct account when the same name appears more than once. A live price check does not place an order. A past payment answers what the customer paid on a particular date. Final fees, promotions, add-ons, taxes and future rates may differ.

Manual amounts and current per-name quotes keep priority. A valid upcoming notice can supersede an older quote until its deadline or a later payment. The newer of dated per-name observations and historical payments is retained for planning. Only explicit estimates and eligible standard rates fill the remaining gaps. Different currencies or a difference of at least 5% or ten currency units, whichever comes first, trigger review in Renewals. Price changes also appear on the domain row and in applicable existing reminders. An unknown price is excluded from totals.

Paste itemized text or normalized rows such as `renewal, example.com, 1, USD, 18.95`. The parser recognizes one-year Dynadot and Namecheap renewal lines and single-name Dynadot notices. It never divides a multi-name total between holdings. Review the original date, denomination and service before saving. Use individual entry for other formats. The hosted private forwarding address is optional. Mail possession permits suggestions only, and disabling the address invalidates the token. Accepted amounts and dates travel with format 21 backups. Message bodies, address tokens, pending suggestions and consent to send names to external services do not.

Independent comparisons are opt-in per holding. When enabled, the checker submits the name to Cheapest Domains, then reads the same registrar's USD extension rate only if the name is classified as standard. Samples, mismatched providers, unknown premium status and expired catalog data cannot supply an independent price. A premium flag blocks a generic extension price. Scheduled comparisons are limited to two due names per maintenance pass, up to 50 enabled per portfolio. An unavailable external service does not overwrite verified registrar data. The customer can stop a check at any time.

## Browser and mail suggestions for all portfolios

Use Renewals → Renewal records to create a revocable private address. The same address can receive forwarded itemized mail and browser suggestions. Disabling it revokes both paths. Never put the address in a public URL, analytics, or a support ticket. Anyone holding it can propose amounts for review. Matching uses current holdings and the owner chooses the correct account for duplicate names. No pending submission changes a budget.

The private inbox accepts supported receipt formats and these single-line forms in mail or pasted text.

```text
Renewal paid: example.com | 1 year | USD 18.95
Renewal notice: example.com | 1 year | USD 20.00 | due 2027-01-21
Renewal price change: example.com | 1 year | USD 21.00
```

Use actual dates, a supported ISO currency and the original term. A price change without a deadline is an estimate. A notice needs a valid upcoming deadline within 120 days. Forwarding can change message dates, so review the date. For unsupported formats, missing fees, multi-year terms, and combined totals without itemization, use the registrar’s own records. Forwarding rules are optional and stay in the customer’s mailbox. Never forward account login or password-reset mail.

### Optional Chromium extension

From /account/renewal-capture download the unpacked-extension ZIP, which is built from hosted/renewal-capture. Extract and use Load unpacked in Chrome’s extensions page. On a trusted registrar’s HTTPS domain list open the popup. Enter the address, up to 100 exact ASCII names, the ISO currency and the table’s domain and annual renewal column labels. Verify the term and grant access to this site. One configuration is kept per origin in local extension storage. Chrome grants site permission at origin scope. The registered script is restricted to the configured path and top frame, and checks the actual path again before extraction.

The helper watches rendered table rows on visits. It never opens a registrar page, reads passwords or cookies, modifies the cart or invokes an order. It needs visible text with an exact domain and an unambiguous fee. The default headings correspond to Dynadot Manage Domains. Dynadot .ai two-year fees are ignored. Other layouts require matching labels and explicit confirmation of an annual term. Incompatible tables, offscreen pagination, hidden tabs, unsupported denominations and mixed terms should be handled via itemized mail or manual input. An unobserved price keeps its original date.

The helper sends matching items to POST /api/renewal-capture without a session cookie. The server accepts at most 100 distinct names, five minutes of transport delay and a single annual period. A 202 response confirms receipt only. Open Renewals to check the holding, approve or dismiss the suggestion. Identical fees are suppressed locally for seven days. Changed amounts are proposed again. The same pending name, amount and currency are coalesced. The private inbox holds up to 100 pending items. Disconnect on the registrar site to clear that configuration and site access. Remove the extension to clear all local data.

### Provider qualification

Use only individually matched prices with known currency and duration. The Dynadot classic price-only capability and REST search remain subject to account and extension support. The [official MCP server](https://www.dynadot.com/domain/mcp) needs separate enablement and authentication. No authenticated MCP read of an owned premium fee has been qualified. Do not use an order or a generic extension rate to fill that gap. Other registrars retain their existing sync and quote capabilities. No other customer’s browser session or pricing evidence is reused.

Private operations alerts report changes of state for conflicts, upcoming verification and older observations without listing customers’ names or amounts. Independent third-party price checks still require opt-in for each holding. Portal freshness and inventory freshness are separate.

### Tian.hu

In a hosted portfolio, open Renewals, expand Renewal records, select the domain and account, and choose **Check with Tian.hu**. This enables a separate check for that holding. Existing Cheapest Domains selections do not grant permission to contact Tian.hu. Stop Tian.hu checks to remove its cached result. The two services share a limit of two scheduled requests per maintenance pass, with up to 50 selections per service. Refresh runs when automatic sync is enabled.

Only the gateway holds the encrypted Worker secret `TIANHU_API_KEY`. An authenticated portfolio sends the selected ASCII name through its existing gateway binding. The gateway calls [Tian.hu](https://api.tian.hu/mcp.html) with a single `domain_pricing` request. A positive classification prevents a generic extension rate from standing in for a premium renewal. If the services disagree, check with the registrar. The lookup time records retrieval, not the provider's price date.

Manual prices, individual registrar quotes and confirmed renewal records take priority. A Tian.hu USD renewal can fill a missing price for 24 hours as an external estimate. A standard estimate leaves an account-specific extension rate in place. Confirm the renewal term and total with the registrar. An expired premium estimate leaves the premium warning in place until a successful refresh or opt-out. The service cannot change a registrar quote, charge, or renew a domain. Checks and sharing choices stay out of backups.
