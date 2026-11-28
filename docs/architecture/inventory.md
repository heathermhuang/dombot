# Technology and implementation inventory

The first pass used tracked JS and TS files from `c1846066`. An AST scan
grouped top-level functions that had the same name and printed body after
removing comments. Manual reads checked ownership, actual callers and input
semantics. The matching-body list is a bounded starting point. Renamed or
structurally different implementations and dynamic or generated sources need
domain-by-domain review.

## Confirmed matches and decisions

| Pattern                                          | Observed implementations                                                                                                                     | Disposition                                                                                                                                                                                         |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosted cookie selection and new-session duration | Gateway, notification preferences and hosted MCP read the same cookie. Password, email and passkey sign-in used separate seven-day literals. | Migrated to `account-session.ts`. The fresh-email path retains the previous session expiry.                                                                                                         |
| Delivery recipient verification                  | Sales delivery owned verification reads and hashing, email auth owned the write, and notification preferences depended on delivery.          | Migrated to `verified-recipient.ts`. Existing rows still use the same hash input.                                                                                                                   |
| Domain suffix extraction                         | Five duplicate lowercasing helpers plus case-preserving extraction in public workspace, sales and demo.                                      | Migrated to `src/shared/tlds.ts`. Pricing and CSV use the lowercase suffix. Exact display and comparison preserve stored case. Public-suffix and match-by-ending policies remain separate.          |
| Batch partition, `chunks`                        | Atom and Sedo wire clients, plus Afternic's equivalent partitioner.                                                                          | Migrated to the shared market wire primitives. Batch sizes, scheduling and provider call limits remain with their adapters.                                                                         |
| Provider wire coercion, `isRecord` and `str`     | Atom, Dynadot and Spaceship each implemented record and string helpers.                                                                      | Migrated to the shared market wire primitives. Provider response envelopes and error classification remain with their adapters.                                                                     |
| MCP response text                                | Two private tool registrars and the hosted catalog each encoded JSON text blocks.                                                            | Migrated to `src/shared/mcp-json.ts`. The private tools indent by two spaces and the hosted catalog uses compact JSON.                                                                              |
| Market write failure                             | Five providers, the write coordinator and demo assembled the same terminal-failure shape.                                                    | Migrated to `src/core/services/markets/write-result.ts`. Provider errors and observed listing state retain their existing semantics.                                                                |
| Tenant coordinator selector                      | Production tenant wrapper and tenant monitor fixture.                                                                                        | The independent fixture retains its setup for behavioral verification.                                                                                                                              |
| Hosted Cloudflare zone transport and credentials | Four zone callers and overlapping Sales and portfolio credential checks.                                                                     | The hosted zone transport owns wire requests. The credential owner supplies one validated pair to readiness and each caller. CI limits direct endpoint literals to the two hosted transport owners. |
| Bounded UTF-8 reads                              | Provider replies, public scan/referral streams, RDAP and DNSSEC evidence each decoded chunks and counted bytes.                              | Migrated to the shared byte-limited decoder. Feature code owns size limits and error classification.                                                                                                |
| Park.io strict CSV quotation                     | Qualified Active export and pilot qualification scan the same quote states before parsing.                                                   | Migrated to the shared strict quoting check. Each consumer retains its column, row and evidence rules.                                                                                              |

## Technology and runtime boundaries

