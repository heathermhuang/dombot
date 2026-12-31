# Domains.Domains agent listings

The [public domain readiness check](https://scan.domains.domains/) checks
whether agents can reach the homepage, read its public content, and find other
pages. With the baseline checks, the report shows DNS and HTTP observations,
homepage metadata, crawler and indexing signals, and published API, MCP and
A2A discovery documents. Service evidence shows what the site advertises.
The primary action carries the domain and repair into Domains.Domains setup
after sign-in. Sitemap downloads are available from the discovery setup step.

The [sale listing check](https://scan.domains.domains/listing-check) is a separate
listing utility linked from Sales. It compares the domain website, hosted
seller page, and RFC 10023 record.

- `GET /api/for-sale?domain=015.io` on the scanner returns DNS sale intent,
  contact routes, decimal asking prices, and DNS evidence.
- Technical clients can send `POST /api/scan` with an array of up to five domain
  names for the existing readiness-check response. The report checks public
  pages without submitting inquiries or offers.

In Sales, review and publish the name and its terms. The existing publication action makes eligible terms available to agents. Update an asking price in Sales and publish the reviewed revision to replace the price. The catalog reports the owner’s publication timestamp and withholds an asking price after 30 days or at the earlier source expiry.

- `/connect-agent` gives buyer setup instructions for Claude, ChatGPT, Cursor, Codex, Claude Code and Gemini CLI. Agents can also follow the public catalog and listing links directly.
- `/catalog` lets buyers search in a browser, filter by currency or price, see the seller’s confirmation date, and open the approved listing. It uses the same current-price and pagination rules as the API. Currency and price filters exclude listings that have no current asking price.
- `GET /api/agent` documents the public API and submission schema. `GET /api/agent/openapi.json` describes the anonymous search and price operations.
- `GET /api/agent/listings` searches seller-approved names by keyword, business concept, currency and price range. Follow `nextCursor` with the same filters. Search terms use full-text matching and a business vocabulary. A bounded scheduled job indexes public terms. Exact-name lookups and the prices in search results read the current eligible publication.
- `GET /api/agent/listings/{domain}` returns the current terms and buyer handoff. The public lander advertises this JSON and its discovery file. Request `Accept: text/markdown` on the listing URL, or read `/{domain}/llms.txt` on Domains.Domains and `/llms.txt` on an active managed sale hostname. These formats include the current price status and link directly to the browser handoff when one is available.
- `/listing.json` on a managed sale hostname retains `domain` and `listingUrl`. When the seller-approved terms for that revision are available, it adds price status, terms and `buyerHandoff`. Older tenant runtimes or mismatched revisions return `termsStatus: "unavailable"` with a link to the buyer page. The read-only browser tool uses the same document.
- `/mcp/catalog` supports stateless Streamable HTTP with the `domain_search` and `domain_price` tools. Use `domain_sale_signal` for a read-only lookup of a public DNS advertisement for one exact domain. The owner dashboard links to the seller’s public DNS verification. The owner’s separate authenticated MCP service retains its own access controls.
- `Account → Agent listings` shows readiness, recent catalog activity and transaction stages for that owner. Client names are self-reported. Linked sale evidence in the activity summary matches exact offer or brief receipts. Per-listing totals include all channels. Activity is retained for 30 days.

Names in `PUBLIC_LISTING_NOINDEX_DOMAINS` remain available at their direct qualification links and stay out of public catalog search and exact lookups across the browser, API and MCP.

An optional TXT record at `_mcp.<domain>` advertises the public MCP catalog. The seller dashboard supplies the record value and checks public DNS. The owner adds the record at their authoritative DNS provider. See [IETF discovery draft revision 10](https://datatracker.ietf.org/doc/draft-morrison-mcp-dns-discovery/10/).

The offer and broker-brief routes use the existing buyer challenge, email confirmation and Sales Inbox. On confirmation, the buyer opens the same private conversation the seller sees in the Sales Inbox. The link lasts seven days, survives listing withdrawal and seller replies, and can be revoked or renewed through the existing recovery flow. Retrying the confirmation returns the same active link. Older consumed confirmation emails retain their prior behavior. A broker brief includes the buyer’s budget and goes to the seller for review. A buy-now provider handoff opens the reviewed listing so a human can continue to the selected provider. Domains.Domains does not create a checkout session or collect payment through the catalog.

## Public scan limits

The public scanner keeps its four requests per IP per minute limit. All scanner
locations also reserve capacity in the existing `MARKET_BROWSER_DB` database.
In each UTC minute the service allows 600 units in total, six submitted names
per registrable domain, and 120 outbound probes per registrable domain.
Subdomains share a budget. Private public-suffix entries keep independent
tenants separate. Each submitted name and each outbound attempt costs one
unit, including every DNS query, redirect hop, linked page, hosted listing,
marketplace request and browser action. DNS queries count against the name
being resolved. Browser actions retain the provider allowlist and separate
36-attempt daily cap. The browser provider manages its own subresources.
The catalog's separate `domain_sale_signal` tool queries DNS once per request.
Its control database limits this tool to 600 attempts in ten minutes and
12 per registrable domain in that interval.

A scan returns HTTP 429 when capacity is exhausted and HTTP 503 when the shared
counter is unavailable. A rejected scan never reports missing website features
based on a withheld probe. Static pages and local sitemap downloads still work.
The scanner stores target hashes and counters only. The first reservation in a
new minute retires counters older than the preceding minute.

## Seller DNS setup

Domains → Public page actions, the listing editor, and the single-listing
publication receipt check public DNS when opened. Existing matching values need
no setup. For a supported connected provider, **Add for-sale DNS record** appends
one TXT value to the current authoritative zone. The seller can also copy DNS
instructions for an external provider.

Apply tenant migration `0019_for_sale_dns_attempts.sql` before qualifying writes.
Set the per-tenant `DOMBOT_FOR_SALE_DNS_PROVIDERS` binding to a JSON array of the
qualified providers, such as `["cloudflare","dynadot"]`. Unset or empty enables
read-only checks. Qualify each provider on an owner-authorized fixture by
verifying the native append, unrelated records and delegation, public DNS
readback, and reconciliation after a lost response. A pending submission
remains held until the exact record is observed. Do not clear that attempt to
retry a potentially outstanding change.

## Qualification and rollout

1. Apply control migration `0027_agent_catalog.sql` using the normal hosted migration process. Deploy the compatible hosted tenant wrapper to managed tenants and the future template. Use the Summit engine pin, which adds the new confirmation grant and can read existing tokens. The change uses the existing tenant schema and backup shape. Previous readers can open the issued thread grant while it is active. They resume their original reply-link rotation if rolled back.
2. Apply `hosted/marketplace-verification-migrations/0002_scan_budget.sql` to the existing scanner database before deploying `hosted/wrangler.agent-readiness.jsonc`. Verify the actual D1 binding at deploy time. The checked-in database ID is a placeholder. Retain the additive table and triggers through rollback. Keep outbound fetch on the public Internet path and verify the custom hostname, a submitted portfolio scan and the fix CTA.
3. In staging, turn on `AGENT_CATALOG_ENABLED` for the gateway. Turn it on for the managed lander edge where custom sale hostnames are supported, with its existing gateway service binding. Allow the bounded scheduled index to cover the intended published portfolio.
4. With a reviewed fixture, exercise anonymous search, price and MCP reads, discovery through the public and managed lander, re-published price, withdrawal, expired terms, buyer verification, and seller dashboard readback. Use an owner-authorized domain for a live DNS check. Capture the original deployment versions and live bindings before staging changes. Qualify real verification delivery to a controlled buyer inbox and exact-once seller notification. Capture the fresh Claude and ChatGPT tool transcripts with the buyer links redacted. Verify tenant and capability configuration before production activation. If rollout must be stopped, disable the catalog gate first and restore the previous Worker versions with their captured bindings. Leave the additive control migration in place and retain the Summit tenant engine where preservation of the initial link across replies is required.

For the Domain Summit Asia demo, connect an MCP client to `/mcp/catalog`, call `domain_search` using a business type represented in the approved demo portfolio, then call `domain_price` with a returned domain. The agent can show the current price, seller terms, confirmation date and human handoff without initiating a transaction.

For a real-mail staging rehearsal, set `AUTH_EMAIL_STAGING_ORIGIN` to the exact isolated `domains-*-qa-<8 hex>.<account>.workers.dev` origin. Keep public registration explicitly disabled and bind both mail senders to the approved recipient only. Sign in with the controlled seller mailbox to prove recipient ownership before enabling inquiry intake. Leave this staging-only option unset on production.

## Referral pilot

The optional pilot uses one verified partner. Apply control migration `0029_agent_referrals.sql` before setting `AGENT_REFERRAL_PARTNER_ID` and `AGENT_REFERRAL_PARTNER_NAME`. Set a dedicated bearer credential in `AGENT_REFERRAL_PARTNER_TOKEN` and a separate signing key in `AGENT_REFERRAL_SIGNING_KEY`. The feed is `GET /api/agent/referrals` and accepts the partner’s bearer credential. The feed supplies live prices and expiring buyer links for seller-approved offer listings. The partner receives no buyer data.

Owners choose **Share this revision** in **Account → Agent listings**. Opt-out revokes existing links. A price change requires the seller to opt in the newly published revision. Buyers submit and verify each offer through Sales. **Referred offers** links owners to the original Inbox case. An accepted referral is recorded before the buyer receives a successful response. Identical retries use the same Sales request key and attribution.

The pilot can run independently of checkout. Before enabling a real partner, test the partner credential, live price, revision change, withdrawal, opt-out, browser offer and matching verified Sales case in staging.

### Referral browser qualification

Install `playwright-core` in a temporary tool directory and set `DOMBOT_UI_QA_TOOLS` to its absolute path. Use `DOMBOT_UI_QA_CHROME` if Chrome is installed outside the default macOS path. Run `npx vitest run src/hosted/public-domain-routes.test.ts` for Chrome desktop and mobile against disposable Miniflare data and captured verification mail.

To run against isolated Summit staging, invoke `node scripts/referral-browser-qualification.mjs PRIVATE_FIXTURE_DRIVER EVIDENCE_JSON`. The private driver allocates one `referral-qa-<8 hex>.example` fixture, signs in the controlled seller, finds the verification email in the controlled buyer inbox, and checks the listing-wide case and referral counts. It must republish the planned price, withdraw through the scoped fixture, and independently confirm cleanup in `finally`, including if preparation fails. Set `DOMBOT_UI_QA_HEADFUL=1` to open the staging security check in a visible Chrome window. The driver and output stay private. Browser, feed, consent, replay and conversation checks are shared with the local run.

## Portfolio readiness rollout

Install control migrations `0039_portfolio_readiness.sql` and `0040_readiness_check_generations.sql`, then tenant migration
`0019_for_sale_dns_attempts.sql` before the compatible gateway and engine.
Portfolio rows batch private summaries. Opening a goal refreshes that domain.
The buyer preview reads the public catalog and opens the anonymous buyer route.
It checks the published revision and the inquiry form, or follows the reviewed
provider link without forwarding owner credentials. DNS readback is independent.

Preserve `global_fetch_strictly_public` on the gateway when uploading a release. Portfolio website checks need to reach the publicly routed Worker for a site in the same Cloudflare zone. Verify its homepage and a specific sitemap URL from the deployed owner flow.

Leave `READINESS_MONITORING_ENABLED` unset for the read-only rollout. Enable it on the gateway when the owner flows, cached observations and digest have passed qualification. Turning it off pauses scheduling and new enrollments while retaining owner opt-out.

Native sale TXT appends require a fresh owner session. Public DNS reads and manual setup use the ordinary owner session.

Start with both provider bindings empty. Qualify each deployed adapter on an
explicitly authorized test domain, checking the exact preview, one append,
preservation of existing records, public readback and a second click. Retain
uncertain attempts on rollback. Disable the affected tenant/provider binding
to return to manual setup.

Control views `readiness_handoff_metrics` and `readiness_fix_metrics` report
technical completion. Handoff cohorts mature seven days after setup starts.
The median covers completions in that window. A portfolio already observed
as verified at entry is excluded. DNS setup is grouped by manual, Cloudflare
and Dynadot paths. Website completion requires a fresh passing observation
for the check the owner started. The portfolio digest groups persistent
changes for owners who selected it. Buyer inquiries retain the existing
confirmation, identity and delivery flow.
