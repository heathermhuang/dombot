# Managed early-access operations

The gateway maps accounts to prequalified private tenant Workers. Existing accounts
retain static service bindings; new accounts use the dedicated Workers for Platforms
registry described in [workers-for-platforms.md](workers-for-platforms.md). The
32-binding limit applies to the legacy registry, not the platform signup pool.
A missing service/key fails closed. New keys use `EXTRA_GATEWAY_KEYS`, which cannot
replace an existing `GATEWAY_KEYS` entry. Provision and verify the Worker, distinct D1,
root key, gateway key, coordinator and private ingress before enabling its control row.

Use the live gateway configuration, not the public templates, for every deployment.
Keep the engine artifact and its web assets together. Capture owner-only D1 exports,
namespace/publication fingerprints and live binding/schedule/ingress snapshots first.
For the first coordinator rollout, pause the workspace gateway row and cron schedule,
allow existing operations to drain, deploy, verify, then restore its schedule and enable
row. Roll pilot tenants before the founder. Preserve keys, data, sessions and public URLs.

## Agent discovery

On the canonical gateway, `/auth.md` documents the owner-approved `portfolio:read`
claim flow for `/mcp`. Auth.md access tokens expire after one hour and can be
revoked in MCP settings. The root OAuth resource is a separate read-only MCP
address for clients that start discovery at the site origin. `/mcp` retains its
own resource identifier and existing permissions.

The Web Bot Auth directory appears when `WEB_BOT_AUTH_SIGNING_KEY` contains an
Ed25519 PKCS#8 PEM stored as a Worker secret. Keep an operator-controlled copy for
signed requests. Verify the configured identity with
`node --experimental-strip-types scripts/probe-web-bot-auth.mjs <private-key-file>`.

## Capacity and invitations

Public signup uses verified email and prequalified capacity; see
[passwordless-auth.md](passwordless-auth.md) and
[conference-operations.md](conference-operations.md). Count the eligible union of
configured legacy `PUBLIC_SIGNUP_IDS` and qualified, signup-enabled platform rows,
with no owner, invitation or closure reservation. All counted workspaces must be enabled.
Do not treat the legacy operator CLI status as the complete platform-pool count.
The commands below remain available for deliberate operator-issued invitations.
The operator uses the same Cloudflare authentication as Wrangler; no credentials
are committed in this repo.

Create a private JSON request containing `email`, then run:

```sh
node scripts/hosted-account.mjs invite --config <private-gateway.json> --request <private-request.json> --output <private-invite-receipt.json>
```

The command atomically reserves an enabled, configured unclaimed slot. The private
receipt contains the invitation URL, valid for 24 hours. Deliver it only to that customer
through the agreed channel. The CLI does not send mail. Do not paste links into logs,
issues or shared documents. It never prints usable links to stdout.

A timeout leaves a pending receipt. Reconcile that exact receipt before retrying:

```sh
node scripts/hosted-account.mjs reconcile --config <private-gateway.json> --output <private-invite-receipt.json>
```

Reusing an existing receipt does not issue another credential. A stale or conflicting
receipt requires inspection and a deliberate new issuance. Do not advertise immediate
onboarding when ready capacity is zero. QA workspaces must remain separately identified
and disabled after their controlled test; they are not customer capacity.

## Account recovery

The account page shows the signed-in email and workspace label. Customers can
sign out the current browser or all browser sessions without changing their
password. All-browser sign-out derives the affected user from the current
session, requires the service's own Origin, and deletes that user's stored
sessions before clearing the cookie. Login throttling never blocks current-browser
sign-out. Signing out everywhere and changing the password invalidate
both shared and workspace MCP access. Current-browser logout alone preserves it.
Password changes also revoke pending recovery links.

Sign-in errors preserve the validated local return path and email, never passwords.
Recovery password-validation errors retain the existing link so a customer can
correct a mismatch without requesting another one; the atomic one-use/expiry check
still applies when the corrected form is submitted.