| Concern                       | Implementations and owning contracts                                                                                                                                                                                                                                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application UI                | React, Zustand and Vite in `src/renderer/`; reusable controls and layout in `components/`. The same renderer reaches the desktop bridge, web API and demo through distinct clients. Hosted account pages compose server-rendered HTML separately from the tenant SPA.                                                              |
| HTTP, IPC and MCP             | Hono for Worker HTTP; Electron IPC through `src/preload.ts` and host handlers; MCP tool registration in the portable core with host-specific transports. Zod validates untrusted payloads. The shared request registry supplies desktop and browser names, and the typed Worker API table supplies handlers.                       |
| Storage and crypto            | Portable namespaces over `DocStore`, with desktop FS, D1 and memory adapters. Direct D1 stores handle transactional tenant workflows; the hosted control database holds cross-tenant authority. Worker Durable Objects serialize provisioning and coordinator work. Existing storage and key formats are compatibility boundaries. |
| Providers and public delivery | The pinned registrar SDK and market-specific wire clients define provider I/O. Hosted binding/RPC adapters handle mail, DNS and tenant services. The relay is a separately deployed fixed-destination Node service. Provider response, authorization and retry semantics differ.                                                   |
| Build and release             | Forge packages desktop; Vite builds web, demo and the static site; Wrangler bundles Worker entry points. Separate hosted auth dependencies supply WebAuthn and inbound mail parsing. The managed engine pairs its Worker, matching assets and provenance. Fixtures use Vitest and Miniflare, with relay tests using Node's runner. |

## Deviations that still need evidence

- The renderer HTTP client derives ordinary request names from the shared
  registry. Its local overrides and the hosted gateway's authorization and
  response decoration remain explicit at their entry points.
- The renderer projects inventory and merges cached detail in
  `portfolio-snapshot.ts`. `portfolio-detail.ts` owns paced reads and
  settlement rights. The store owns refresh timing, optimistic operations
  and action-specific state transitions. The bulk runner owns queued and
  claimed targets. The renderer projects those and independent single-write
  counts into row activity. Confirmed detail and optimistic row layers
  remain separate. Bulk and CSV decisions use confirmed inventory values.
- Renderer, public site and hosted pages have separate styling entry points.
  Trace shared typography and token values before consolidating authored
  styling. The versioned public font now has a shared asset response, and
  its hosted forwarding file has been removed.
- Account and tenant persistence use separate migration streams. Changes to
  backup formats, routing identities, provider retries, or trust boundaries
  require an explicit compatibility and staged verification plan.
- The AST guard covers local module dependencies. It does not trace
  cross-runtime HTTP calls, JSONC service bindings, SQL reads, or visual
  parity. Use source owners and contract suites to track those relationships.

## Follow-up scan

The second batch series identified three matching groups still present
in production source. The next provider pass consolidated all three and
also migrated Afternic's structurally equivalent partitioner. The earlier
tenant coordinator duplicate is in a test fixture. That production scan found zero same-name-and-body groups among top-level declarations with
printed bodies longer than 65 characters. Logic with different names,
structures or languages remains in the domain-by-domain review.

The desktop bridge was also bundled and executed against synthetic
Electron transport stubs. All 104 request wrappers use the named channel
and forward values in order. Fixed and variadic wrappers differ in their
handling of omitted and surplus arguments. The six event wrappers strip
the Electron event, pass their declared payload and unsubscribe the same
listener. The migrated preload matched that baseline in 936 calls and six
subscriptions. The shared desktop request registry now owns the channel
names and fixed or variadic argument policy.

## Registration evidence

Archive and both CSV entry points project the same cached registration
observation. Registration lookup separates the general observation cache
from direct registry evidence used to correct creation dates. Shared rules
own observation ordering and freshness. Malformed payloads leave the
requesting name unresolved within its batch.

## Portfolio membership

The shared inventory module owns the ordering and membership of synced,
imported and history-only rows. Direct name resolution uses the same
Archive row constructor. The browser, MCP and admin retain their consumer
specific projections. MCP adds current cached registration evidence beside
historical inventory. Admin ownership and freshness use the snapshot time.

## Portable byte and digest formats

Standard Base64, URL-safe Base64, lowercase hexadecimal and Web Crypto
SHA-256 have shared byte primitives. Token parsing, envelope framing,
input restrictions and provider signing messages remain with their
owning contracts. MCP S256 verification uses one digest comparison with
admission still at each endpoint.

The [sealed bundle module](../../src/shared/bundle-seal.mjs) owns the
passphrase envelope used by Settings export/import and the rotation
CLI's two on-disk recovery snapshots. Its portable native ESM entry
also works from Node without changing the project's TypeScript settings.

