# Email and portfolio notifications

The primary experience is for an owner with 10–20 names. Portfolio size does not
change preferences automatically. Existing accounts are not enrolled in new
portfolio emails by a deployment, page view or import.

## What sends email

- Inquiry submission sends the buyer a confirmation. Owner alerts start after
  confirmation and continue for buyer messages. Owner replies still reach the
  buyer when owner inquiry alerts are disabled.
- Requested sign-in, identity confirmation, signup verification, recovery and
  replacement links retain their existing proof and expiry rules.
- Committed password changes/resets and passkey additions/removals create a
  security notice when the security feature is enabled. No failed-change notice
  is presented as a successful change.
- New manual/unknown-setting renewal reviews are grouped into a change-only weekly
  message, prepared on Monday after 09:00 in the saved timezone. Nothing new means
  no routine reminder. The optional overview is off by default and may repeat
  upcoming names when explicitly enabled.
- Unresolved near deadlines that cannot wait for the next weekly review use an
  urgent envelope. Confirmed provider evidence is required for provider-status
  claims. Currently the source adapter recognizes fresh recorded expiry statuses;
  an independent automatic-renewal failure feed is not assumed or fabricated.
- Healthy auto-renew settings do not trigger ordinary deadline reminders. They
  can appear in an explicitly enabled overview. Enabled is not proof of renewal.

Renewal candidates have a usable recorded review/expiry date within 30 days, or
specific trusted provider-status evidence, or a fresh registrar-held reported expiry date that has passed. Past reported expiry is a verification alert, not proof of renewal failure or restore eligibility. It alerts even with auto-renew on, is deduplicated for the cycle, respects owner decisions and is baselined after restore. Stale or manually imported dates do not create this urgent stage. A seven-day stage is distinct from the
initial review, but it is not a daily countdown. Same-stage events are deduplicated.
Routine and urgent work have separate admission: an urgent event does not wait
23 hours merely because a routine message was already sent that morning.

The email shows up to 20 affected names as stacked domain summaries. Each leads with the domain, registrar, labelled expiry date and next step, and includes the known registrar account, renewal setup, available estimates and stale or unverified date warnings. Expired-status and past-expiry recovery checks come first, including before the 20-row cutoff. Registrar links open the provider website for sign-in and manual action; they never submit a renewal. Recovery availability, fees and final deadlines require confirmation in the registrar account; ordinary renewal estimates are not presented as recovery prices. Older queued envelopes remain readable without inventing missing registrar or date provenance. The count covers the full qualified set. Missing prices
are not zero; TLD estimates can miss premium renewals. Missing/conflicting dates
remain review work in the app rather than definitive deadline claims. Links open
the current authenticated view; no historical reporting portal is required.

## Owner controls

Settings → Notifications offers inquiry alerts, renewal reminders, optional weekly
overview and an IANA timezone. New portfolio mail needs an explicit Save and an
email-verified account recipient. A passkey alone is not email verification.
Renewals opens a renewal and recovery action table showing registrar/account, date/status, estimates, observation time and the next step. It uses the same factual presentation as the email. Registrar links open the provider website for manual renewal or recovery checks. Refresh review reads cached inventory; sync Domains after a provider action to confirm the updated expiry. Mark handled, Let expire and Resume remain reminder-only controls.
These choices never renew a domain or change a registrar setting. Mark handled
dismisses the current stage; Let expire mutes ordinary deadlines for that cycle.

Unsubscribe links disable optional portfolio mail only. Scanner GETs do not change
preferences; explicit browser POST and RFC 8058 POST are idempotent. Authentication,
security and buyer replies remain independent. Token hashes expire after 90 days.

## Quality and delivery

All account, inquiry, renewal, security and operator messages share one shell:
HTML/text, full wordmark, system fonts, a 600px layout, mobile wrapping, descriptive
actions, complete links in the text version, support/privacy and appropriate preferences.
No open tracking or analytics redirects are added to private links.