With verified email delivery enabled, `/recover` sends a single-use recovery link
to the account's existing email address. The response does not reveal whether an
account exists or is disabled. Normal email sign-in is also available, subject to
the account's passkey requirements; password recovery does not remove a passkey.

If the customer cannot access that mailbox, use the support path. For manual
operator-assisted issuance, never send a link to a new address solely because
someone supplies an account email. Verify through an established trusted channel
or independently confirmed domain/registrar ownership and record the support
case. Never request their password, registrar API keys, recovery backup or MCP
bearer token.

After verification, create a private request with `email`, `identityVerified: true` and
`caseRef`, then run:

```sh
node scripts/hosted-account.mjs recovery --config <private-gateway.json> --request <private-request.json> --output <private-recovery-receipt.json>
```

The new link replaces any previous link for the account and expires in 15 minutes.
Only its hash is stored in D1. GET does not consume it. A successful POST consumes it
once and atomically changes the password and revokes all browser sessions. Concurrent
submissions cannot both succeed. Disabled workspaces cannot recover. The customer signs
in normally afterward. All paired agents must reconnect after recovery.

Reconcile an uncertain issuance using its receipt rather than generating another link.
Expired/used links return a recoverable error and a support contact. Test issuance,
expiry/reuse, session revocation and login only with controlled QA accounts.

## Recovery and release receipts

D1 exports and root keys form a recovery pair. Keep both in protected operator storage.
Restore a backup into a separately named QA database/Worker first; never overwrite a live
customer database as a drill. Compare semantic account/domain/draft/publication identity
and verify the restored private journey. Disable test routing afterward. A rollback must
retain the coordinator class/namespace and preserve current D1 data and secrets.

The current offer is free public early access using verified email and existing
qualified reserves. Paid signup, on-demand fleet provisioning, billing and
per-operation registrar spend approval are separate features, not implied by a
successful release or sync. Hostname cutover additionally
requires verified DNS/TLS, mail-record preservation and fresh OAuth resource pairing on
the new hostname.

## Restoring exports with large encrypted documents

A SQL export can contain a sealed cache/publication value larger than D1's SQL-text
limit. A plain SQL-file import can therefore fail even though the live value is valid.
Use the bounded restore tool with a dedicated database named
`domains-staging-restore-<drill-name>` and a private config binding that database as `DB`:

```sh
node scripts/hosted-backup.mjs --config <private-restore-config.json> --file <protected-tenant-export.sql> --receipt <protected-restore-receipt.json>
```

The tool parses the export in an isolated local SQLite memory database, disables
extension loading/filesystem attachment, and sends values as bound parameters with
bounded statement/parameter counts. It verifies target identity and exact table data.
It refuses any target row outside the selected backup and never deletes target data.
An uncertain result can be reconciled with the same source/target/receipt: matching
rows are retained, missing rows are inserted, and each completed table is checkpointed.
No credentials or document values are printed. Python 3 is required for local parsing.

After restoring the data, configure only the private drill Worker with the matching
backup encryption root, keep cron disabled, verify the authenticated inventory and
publication, then disable its routing and restore its original test bindings/keys.
Do not point this tool at a live customer database. Retain the backup, key and receipt
in protected operator storage.

## Free service limits and public access requests

The public `/signup` form starts the email link/code flow when public registration,
legal, email delivery and capacity gates are enabled. It allocates a prequalified
workspace only after verification and required legal acceptance. It does not
provision new infrastructure on demand. QA identities are never public capacity.

The earlier bounded access-request queue and operator invitation commands are
legacy fallback operations. Do not describe them as the active customer journey
while public registration is enabled. Keep the separate application campaign
budget and provider-wide email quota visible to the operator; neither reserves
the other's allowance. Do not reset campaign identifiers or counters to bypass
limits. See [conference-operations.md](conference-operations.md) for event checks.