The [root-key module](../../src/shared/root-key.mjs) owns the Worker
root's binary derivation and the shared CLI/Worker generation handshake.
Worker key policy chooses purpose-specific labels and salts. Worker
retirement owns D1 lease state and validates requests at the HTTP boundary.

## Market request pacing

The [market limiter](../../src/core/markets/rate-limit.ts) owns per-key
budget, serial turns, cooldown and numeric Retry-After delays. Provider
adapters classify terminal and retryable outcomes. The hosted Dynadot
scheduler owns coordinated admission and its persisted cooldown across
isolates.

A serial turn covers response consumption and any resulting cooldown.
The Dynadot client classifies the provider envelope for both registrar
pacing and marketplace reads before a shared key admits the next request.

The market cooldown stores a deadline in the limiter clock's units.
The limiter validates the deadline and slices each wait to fit a host
timer. Provider defaults still originate at the individual call sites.

The [market retry runner](../../src/core/markets/request-retry.ts) owns
attempt accounting and exponential backoff. Atom, Dynadot and Spaceship
retain their one-shot write paths. Sedo and Afternic specify when their
provider protocols permit writes to be replayed.

The [Sedo error contract](../../src/core/markets/sedo/errors.ts) owns
the busy-fault set that permits a write retry. Sedo reads also use the
typed transport status.

The [market request transport](../../src/core/markets/request-transport.ts)
owns fetch and text-body failure classification for five adapters.
Adapters supply typed errors and retain wire parsing and provider status
rules. The transport feeds the retry runner through each adapter's
existing eligibility policy.

Dynadot and Spaceship classify a known unsuccessful HTTP response using
its received status and headers when its body is unreadable. The caller's
existing retry decision and limiter then govern the next attempt.

A Dynadot registrar linked to a market account enters that account's
limiter from the bounded registrar transport. The limiter holds one
local cooldown deadline for both caller paths. Standalone uses such as
lander DNS still use an independent transport queue.

The market transport also owns the common transient-status predicate and
the common REST code mapping. Provider classes supply additional retry
evidence and specialize status codes with provider-specific meanings.

The [bounded Dynadot decoder](../../src/shared/dynadot-response.ts) owns
the inventory response verdict and the registrar's response byte limit.
The SDK transport maps invalid responses to its typed error. The Worker
maps only accepted inventory to a successful recovery probe.

The [Dynadot recovery wire module](../../src/shared/dynadot-rate-limit.ts)
owns shared cooldown encoding, circuit header handling and the typed
status used by the Worker, SDK and admin readers. The scheduler remains
the source of durable circuit state.

The [Dynadot request descriptor](../../src/shared/dynadot-request.ts)
owns exact method and route recognition. The Worker projects it into
lease purpose, diagnostics store only the endpoint label, and the
registrar applies provider credential and capability checks.

The recovery wire module also identifies local and shared queue
cooldowns. Inventory and renewal pricing use the shared recognition
before recording an upstream failure or spending another retry attempt.

The [Dynadot circuit module](../../src/shared/dynadot-circuit.ts)
projects scheduler status into retained account recovery state. Inventory
sync, pricing and guarded rearm supply their own attempt counts. Admin
reads the same circuit disposition when explaining an account's hold.

Native Dynadot inventory scheduling and direct sync consult one hold
decision. Either the account retry time or the retained circuit deadline
can block dispatch. Scheduled recovery can pick due older records with an
open circuit even when cached inventory is still fresh.

The [self-hosted renewal lease](../../src/worker/renewal-pricing-lease.ts)
owns cross-isolate quote-step admission and fencing. The [D1 document
store](../../src/worker/storage/d1-doc-store.ts) validates that claim
in the same batch as each guarded write. The self-hosted browser
and cron step enter that scope. Managed pricing uses the workspace
coordinator.

Guarded renewal writes use the [D1 document store](../../src/worker/storage/d1-doc-store.ts)
snapshot and the quote lease's declared portfolio dependency. A write
compares exact persisted row values, including older document formats.
One account's newer inventory can invalidate its own quote result while
unrelated accounts keep their committed work.

