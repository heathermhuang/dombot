# Buyer help search pilot

`/help` and its three articles are public. `/sitemap-help.xml` is the complete search corpus. The Cloudflare crawler has a dedicated robots group with an exact allowlist. The existing general group still applies to other crawlers.

The hosted gateway can expose the dedicated Cloudflare AI Search instance at `/.well-known/search`. Its HTML discovery tags appear on the canonical homepage and help pages. Anonymous searches return sourced Markdown over `GET ?q=…` or `QUERY` with a `text/plain` body or an `application/json` body containing `q`. The public buyer catalog at `/mcp/catalog` and `/api/agent` supplies current eligible listings, prices and handoff URLs.

Queries support up to 1,024 UTF-8 bytes of decoded text. When search returns 429 or 503, the response links directly to `/help` so the buyer can continue.

## Configure and verify a release

1. Use the [hosted release workflow](hosted-operations.md) with the current live bindings and schedules. Publish the help routes with `AGENT_HELP_SEARCH_ENABLED` unset or false.
2. Create a separate private AI Search instance per environment, with the canonical origin as source, `sitemap` parse type, and `/sitemap-help.xml` as its one specific sitemap URL. Set exact include filters for the four hosted URLs, use `.buyer-help` for content extraction, and keep image ingestion, file summaries, query rewriting and standalone public endpoints disabled. Use hybrid retrieval. Compare the instance's items and first sync to the sitemap before enabling search.
3. Add the single-instance `AGENT_HELP_SEARCH` binding and set `AGENT_HELP_SEARCH_ENABLED` to `true` in the hosted gateway version. Preserve the other live bindings, assets and schedules. Only the canonical origin serves fallback discovery and search. Keep Cloudflare's zone-wide Search for Agents toggle off for this mode.
4. Discover the endpoint from `/` or `/help` without cookies. Run the following questions anonymously using GET and QUERY and verify the expected source appears in the top three. Then use `domain_search` to pick an eligible listing and `domain_price` to verify its price and published buyer URL. On staging, withdraw the synthetic publication and verify both tools stop returning it. Clean up the exact fixture.

| Question | Expected source |
| --- | --- |
| How do I find a domain for my business and filter results by currency or budget? | `/help/find-a-domain` |
| How can I verify the current asking price for a domain, and what if the price is stale? | `/help/confirm-asking-price` |
| How do I continue with the seller after I choose a listing? | `/help/continue-with-a-listing` |

To roll back search, deploy the qualified version with `AGENT_HELP_SEARCH_ENABLED` unset or false, or roll back to the saved help-only gateway version. Confirm discovery disappears, GET and QUERY return 404, and help, `/api/agent` and `/mcp/catalog` still respond. Pause the separate index if search is being suspended beyond the immediate rollback.

## First-week review

Each gateway admits at most 25 provider searches per UTC day through an atomic control-database counter. A production gateway can therefore admit up to 775 public queries per month. The account shares its included AI Search usage with other instances and environments. Cloudflare's [current pricing](https://developers.cloudflare.com/ai-search/platform/limits-pricing/) gives every account 1,000 semantic queries, 1,000 full-text queries, five million ingestion tokens and 10 GB-month of storage each month, with billing starting December 1, 2026.

Record baseline and daily query volume in the AI Search instance’s Metrics view and account-wide usage in Cloudflare billing. Compare against the cap and included account allowance. Check Workers Logs for `agent_help_search` status 503 and empty-result counts. Those events record status and result count without query text. Check `Retry-After` if a public probe returns 429. Recheck item scope and the three sample queries after the first sync, after the billing start, and at the seven-day review. If any URL leaves the allowlist, disable search immediately and inspect the most recent indexing job.
