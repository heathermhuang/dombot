# Production Dynadot sync monitoring

The gateway's existing two-minute Cloudflare cron reads an indexed, encrypted diagnostics document from up to 25 enabled, occupied portfolios per run. It never starts registrar requests. At 39 enabled portfolios a fleet cycle is approximately four minutes; the admin page computes the current estimate. Check `/admin/sync-monitor` for actual coverage and the last completed collector run. A stopped cron cannot email about its own outage; stale coverage is shown in the dashboard.

From engine `1.5.2-hosted.14`, the common Dynadot inventory-sync path records completed browser/manual, MCP and scheduled attempts. Each event includes an immutable attempt ID, monotonic sequence, account ID, start/completion time, duration, last successful sync, domain count, trigger, route class, allowlisted failure category, numeric HTTP status when available, engine version and exact source hash. Raw messages, provider responses, credentials, URLs, account labels and domain names are never recorded. Unknown causes remain `unknown`; classification is evidence, not a definitive root-cause claim. A process terminated before recording its outcome is outside completed-attempt coverage.

A local, non-cache namespace survives cache clearing and data imports. A single encrypted document atomically pairs its revision and up to 200 attempts for 30 days. Collection archives attempts in the control database for 30 days. It detects retention gaps or sequence resets instead of treating lost diagnostics as healthy. A successful retry cannot erase the preceding failure.

## Incident and email policy

`SYNC_MONITOR_ENABLED=true` enables collection and dispatch. The production recipient is `heathermhuang@gmail.com`; sending additionally requires that address to resolve to an enabled account in `ADMIN_USER_IDS`. The existing verified transactional `EMAIL` binding sends from `accounts@mail.domains.domains`. Authentication-email quotas and customer settings are unchanged. Other deployments default to disabled.

A new actual Dynadot sync failure or a changed failure cause creates an email-eligible alert. Identical continuing failures retain every attempt without repeat incident alerts. Successful recovery, monitoring availability and retention gaps remain dashboard-only. This also applies to health/recovery notices queued under the earlier policy: they never drain into email after the fix. Previously unseen failures remain recorded even when recovery occurred before the next poll.

Incident identity uses the failure category, HTTP status and route class. Engine versions and source hashes remain diagnostic evidence, but a deployment alone does not reopen an incident. The collector also recognizes the older fingerprints that included build identity, without resetting the incident or failure count.

A leased collector, atomic fleet-wide email reservation and transactionally claimed outbox group up to 50 failure alerts into **one email at most every 30 minutes**, including concurrent collectors and ambiguous-send retries. The email shows the latest failure time and counts by category. Full incident records are available in the sync monitor. New failures during the cooldown wait for the next digest. Provider acceptance and message IDs are retained for every included alert. An uncertain send can be retried up to three times under the same 30-minute cooldown; duplicates remain possible after ambiguous acceptance. Exhausted uncertain alerts remain visible for follow-up. Sent alerts and dashboard-only notices expire after 30 days; outstanding actual-failure emails remain queued.

Observer failures retain a classified stage, duration, numeric HTTP status when available and timestamps. Raw exception text is excluded. Historical availability notices from before this fix did not retain the detailed observation cause; it cannot be reconstructed from those notices alone.

## Access, verification and rollback

The dashboard uses the existing sole-admin allowlist and five-minute fresh authentication, with audited views and no-store responses. Diagnostics endpoints require signed private gateway proof with no owner, sales or MCP delegation. Browser traffic cannot reach platform-internal endpoints.

Regression checks cover real inventory-sync recording and all triggers, failure followed by recovery before polling, repeated-cause suppression, changed causes, sequence retention/gaps, corrupt ciphertext, concurrent delivery claims, bounded uncertain retries, fleet-wide cooldown, outage fan-out suppression, disabled monitoring and non-admin access. For production acceptance, enqueue one explicitly labelled synthetic test alert in the control outbox, observe ordinary cron delivery and verify the expected mailbox receipt. Do not break a real registrar or occupy its outgoing-IP queue to test alerts.

To stop collection and sending, set only `SYNC_MONITOR_ENABLED=false`, preserving all other gateway bindings. The additive control tables and encrypted diagnostics can remain for investigation. Reverting engine code stops new capture without changing credentials, portfolio cache or existing diagnostic records.

## Inventory coverage across registrars

The scheduled refresh selects each enabled registrar account using its own last successful inventory observation. A targeted ownership check cannot move another account’s deadline. A transient failure keeps the previous inventory and backs off from five minutes to six hours. Authentication failures wait a day. Dynadot recovery and provider cooldowns retain their own admission rules.

The signed monitor also reads account and inventory records by namespace. It checks for the presence of saved credentials without returning their values. Only counts and the oldest successful observation are returned alongside the existing Dynadot diagnostics. Disabled accounts and disabled schedules are excluded. A failed probe is unknown. The private dashboard shows overdue accounts separately from successful probes.

For a daily schedule the private operations queue reports warnings after 26 hours and critical incidents after 36 hours. A stale account with a cached domain expiry within seven days or already past, or repeated sync failures, also raises an incident. The alert counts registrar accounts. Ordinary delay counts remain in the dashboard and do not repeat an open expiry, critical delay or repeated failure alert. Telegram identifies observation failures and recoveries as monitoring notices for the affected portfolio. The separate provisioner cron watches the collector checkpoint and enqueues an alert after 12 minutes without progress. Bind its optional OPS_TELEGRAM_QUEUE producer to the same private operations queue as the gateway. It needs no Telegram token. The queue consumer still requires a private chat receipt. The watchdog depends on the control database, queue and consumer remaining available.

An unsupported renewal API quote remains recorded with its cause. It is counted separately from failed reads. The saved price keeps its original observation date, and portal observations still need a signed-in operator session.

During a partial restart after a maintenance hold, set `RENEWAL_PRICING_WORKSPACES` to a JSON array of the workspace UUIDs approved for scheduled renewal pricing. The existing `RENEWAL_PRICING_ENABLED` switch must also be on. An empty array keeps the runner idle. Omitting the allowlist restores fleet-wide selection under the normal eligibility rules. The scope applies to enrollment and existing continuation checkpoints.

For a custom fixed-IP proxy, track the subscription expiry separately from domain
expiry and review renewal notices before the lease ends. Verify a replacement with
the existing proxy test and confirm its outgoing IP is allowed by the registrar
before changing the shared profile. Keep the prior cached inventory until each
normal scheduled sync succeeds. An HTTP 407 from the custom proxy requires a valid
proxy connection, and the gateway's schedule watch cannot repair that connection.