A renewal outcome is a cross-namespace document batch for one account.
The portable [namespace store](../../src/core/storage/namespace.ts)
publishes the batch after its storage adapter commits. D1 and encrypted
storage preserve the transaction boundary. Regular single-row changes
retain their existing optimistic publication.

Renewal queue reconciliation recognizes fresh quote detail from the
current inventory snapshot. A legacy pending entry with that evidence
is removed as the job is reconstructed. Recorded failures keep their
existing retry semantics.

The [registrar credential service](../../src/core/services/credentials.ts)
owns normalization and ordering for both individual edits and the verified
account publication batch. On atomic stores, account and credential
visibility follows their shared durable commit.

The [self-hosted registrar publisher](../../src/worker/registrar-publication.ts)
uses the [D1 document store](../../src/worker/storage/d1-doc-store.ts)
collection snapshot to enforce verified connection admission across
isolates. The core owns displayed-label and credential identity rules.
The Worker retains the API argument and result contracts.

Self-hosted manual account creation and renaming use the same
[registrar publisher](../../src/worker/registrar-publication.ts) as
verified connections. The core account service applies its existing
label choice against the hydrated records.

First-sync tracking uses the [namespace update path](../../src/core/storage/namespace.ts)
to merge one account field. The [D1 adapter](../../src/worker/storage/d1-doc-store.ts)
owns row comparison and retry. The account service owns tombstone and
legacy default handling.

The [credential service](../../src/core/services/credentials.ts) validates
the connection version used by the provider pull. The [D1 document store](../../src/worker/storage/d1-doc-store.ts)
admits the inventory, incremental pricing job and cached date changes
against that version. The [inventory orchestration](../../src/core/services/registrars.ts)
supplies accepted results to the history owner.

Inline renewal prices and Name.com ownership observations reuse the
connection version captured for inventory. Their owning services prepare
the same cache records for direct or conditional publication. History
receives only completed observations admitted by that version, including
provider reads that produced no quote to write.

Registrar retirement reaches key partitions through the existing
namespace boundary. The account, credential, inventory, and pricing
services own their respective keys. Retirement removes cached inventory,
detail, prices and queued work selected from durable state. It retains
confirmed history and user-entered prices.

The account service owns admission for credential and proxy changes,
including migration of legacy proxy settings. D1 commits credential
revocation with the retirement record. The cleanup entry point can resume
after that record is durable.

Direct domain detail uses the same connection admission as inventory. The
document adapter checks both the credentials and the latest detail during a
merge. Public registry evidence keeps its separate history and freshness
contract.

The domain-operation dispatcher retains the connection used by a control
through confirmation and readback. Inventory and detail updates merge
into current rows while that connection is valid. The confirmed outcome
and domain history have their own persistence contract.

Credential replacement uses the account transaction for its cache handoff.
The account, cache and pricing services prepare writes for the same durable
commit. The prior credential row supplies the Namecheap continuity decision.

The market account service owns publication of registrar-backed market
links. It checks the credential version used for validation. Registrar
retirement discovers links from persisted rows. Market services prepare
their own cache partitions for the account's deletion transaction while
sales history stays with its owner.

Market linkage uses a durable collection predicate for its single-link
rule in addition to the registrar and market account version checks.

Full market sync and targeted listing refresh publish current caches
through the market observation boundary. Sales and their domain events
retain the history contract for responses already requested.

Market listing commands also use the market observation boundary for
their cache projection and follow-ups. The provider results retain their
own outcome contract.

Market bulk checkpoints retain an opaque version of the authorized market
connection. The credential owner and storage adapter derive the version;
the job runner binds each command to it before dispatch.

Market bulk execution also claims its pending slice in the job row before
dispatch. The same row owns cancellation, expiry recovery and outcome
settlement across Worker instances.