Gateway allowances are 600 MCP POSTs per workspace and trusted source IP, and 3,000
authenticated API requests per workspace per ten minutes. Unauthenticated traffic from
another source cannot spend the owner's MCP allowance. Provider-refresh API requests
share 20 per ten minutes. Newly selected
auto-sync intervals must be disabled (`0`) or at least 60 minutes; existing settings are
preserved by deployment. These limits do not promise unlimited holdings, storage or provider
quota, and are not a guarantee against every denial-of-service attack.

Shared and workspace MCP clients require new consent for provider refresh
(`portfolio:sync`) and permitted management actions (`domains:write`). Existing
elevated grants are invalid. No connection can authorize standing registrar
charges. Use synthetic providers for qualification.

Protected `MCP_POLICIES` JSON maps immutable workspace IDs to `allowedTools` and
optional `accountIds`. Missing or malformed policy permits only `folder_list`,
`portfolio_query`, `domain_history`, `portfolio_alerts` and `registrar_list`.
An explicit list replaces that default. For example, the following policy
allows one workspace to query saved inventory and request a separate refresh.

```json
{
  "11111111-1111-4111-8111-111111111111": {
    "allowedTools": ["portfolio_query", "portfolio_sync"]
  }
}
```

Shared elevation also requires `SHARED_MCP_MANAGEMENT_ENABLED=true` and fresh
owner consent. A selected account restriction requires explicit `accountId` for a tool that
actually supports it, rejects portfolio-wide aggregation, and denies tools outside the
allowlist. An empty account list leaves the selected tools workspace-wide. Configuration
is operator-managed during early access, separate from revoking a paired client in Settings.
Never put tokens, passwords or registrar keys in this configuration.

## Closing and erasing a workspace

`/account/close` requires the current browser session, same-origin POST, current password
and the exact confirmation `CLOSE MY WORKSPACE`. It first pauses auto-sync and MCP through
the existing tenant coordinator so earlier work drains, then atomically disables the owning
workspace, records a closure with a 30-day retention deadline, and removes its browser and
recovery sessions. The gateway denies all subsequent private, MCP and published-collection
requests for that workspace. Other owners remain enabled. Registrar registrations, account
credentials at the provider, and domain settings are not changed.

Closure suspends access; it is not a claim of completed physical erasure. Support can recover
an accidental closure within retention using independently verified identity. The operator
reviews closure receipts, stops the tenant cron, and purges the retired Worker/D1 and matching
backup/key material only after the retention deadline and documented custody/recovery checks.
Keep a tombstone of the immutable ID and never return a retired slot to the invitation pool.
Do not promise automatic physical deletion until its durable job and off-device retention
process have been qualified. A failed pause leaves the account accessible for retry; an
uncertain control transaction must be reconciled before repeating it.

## Verified-email public account successor

See [public-registration.md](public-registration.md) before enabling self-service
signup or recovery email. The additive control migration 0004 records hashed
verification proofs, versioned legal acceptance and durable message budgets.
Existing invitation and operator-recovery procedures remain available. The public
form must advertise instant account creation only while all readiness gates are
complete; the earlier bounded request queue is the fallback.

### Authorization cutover and rollback

Pause OAuth issuance and authenticated traffic before switching readers. Apply
control migrations through 0048 and tenant migrations through 0020 to every
database, including idle tenants. Apply scanner migration 0002 to its dedicated
database. Check that no tenant MCP key starts with `token:`, `code:` or
`pending:`, and that no version-zero shared authorization or unrevoked
elevated grant remains. Keep the current consent version, generation and
renewal receipts through restores. Re-run the retirement checks on any
pre-cutover snapshot in isolation before reconnecting it.

An older reader may inspect data only in isolation with external traffic and
provider writes blocked. It cannot enforce the new consent rules. Keep public
traffic closed until gateway and tenant versions match, revocations have been
reconciled, and prior credentials and approvals fail closed. Do not re-enable
management or resume a pending renewal automatically.

Self-hosted operators must also pause OAuth and apply tenant migration 0020
before the scoped release. Existing clients must reconnect. Applying this
migration again after self-hosted pairing invalidates those new local tokens.