Control migration 0025 adds consent, due checkpoints, attempt evidence and committed
security intents. Tenant migration 0011 adds the outbox and hashed event ledger.
Backup format 14 preserves owner decisions and preference drafts. Starting a restore pauses optional portfolio mail before the tenant operation; it
stays paused on failure or an uncertain outcome until preferences are reviewed.
Restore does not re-enroll sending, restore capabilities or replay pending mail. Deletion removes
selected-name choices and associated transient email content. Account deletion
cascades the new control records. Retention keeps diagnostic attempts for 30 days;
unknown attempts retain the evidence needed for reconciliation.

Atomic leases, final claims, preference/recipient checks and weekly reservations
prevent concurrent send duplication. Known-unsent quota deferral is not charged as
a provider attempt. Actual transient provider attempts stop after five failures.
Apply control migration `0030_notification_acknowledgements.sql` before rolling
out the gateway that reconciles notification outcomes. An acknowledgement
failure queues the saved outcome for exact replay inside the tenant. This
continues for an open workspace after opt-out or when sending is paused.
Ambiguous sends stay unknown.

Apply control migration `0031_sales_receipt_reconciliation.sql` before
rolling out the gateway that recovers Sales acceptance receipts. Tenant
engine `.150` keeps the exact claimed lease across expiry. The recovery
path needs that identity and the recorded provider acceptance. Earlier
attempts whose claim identity was already cleared remain unresolved.

Control migration `0032_sales_rate_limit_reconciliation.sql` extends
the receipt queue for explicit provider rate-limit rejections.
Tenant engine `.151` restores an eligible exact claim to the
one-hour retry queue. Revoked links stay suppressed and ambiguous
provider failures stay unknown.

Control migration `0033_sales_terminal_receipt_reconciliation.sql`
extends the queue to definitive provider suppression and rejection.
Tenant engine `.152` recovers these outcomes on the original claim
and preserves the terminal state.

Control migration `0034_sales_unsent_reconciliation.sql` records
gateway suppression separately from provider receipts. Tenant
engine `.153` reconciles that evidence against the original
claimed attempt. Older suppressed rows with empty receipts
remain unclassified.

Tenant engine `.154` reclaims expired Sales reservations
that never received a send claim. A new lease makes them
available for current admission checks. Claimed expiries
and historical unknown outcomes retain their recovery rules.

Apply tenant migration `0018_sales_claim_attempts.sql` before
rolling out engine `.155`. This version counts Sales attempts
at successful claim. Quota deferrals still wait for their
retry deadline. Let active `.155` reservations settle before
rolling back to an engine that charges attempts at lease issuance.

Optional sending needs explicit daily/monthly allowance and shared-campaign
headroom. Authentication, Sales and portfolio mail each reserve their required
quota buckets atomically, using the existing campaign and feature ledgers.
A denied reservation leaves every bucket intact. Admission reservations are conservative;
they are not a report of physical provider sends or inbox delivery.

Hourly maintenance expires both email quota ledgers and retains
live counters and the campaign lifetime allowance.

New flags default off in repository templates. Managed deployment must preserve
all current bindings, secrets, identities, credentials, publications and schedules.
Use the matched pinned engine/UI artifact, current release-preservation procedure
and trusted managed-import QA lease/cleanup runner. Notification due work and
historical choices do not restart registrar polling in an otherwise empty account.

Source/CI, managed adoption, provider acceptance and actual inbox/client rendering
are separate qualification outcomes. Do not infer Gmail/Outlook/Apple Mail receipts
from a local preview. Native checks require an unlocked computer. No independent
customer adoption or new provider capability follows from these changes.

## One-time portfolio setup reminder

New users can opt in on the email-verified signup form. Existing accounts can
request the same reminder in Account settings. The reminder becomes due 48 hours
after consent. It uses the verified account email and links through sign-in to
Add one domain and Import a CSV. Opening either page does not allocate a tenant.

The gateway checks portfolio inventory before attempting delivery. Pending
portfolios that have not requested setup are eligible without a tenant read.
Configured portfolios use their existing signed cached snapshot. Unavailable
reads and unconfirmed registrar syncs defer delivery. A recorded domain
suppresses the reminder. Closing accounts and trusted production QA leases are
excluded.

Migration 0035 stores one reminder per user. Opt-out takes effect before the
provider send starts. Claims prevent overlapping schedules from sending twice.
An ambiguous provider result is held without replay. The reminder shares the
existing optional-notification allowance and preserves authentication headroom.