Registrar bulk now uses the same persisted claim owner, expiry and dispatch
check as market bulk. Its runner owns provider pacing, per-occurrence
settlement and session-only result data. The domain operation service
checks the claim after its asynchronous preflight, and domain history owns
confirmed operation facts even when a job receipt has already been recovered.

Registrar and market jobs capture authorized credential versions through the
storage fingerprint boundary. The registrar credential owner supplies the
storage condition and desktop session fallback. Registrar domain control
retains the client paired with that version through dispatch and readback.
The tenant store gives legacy unsealed rows a keyed fingerprint.

Registrar state owns the persisted disabled-account list and its account
membership rule. Registrar control uses the committed state to admit
provider requests. The settings toggle awaits the namespace merge before
invalidating local state and returning the portfolio. Inventory history
orders overlapping observations through the account tracking commit.

Registrar observations now use the enablement owner for inventory,
ownership follow-ups, and scheduled renewal quotes. The credential
condition and current account eligibility jointly control cache writes.
Self-hosted quote writes also keep their lease and inventory snapshot
guard in the same D1 transaction.

Direct held-name renewal quotes and MCP live estimates share registrar
observation admission. Pricing owns one precedence rule for hydrated
and committed estimates. Detail and portfolio cache owners supply the
committed rows when a live estimate loses admission.

Live detail, delegation fallback, and registrar-backed creation-date
recovery share the registrar observation. The document merge owner
checks the enabled account predicate together with credential and cache
versions while preserving concurrent quote data.

Direct registrar control reads are owned by the domain service.
The API and MCP use its readers for forwarding and transfer status,
and MCP DNSSEC shares the same captured connection. Forwarding
preflight and authorization codes use the same response check.

The registrar service owns the connection reader for domain controls,
registration quotes, MCP pricing and availability. The MCP transport
keeps input bounds and the registration quote owner keeps fee formatting.

The registrar service owns the paid sender for registration, transfer-in
and renewal. The cached connection keeps routing, scoped send admission
and pacing together. The registrar receipt is authoritative while
optional post-registration inventory refresh uses the captured connection.

DNS and contact tools delegate to the domain service for read
admission, guarded mutations and accepted history. Full replacement
and additive TXT reuse one DNS write path while keeping their distinct
input, history, and response contracts.

Live inventory and detail fallbacks delegate to the registrar service.
The read and mutation paths share the request scope and its per-send
admission. Domain listing keeps registrar metadata and registry date
qualification outside the MCP transport.

The registrar service owns saved and host-managed connection diagnostics.
The latter binds a temporary route to the saved account authority.
Candidate validation remains the pre-publication step of account connection.

Registrar connection authority includes the selected proxy assignment,
profile address and egress, or the captured host-managed route. The
account and proxy owners supply projected predicates for registrar
reads, queued writes and cache publication.

Market observations and candidate account publication use the shared
proxy snapshot. The connection owner supplies the adapter for market
sync and writes, an opaque version for queued work, and projected
route checks for dependent cache updates.

Direct live market reads share the observation owner. The capability
catalog supplies snapshot versus live statistics, direct write batch
size and appraisal availability without instantiating an adapter.
The Core API and MCP architecture check enforces the import boundary.

Explicit account proxy selections share the profile owner's persisted
check. The registrar and market account namespaces supply reference
detachments with their original field shapes. Worker removal checks
both collections and releases the profile in the same D1 transaction.
Desktop serializes writes for the affected profile.

The profile owner resolves and snapshots the physical proxy. The
registrar account owner adds persisted assignment authority for
operations retaining an existing route. Candidate and Optional
settings validation use the same route snapshot at publication.

Native Lander DNS adapters use the routed registrar authority for
credential, route and enabled-account admission, with one captured
connection per provider instance. Cloudflare retains native record
operations and Dynadot retains paced, signed requests. The job stores
intent and separately records observed progress.

Request admission follows the selected connection through origin pinning,
Dynadot pacing and asynchronous transport preparation. The Worker host
owns the final check inside the lease, and desktop owns it after body
preparation. Local rejections preserve their caller-specific types.

