# Private Dynadot renewal observations

Dynadot inventory can succeed when an account cannot use the classic quote command and REST rejects an extension. The TLD price does not identify a premium renewal. A scheduled operator may read the authenticated Manage Domains table for the opted-in portfolio. Do not copy a portal cookie, password, API key or verification code to the Worker. Never use a renewal operation to test prices.

## Enrollment and collection

Set the tenant-only plaintext binding `DYNADOT_PORTAL_SCOPE` to the lowercase SHA-256 of UTF-8 `JSON.stringify([workspaceId,accountId,pricingCapabilityFingerprint,sortedNames])`. Obtain the fingerprint from the same tenant's encrypted Dynadot capability record. Keep the selection and captured data in private operator custody. No global or default enrollment exists. The signed scope accepts one to fifty distinct holdings per batch. The enrollment must match the exact set. Portal dates use Singapore time. Review enrollment again if a connection or selected holding changes.

The operator browser job is optional and can be paused. The server independently checks API support twice daily. This privileged legacy importer requires an unambiguous annual USD quote. Customers use [reviewed suggestions](renewal-pricing-sources.md) for any registrar. Use an authenticated browser to read the USD selection, the one-year Renewal Cost tooltip and the visible domain, expiration and renewal cell for each selected holding. A missing session, challenge, incomplete table, unexpected currency, term or changed ownership should stop the update and alert the operator. Verify the table again after signing back in. The schedule needs the operator's machine, a valid registrar session and Cloudflare access.

## Delivery and verification

Use the private dispatch namespace. Sign a POST to `/platform-internal/dynadot-portal` with the tenant gateway proof and a null owner, without Sales or MCP delegation. Use the `portalBatch` schema and the actual read time in UTC milliseconds. Allow up to one hour for transport and local approval delays. The quote age always starts when the portal was read. Reject future, expired and replayed observations. The coordinator honors maintenance pauses, automatic sync and account enablement. It checks the enrollment digest, current inventory and expiry, then replaces encrypted portal observations together in one conditional statement. A concurrent change or replay cannot advance a previous timestamp.

Read back `getPortfolioPricing` and check each source, currency, timestamp and amount. After an ambiguous result read the current records before considering any new submission. Never restamp an old capture. Manual overrides and API quotes retain priority. An unavailable native quote remains in the API diagnostic count even when current portal coverage is complete. Cache clearing can remove portal data, which the next successful collection replenishes.

To stop, disable the operator schedule and remove the enrollment binding. The existing reader keeps the last observations with their original age. No schema, billing or registrar change is needed.
