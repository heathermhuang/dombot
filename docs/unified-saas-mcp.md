# Shared SaaS MCP endpoint

## Outcome and implementation plan

All SaaS customers connect to `https://domains.domains/mcp`, sign in through
the existing account flow, and approve access to their own portfolio. Desktop,
self-hosted, and existing `/w/<id>/mcp` connections remain supported.

1. Add gateway-owned OAuth discovery, client registration, PKCE authorization,
   consent, one-use codes, hashed access tokens, and revocation in the control DB.
2. Bind each grant to the signed-in user and immutable workspace. Offer only
   `portfolio:read` initially. Keep registrar credentials in the tenant.
3. Validate every incoming bearer token at the gateway. Route to its workspace
   with a request-bound, 30-second signed MCP delegation, with no owner authority.
   Recheck MCP enablement and the permitted tools inside the tenant engine.
4. Show the shared URL and both shared and legacy connections in MCP settings.
   Revoke shared connections at the gateway without exposing tokens to the UI.
5. Verify concurrent tenants, login continuation, consent CSRF/session binding,
   code replay, PKCE, resource binding, expiry, revocation, disabled/closed accounts,
   forged delegation, write denial and required reconnection for old grants.
6. Run project checks and CI, merge, migrate the control DB, roll out the pinned
   engine through pilots, deploy the gateway, and verify the live connection flow.

## Protocol and security contract

The canonical OAuth resource is the public origin plus `/mcp`. The gateway is
the authorization server and resource boundary. External tokens are opaque and
stored only as SHA-256 hashes. They are never forwarded into tenant Workers.
The tenant accepts only an authenticated gateway delegation for its own immutable
workspace and `/mcp`, limited to the scopes persisted after owner consent; it cannot authorize browser APIs.
Every request checks account enablement, grant expiry and revocation. Existing
The gateway signs the workspace tool allowlist for the tenant. Both the gateway and
the tenant restrict access to approved tools.

Authorization requires S256 PKCE, a registered redirect URI, explicit consent,
same-origin POST, and fresh account authentication. Consent is bound to the user
and browser session that viewed it. Codes expire after five minutes and can be
exchanged once. A client that registers for OAuth refresh can keep a newly approved
`portfolio:read` connection to the shared `/mcp` resource active. Its access token lasts
one hour, and use of its refresh token replaces both tokens and resets a 30-day
inactivity window. The owner can revoke the connection at any time. Reuse of a
consumed refresh token revokes the connection. Browser-granted connections without
OAuth refresh expire after 30 days, or seven days if they include management.
Portfolio sync and management permissions require a fresh connection on expiry.
Unused client
registrations and authorization requests expire and are pruned under rate limits.

Successful password recovery revokes all of that user's shared MCP grants and
deletes their pending authorizations, including issued codes, in the same D1
transaction as the password update and browser-session deletion. A concurrent
code exchange either commits first and its grant is revoked, or commits after
recovery and fails because its authorization no longer exists. Reconnect through
fresh sign-in and consent after recovery. Invalid, expired, disabled-account and
replayed recovery attempts do not revoke connections.
Changing the password, deleting a passkey, signing out everywhere or replacing
registrar credentials disconnects both shared and workspace agents. Signing out
of only the current browser preserves agents. Re-pair after any disconnection.
Self-hosted Workers enforce the same separate read, sync and write scopes.

Apply control migrations 0043 through 0048 in numerical order. Keep generation
and consent checks active through rollback. Older releases must stay isolated
from user traffic until these readers and the approval gate are restored.

The shared resource defaults to `portfolio:read` for cached data. Request
`portfolio:sync` separately to contact providers, including when a detail cache
miss could cause a live request. Management requires `domains:write`. Neither
permission can be added at token exchange. Managed MCP rejects standing
`domains:spend` permission and direct requests for operations requiring an
individual owner decision. This includes marketplace sync because a verified
pending listing can be submitted as a side effect.

Keep `SHARED_MCP_MANAGEMENT_ENABLED` off until all tenant readers understand the
signed allowlist. Enabling the flag alone grants no access. Set `MCP_POLICIES`
for each workspace requiring tools beyond the default cached read subset.
Users with older elevated grants must reconnect and review permissions.
Existing cached readers never acquire sync rights through migration.

## Shared OAuth capacity

Registration and agent identity share a rolling limit of 1,000 clients per ten
minutes across sources and a total limit of 10,000 clients. Anonymous requests
can use up to 4,000 unexpired authorization rows, including agent registrations.
Each client can have up to 20 anonymous pending requests. The final 1,000 rows
require a signed-in owner with an active grant matching the same client, workspace
and resource. Signed-in owners can request authorization 20 times per ten-minute
window. These limits supplement per-source limits. A full pool returns HTTP 429
with `slow_down`. Existing token exchange, revocation and MCP calls do not need
new authorization slots. Migration 0047 indexes admission and pruning queries.

## Migration and verification

Apply control migrations in order. Migration 0043 records consent versions and
0045 extends the canonical scope constraint while preserving old values. Keep
a compatible engine and gateway together. Disable elevated access during
rollback and do not restore a reader that accepts pre-policy elevated tokens.
The gateway advertises the shared URL and merges shared connections with
workspace-specific clients. Revocation takes effect on the next request.

Release evidence must identify the source commit, engine artifact, pilot and
fleet runtime versions, gateway deployment, and observed live OAuth/MCP results.
Do not infer runtime adoption from an upload or an outer Worker version header.

Workspace routes also cap anonymous registration at 50 and authorization at
100 requests per workspace per ten-minute window, across source addresses.
The workspace owner retains access under the existing per-source limit. Two
of ten pending slots protect clients with active grants. All clients still
require explicit owner approval to obtain a new grant.