Registrar and market draft validation now use the same transport permit
as saved operations. A draft first connection checks its proposed route.
A saved market draft also checks the target metadata and linked credential
used to build the candidate adapter.

Saved registrar authority is checked jointly before SDK sends. Owner
helpers use the scoped read and mutation services for forwarding,
privacy and nameserver updates as well as paid operations.

The bulk runner supplies one durable claim projection to registrar and
market dispatch. The claim stays outside the post-response publication
condition so an already confirmed provider result can still be recorded.

Native DNS combines its saved registrar authority with a host-owned
D1 lease SELECT in the final transaction. Lander jobs retain ownership
of phase checks and intent, and the scoped Dynadot initialization
retains ownership of its lock and deadline.

Forward Lander dispatch includes an approved Sales draft and publication
projection. The Sales store owns the D1 listing predicate. The DNS
storage adapter combines it with the job lease and connection checks.
Restore continues to use the retained recovery record.

Automatic Lander publication supplies its active approval to the Sales
commit. The Lander job owns the evidence for its lease, phase and
digests. Sales owns review matching, publication and receipt storage.

The Worker SQLite clock expression is shared by publication, Lander and
inquiry admission. Sales, shop and parent publication guards determine
whether their persisted deadlines are active when the batch runs.

The Sales writer combines child listing evidence with the caller's
D1 reservation authority. Compound publication owns the exact parent
and dependency-generation predicates. Lander owns its job approval.

Lander uses the Worker SQLite clock for confirmation, lease selection,
lease issuance and durable item checkpoints. The step stores its ready
state, manifest digest and encrypted plan together.

The Lander worker owns discovery checkpoints through the same item
lease as execution. The work reader verifies that the observed
checkpoint is still available before returning its reference.

The tenant Lander checkpoint owns hosted work authority. The
gateway checks that authority and its own workspace lease before
hosting operations, and the tenant consumes hosted results only
through an exact checkpoint claim. The shared private wire schema
is imported by the gateway and tenant. Browser code uses the
existing review and connection models.

The hosted Sales hostname controller owns the revocation epoch,
tenant disable handoff and release of the previous Sales claim.
The account button, maintenance loop and Lander cleanup resume
that operation. The tenant remains the owner of its exact binding
epoch and the hosting adapter owns the retained provider resources.

The core deletion operation owns the list of domains removed.
Sales and notifications consume that result inside the Worker.
The hosted gateway narrows its control update to the matching
listing and hostname epochs through the tenant deletion receipt.

The hosted hostname claim owner commits the acknowledged Sales
revocation and eligible claim release together. Its acquisition
write also checks the current Sales registry generation. The
binding controller and domain deletion handoff use that owner.

Sales provider writes and tenant enablement use the same
current Sales registry and workspace rule as claim acquisition.
The dispatch check also requires the held claim when the claim
table is present. The Sales controller owns that handoff.

The Sales hostname controller owns a private creation intent
in the existing control plan. It retains the result boundary
through provider readback, while Lander owns its qualified
preparation intent for bindings assigned to a Lander connection.

Sales plan replacement uses the same retained provider evidence
as activation. Its D1 compare protects the provider ID and intent
through refresh. Lander and Portfolio respect unresolved Sales
creation independently of tenant routing status.

The Sales maintenance queue owns readback of detached unresolved
creates. It can bind a provider receipt to the exact retained
intent after the tenant listing is removed. The same predicate
also governs Portfolio admission for unresolved Sales rows.

The Sales controller owns exact hostname discovery and validates
the retained provider ID before replacing it. Provider receipts,
certificate attempts and routing updates use that current ID.

The Cloudflare custom hostname outcome reader owns the evidence
for definitive create rejection across Sales, Lander and
Portfolio. Each controller still owns its exact durable intent
and its normal retry or reconciliation path.

The Cloudflare Worker route receipt reader owns create response
validation. Portfolio and Lander each check their expected route
and retain their own operation when the result is unconfirmed.

The Portfolio domain controller owns one pre-dispatch authority
check for certificate and route creation. Its provider adapter
invokes that check after the last asynchronous discovery step.

The Cloudflare custom hostname outcome reader confirms
certificate deletion for Portfolio and Lander. Each provider
adapter owns any exact follow-up read and its caller's cleanup
state.

Lander restore owns the provider cleanup handoff after tenant
routing revocation. It retains the exact hostname claim until
the shared detach completion transaction records the cleanup.

The Cloudflare Worker route adapter interprets complete route
lists and deletion receipts for Portfolio and Lander. It confirms
only the exact stored route or its absence from the zone list.

The Sales delete transaction owns Lander listing retirement
receipts. The retained job combines the receipt with its exact
DNS authority and submitted record evidence for restore.

The Lander job controller applies one forward listing predicate
at scheduling, hosted authority validation and lease claim.
Sales retirement also covers unbound frozen work for the exact
domain, and discovery draft creation checks that same authority.

Lander manifest approval uses the same listing authority for
ready items inside the queue transaction. Held items retain
their review state.

The sealed Lander item plan owns the reviewed Sales revisions.
The tenant's derived D1 lookup binds those values to the plan
digest and item generation. Approval and forward hosted work
check the same indexed revisions against current Sales state.

The Lander controller owns the published-page eligibility
predicate used at approval, hosted work and DNS dispatch. The
sealed Sales review owns the operation revision for first
publication. A shared matcher ties it to the reviewed listing,
draft and publication for both the D1 lookup and publication.

The Sales store owns reconciliation of the approved source with
current provider evidence. The D1 write compares the observed
listing state and control expiry. Legacy rows without an approved
source compare the fallback draft revision as well.

The tenant Sales control lease store reads and applies DNS
observations. It commits the receipt, public eligibility and
the publication revision fence together. Public availability
states are shared by readers, directory discovery, inquiry
admission and writers that act on the same states.

The inquiry store checks current domain control and offer
freshness in the D1 transaction that creates the inquiry,
verification token and outbox entry.

The Sales inquiry store owns the outbox lease window,
send claim and acknowledgement. D1 time governs leasing,
retry scheduling and the shared unknown-outcome sweep.

The portfolio notification store owns lease admission and its
delivery event projection. It commits receipt and event state
together, and repairs older projections when their exact receipt
is replayed.

The hosted notification ledger owns provider evidence and the
pending acknowledgement queue. A separate scheduled pass
reconciles exact attempts against tenants while the send path
retains preference, recipient and budget checks.

The hosted notification dispatcher owns recipient admission
through the provider boundary. Selection, reservation and the
final send check use the same recipient and workspace predicate.

Sales and portfolio notification dispatch share the verified
workspace recipient query. Sales keeps per-message consent and
outbox attempt identity in its own final admission.

The Sales store retains the exact claimed lease for late
acceptance recovery. The gateway delivery ledger owns the
provider receipt and its pending tenant acknowledgement.

The shared Sales delivery outcome contract owns recoverable
rate-limit codes and retry delay. The tenant owns the current
lead, recipient and exact access-link checks for both retry
recovery and send claims.

The Sales delivery outcome contract also owns definitive
provider rejection codes. The tenant uses one exact-claim
reconciliation transition across acceptance, retry and
terminal receipt recovery.

The gateway Sales ledger also owns explicit pre-send
suppression evidence. Terminal recovery checks the original
claimed attempt and preserves empty provider receipts for
known unsent results.

Sales expiry distinguishes an unclaimed reservation from
a claimed send. The same tenant statement drives leasing
and cleanup.

The Sales outbox owns attempt accounting at claim. The
stamp bound to a lease identifies claims that charge the
attempt at that boundary and preserves in-flight older leases.

The hosted email budget owner builds campaign keys and
atomically reserves Sales, authentication and portfolio
quota sets against their existing ledgers.

The same quota owner supplies hourly retention for both ledgers
and protects the non-resetting campaign keys.

The D1 lineage analyzer traces finite table reads in the shared
quota guard's composed fragments and attributes them to the
prepared statement owner.

The lineage scanner uses SQLite token boundaries for statements,
fragments and trigger bodies. SQL examples inside literals and
comments do not create table references.

The shared bounded chunk consumer enforces byte limits for
immutable provisioning artifacts. The provisioning artifact
reader owns the deadline and service-binding cancellation for
both setup and recovery.

D1 templates and concatenated SQL use the same reference analysis.
The fixed QA retirement deletion tuple is recorded as possible
writes to seven control tables. Schema-discovered table checks
remain visible as computed sites.

`src/shared/html-escape.ts` owns HTML text and quoted-attribute
entity encoding for publication, hosted views, email and MCP.

The D1 lineage computed-site inventory omits known array and tuple
arguments to `prepare`, including the Sales publication store's
review preparation method.

Sales backup and restore expose their finite probes and cleanup
targets in D1 lineage. The restore column map owns the common table
type for serialized export rows and restore inserts.

D1's one-argument contract also excludes multi-argument preparation
of hosted Lander operations, Dynadot DNS, notification preferences
and publications. Spread calls retain a computed-site entry when
their SQL text cannot be resolved.

## Design token owners

| Surface | Authority | Scope |
| --- | --- | --- |
| Hosted public landing | [`landing-a-styles.ts`](../../src/hosted/landing-a-styles.ts) | The approved Archivo landing palette and responsive composition live under `.landing-page`. |
| Hosted forms and legal pages | [`account-styles.ts`](../../src/hosted/account-styles.ts) | Account surfaces and controls use the non-landing body scope. [`views.ts`](../../src/hosted/views.ts) supplies the document defaults. |
| Published portfolio, owner and Sales pages | [`public-page-style.ts`](../../src/shared/public-page-style.ts) | The public page renderers share script-free typography, surfaces, focus and spacing. |
| Managed portfolio application | [`hosted-shell.css`](../../src/renderer/hosted-shell.css) | `.hosted-theme` and `.hosted-app` supply managed light and dark values to the shell and body-mounted dialogs. |
| Desktop and self-hosted application | [`index.css`](../../src/renderer/index.css) | The base renderer owns default theme roles, density variants and controls. [`app-surfaces.css`](../../src/renderer/app-surfaces.css) applies those roles to portfolio, owner-site and Sales views. |
| Upstream distribution site | [`site/src/styles.css`](../../site/src/styles.css) | The upstream site owns its near-black palette, IBM Plex typography and layout. |

[`brand-font.ts`](../../src/shared/brand-font.ts) owns the immutable
Archivo path and response. The surface declarations own their
font fallbacks and layout use.

## Runtime policy owners

| Policy | Authority | Contract |
| --- | --- | --- |
| Hosted account sign-in | [`auth-policy.ts`](../../src/hosted/auth-policy.ts) and [`account-session.ts`](../../src/hosted/account-session.ts) | Bounded hosted email admission and account cookie identity and expiry. |
| Tenant Worker access | [`auth.ts`](../../src/worker/auth.ts) | Configured password, Cloudflare Access, external or signed gateway authorization. |
| Immediate marketplace retries | [`request-retry.ts`](../../src/core/markets/request-retry.ts) | Shared attempt budget with admission and classification supplied by each adapter. |
| Hosted workspace observations | [`workspace-observation.ts`](../../src/hosted/workspace-observation.ts) | A fresh signed request and cancellation for each read attempt, plus allowlisted failure labels. |
| Durable Sales delivery retry | [`sales-inquiry-store.ts`](../../src/worker/sales-inquiry-store.ts) and [`sales-notifications.ts`](../../src/hosted/sales-notifications.ts) | Tenant leases and hosted outcome checkpoints preserve the identity of each attempt. |
| Source sync diagnostics | [`sync-diagnostics.ts`](../../src/core/services/sync-diagnostics.ts) | The tenant records bounded, ordered events with engine provenance for later observation. |
