# Architecture decisions

## A01. Hosted recipient verification has one owner

The accounts layer records a verified address after successful email proof.
Sales, notification preferences, delivery, and lander flows use the same
workspace-scoped receipt. Reading it from the sales delivery module coupled
settings to delivery; delivery already depends on settings for opt-out.

Considered removing the direct dependency by injecting preferences into each
sales drain and moving the preference route into the sales module. Injection
duplicates composition across gateway, relay and scheduler callers. Moving the
route joins unrelated delivery and UI responsibilities. Moving the recipient
receipt and hash behind `verified-recipient.ts` keeps both dependencies directed
toward the same data owner. It also moves the credential-proof upsert to the
module that reads it.

The stored table and `sales-recipient:v1:` hash input are compatibility
contracts. Verification remains scoped to the account address and workspace.
`/sales/recipient` keeps its masked address and boolean. A failure to persist
metadata still leaves a successful email login intact.

## A02. Check portable dependencies and import cycles in CI

The existing lint rule rejects platform library use in portable TypeScript. The
architecture check adds resolved local dependency rules, including type-only
layering. It uses the installed TypeScript compiler and produces an inspectable
graph. Specifier-pattern lint alone cannot identify transitive cycles or
distinct paths resolving to the same file. The initial runtime exception
was removed in A03. A05 extended cycle enforcement to type dependencies.

## A03. Background orchestration owns renewal quote deferral

The registrar service owns quote eligibility, persistence and bounded
advancement. Background orchestration already coordinates inventory refresh
with registrar bulk jobs. It now supplies the same bulk-runner deferral
decision for API and scheduled renewal quote steps. The portable API method,
worker schedule and desktop feature gate keep their existing behavior.

Moving the running-job cache would spread the bulk runner's persisted and
in-memory state across modules. Installing a host callback would add mutable
configuration and boot-order requirements. An explicit decision passed by
the existing orchestrator keeps the job state with the runner. It is evaluated
only after the existing incremental pricing gate. The 15-second delay is
still measured after reading the current pricing status.

## A04. Hosted session policy has one owner

Gateway, notification settings and hosted MCP routes read the same browser
session. Password, email and passkey sign-in use the same new-session
lifetime. `account-session.ts` owns cookie naming, wire attributes, parsing,
and deadline calculation. `Accounts` still owns validation and expiry
checks; each proof flow keeps its transaction and token rotation policy.
Email fresh-auth continues to carry forward the prior database expiry.
Self-hosted authentication defines a separate cookie and storage contract.

Moving cookie helpers into the gateway would couple its route modules to
their caller. A small browser-session module contains one policy and keeps
the routes independent. ESLint reserves references to the cookie name for
this module in hosted production sources.

## A05. Domain and UI types belong to their producers

The IPC file defines transport entry points. Domain snapshots, imported
records and credential field descriptions now have a single definition in
their owning shared modules, with existing IPC type imports preserved.
Park.io and marketplace modules refer directly to those definitions.
On the renderer side, the column picker defines the subset of columns
it needs, and the filter bar defines the options it renders.

Moving all transport types into a second catch-all file would keep the
coupling between unrelated domains. Moving entire component trees would
expand the change without addressing ownership. The existing component
interfaces retain their shapes, and CI now rejects cycles through both
runtime and type-only references.

## A06. Encode MCP text and construct terminal market failures once

The private domain and market tool registrars and the public catalog use the
same MCP text block. The encoder owns JSON serialization and the block
shape. Private tools keep two-space indentation. The catalog requests compact
JSON and owns its protocol error flag where it classifies the outcome.

The market write coordinator, all five adapters and the demo share the
terminal failure constructor for errors with no saved listing. Adapters
classify provider errors, and conversions from provider responses can still
carry observed listing state and partial outcomes. The bulk job separately
owns its execution statuses. Using an adapter as the shared owner would
couple the other providers and the demo to that adapter's policy.

## A07. One first-dot rule for portfolio domain suffixes

The portfolio groups a stored domain by everything after its first dot.
Renewal lookup, CSV and general table filters use lowercase. Sales and
publication workspace grouping use the stored case. An explicitly entered
suffix is normalized without extracting a label. The Dynadot quote transport
retains its fallback for bare suffixes. Each case uses the shared rule where
it extracts the suffix, while the caller owns how the result is compared.

Public-suffix resolution and match-by-ending searches have their own use
cases. For example, a public-suffix parser can group a subdomain differently,
and a marketplace search for `uk` can match a name ending in `.co.uk`.
The canonical portfolio extraction does not change either contract.

## A08. The npm engine pin selects the build version

A repository build takes the managed engine version from its pinned
`file:vendor/...` dependency. The packer validates that the filename is
canonical. It uses the same standalone package manifest for bundling and
for the source snapshot. The snapshot carries the selected version and
omits the recursive dependency on the enclosing archive.

Keeping a second handwritten version in the packer allowed two edits to
disagree. Deriving the version from the installed artifact would make it
impossible to pack the new version before installation. The repository pin
can name the next artifact before it exists, while the extracted snapshot
can rebuild independently. The resolved version enters the source digest;
the verifier checks the pin, provenance record and installed manifest.

## A09. The versioned font owns its response policy

The font module owns the content-addressed path, WOFF2 bytes, media type
and cache directives. Tenant sales, hosted public portfolios, the lander
edge and the agent-readiness Worker use its standalone response. The main
gateway sends those same bytes and headers through Hono so its middleware
headers stay attached. Existing route, host and method admission stays
with each runtime.

A separate hosted export offered no additional behavior. The public
contract test covers all five entry points, compares the asset's complete
hash and checks gateway security headers. Cache directives now share the
same serialization and the same one-year immutable behavior.

## A10. The desktop request registry drives both sides of IPC

The preload derives its 104 request functions from the same typed
channel registry the Electron main process registers. `DombotApi` defines
the request signatures, and the registry checks coverage and fixed arities
against them. The main process continues to own argument validation via the
application schemas. Six event subscriptions keep explicit payload rules.

Forwarding every provided argument would change fixed-arity behavior.
The registry therefore records the observed distinction: 82 request functions
pad or trim to their desktop arity and 22 forward the provided count.
Desktop proxy settings preserve their zero-argument request even if the
caller supplies the HTTP-only `connectionOnly` option. No application handlers
or provider dependencies enter the preload bundle.

## A11. The shared market IDs define the supported set

The shared model owns the ordered set of marketplace IDs. The domain type
and both API and MCP validators derive from it, including the listed and
not-listed inventory filters. The adapter registry is exhaustive and its
information record must use the same ID as its registry key. Operation-specific
market choices and capabilities remain local to the operation.

Deriving validators from the adapter registry would couple data contracts
to provider construction. Keeping the identity set in the shared model
allows independent clients and backends to use it, with compile-time
evidence that every declared ID has an adapter.

## A12. Share the proven market wire primitives

The Atom, Dynadot and Spaceship wire decoders agree on record detection
and conversion of trimmed text or finite numbers to strings. The common
wire module owns those operations. The clients retain provider-specific
date, amount, listing, and error decoding. The release parser's string
reader uses a different empty-value contract and keeps its local owner.

Afternic, Atom and Sedo use the same contiguous list partitioning. A
market-owned batching function replaces the three implementations. The
clients still choose their limits and issue their own requests. The market
write service continues to own its sequential execution and result assembly.

## A13. The engine pack command owns its staging lifetime

The CLI creates its private temporary directory after the renderer builds
and releases it in a finally block around packaging. The package builder
writes the artifact and provenance lock at their existing destinations.
The CLI emits its success receipt after releasing the staging directory.
A thrown bundling error retains its failure status and diagnostic.

Cleaning on success alone would still accumulate working copies after
failed builds. The regression runs a real detached pack with a missing
Worker entrypoint, then checks that its staging directory is gone.

## A14. Check durable namespace ownership before runtime

The portable namespace inventory resolves actual TypeScript declarations,
including aliases and exported name constants. CI requires each constructor
to resolve to a stable name and each name to have one owner. The storage
report includes the declaration location and cache and local flags.

The live namespace registry stores objects while exports use names as
keys. Checking declarations during architecture verification catches
collisions before an export can overwrite another owner's state. It keeps
the runtime registry and its hydration and backup behavior intact. The
guard covers the portable namespace class; direct D1 table lineage is a
separate audit.

## A15. Cold readers share the MCP storage contract

The desktop migration and Worker preflight both read or write durable MCP
data before the in-memory namespaces are hydrated. They use the same leaf
token-key, expiry and setting codec as the hydrated service. Worker
preflight retains its own resource-bound check and reads only the enable
setting and the one token record. The Electron credential migration and
sealing setup import the canonical namespace name directly.

Sharing the OAuth module for its hash or migration helper started
namespace registration as an import side effect. Keeping the record codec
below the service allows both paths to retain their existing bytes without
starting OAuth. The architecture check follows runtime imports from the
two entry points and rejects stateful dependencies.

## A16. Worker tenant stores share one data cipher construction

The Worker key layer turns the existing tenant data key into the tenant
cipher. Bootstrap and MCP preflight open the same encrypted D1 document
store. Bootstrap also keeps a raw view for ciphertext-preserving
migrations. Other Worker feature stores can use the cipher without
opening the namespace store.

Passing the raw root to the helper keeps caller-specific configuration and
other key purposes visible at the host boundary. Sales ingress and Park.io
retain their dedicated derivations. The new opener reads the existing
envelope without changing its format or the raw migration view.

## A17. Share strict SQLite schema queries and inspect their lineage

Tenant and control-plane consumers use the same bound single-table probe,
with each feature retaining its own table choice and prerequisites. Maintenance
and QA use the same table enumeration query, including the identical query sent
through the QA REST transport. The bootstrap LIKE pattern and paired notification
readiness check remain their own contracts.

The lineage report derives schema provenance by replaying the ordered
migrations. It also records static library SQL and trigger writers without
assigning ownership from a file match alone. A regression checks an inquiry
table replacement, a publication fence trigger, and FTS shadow table typing.

## A18. One policy list defines non-work maintenance rows

Maintenance selects a bounded set of persisted work rows. The SQL filter now
binds the same list that the fallback classifier uses. The list points to
durable names owned by the storage and notification contracts. Renewal draft
backups, notification decisions and cold sync diagnostics use those names and
record keys at their own boundaries.

A second SQL literal could drift from the classifier and allow ignored
metadata to fill the bounded work read. The regression fills every ignored
namespace beyond the read limit and verifies that the empty revision is
unchanged. Unknown records and schema changes retain their existing
conservative classification.

## A19. Attribute constant SQL to the production call site

The source audits share TypeScript compiler setup and const initializer
resolution. D1 lineage follows local and imported constant SQL and
records the caller as well as the literal definition. Template parts
whose values require runtime evaluation are kept as separate follow-ups.

Scanning text alone attributed a shared query to its defining file and
counted constant references as unresolved. Resolving the compiler symbol
makes those reads and writes visible without executing application code
or guessing the values of runtime fragments.

## A20. The admin account projection owns ordered reads and search

The profile and domain routes share one by-ID read. The list and refresh
routes share the ordered projection, query normalization and case-insensitive
selection. Pagination, permission checks, audit records and refresh job
durability stay with the routes.

Moving the query owner also moves the selected row type and on-demand
projection into one place. The route fixture checks that the same input
selects the same account for both rendering and refresh.

## A21. Sales restore owns one transactional replacement plan

The Sales restore flow validates the backup and rebuilds sealed values.
The batch owner accepts typed rows, defines their target columns and
prepares bounded JSON inserts. It preserves the existing deletion order
and commits the replacement in a single D1 batch.

The presence probe and the deletion plan answer different questions.
Presence includes operational rows that are removed by parent cascades;
the replacement orders only the required direct deletions. Optional journey
availability is captured once for both insertion and deletion. A trigger
failure during replacement verifies the previous draft and publication
survive together.

## A22. QA lifecycle keeps identity and control-plane transactions together

The QA record contract owns the immutable manifest hash, identity checks
and hold errors. The control store owns row creation, the scoped reference
scan, freeze and retirement. Provider inspection and resource reconciliation
remain in the cleanup workflow and call those control boundaries in their
previous order.

The reference scan has one map of supported reference columns to trusted
identity values. The same control store owns its allowed references and
direct retirement list. Unknown matching references still hold the run
before any provider removal. Re-exports preserve the existing callers of
the QA entry module.

## A23. QA tenant inspection owns one read-only boundary

The inspection module accepts SQL and native read functions and verifies
quiescence, table presence, durable document keys and the signed API
readback. The cleanup workflow creates the authorised transports and
keeps every destructive operation outside the inspector.

The lease loop still refreshes the schema after waiting. The old route
fixture and the extracted path both demonstrate that inspection waits for
a lease to drain before provider removal. Native method order and
readback requirements remain under the same tenant contract.

## A24. QA cleanup persists its checkpoints through the control store

The cleanup workflow orchestrates provider operations and passes their
checkpoints to the control store. The store owns attempt counting, resource
IDs, prior registration, absence markers, completion, failure and expiry
selection. Provider calls remain in workflow order, with the attempt
persisted before each delete and absence noted after its confirmation.

A test reads the control row from inside the simulated transport. It proves
the relevant attempt was already persisted and that worker absence is
confirmed before database removal.

## A25. Report bounded table candidates separately from literal SQL

The lineage audit can now record possible table readers and writers when
TypeScript limits an unresolved whole table identifier to a finite set of
string literals. It preserves the computed call site and the separate
literal reference report. Partial identifier concatenations stay unresolved.

The Sales restore insert codec demonstrates why this matters. The source
does not place every table directly in the SQL template, and its typed
target set is still available for ownership review.

## A26. Provisioning uses one account-scoped Cloudflare transport

Allocation, recovery and QA cleanup share the account endpoint, bearer
header, 45-second request deadline and provider success-envelope decoder.
Allocation records provider status and reference and accepts absence for
reads. QA cleanup accepts absence for every method so it can reconcile
repeated operations. Recovery keeps its HTTP read and resource-identity
errors distinct, rejecting either before tenant qualification.

Cloudflare documents bearer authentication for account-scoped APIs in its
[Workers infrastructure as code guide](https://developers.cloudflare.com/workers/platform/infrastructure-as-code/).

## A27. QA expiry and alarms share the persisted cleanup attempt budget

The QA contract owns the three-attempt cap. Failure persistence uses it
when recording `retry` or `blocked`. The expiry selector binds the same
cap in SQL, and the Durable Object uses it before rearming a retry.

The saved `next_cleanup_at` remains the scheduling handoff. The D1
fixture exercises a due retry just before and at its timestamp and a row
at the attempt cap. The native alarm fixture verifies the exact persisted
retry time.

## A28. Hosted zone requests have one transport owner

Sales inspection, Sales hostname operations, portfolio domains and Lander
hosting use the same zone URL, bearer header, manual redirect handling and
request deadline. Inspection retains its header-only GET requests. The
other callers use the JSON request format. Each workflow applies its own
response limits, error classification and write fencing.

The architecture check rejects direct Cloudflare API endpoint literals in
hosted source outside the zone and provisioning transports. The portable
DNS adapter uses a tenant's registrar credentials and proxy policy and
retains its separate transport. Its source lives outside this hosted rule.
The [Cloudflare Custom Hostnames guide](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/security/certificate-management/enforce-mtls/)
documents the zone path and bearer header.

## A29. Hosted zone credential validity has one owner

Portfolio readiness and requests use the same pair of zone bindings and
same validity check. Sales uses the same validity check for explicit Sales
credentials or the portfolio fallback. An incomplete explicit pair still
fails. Sales edge matching and portfolio origin, target and edge admission
remain with their respective workflows.

## A30. Byte-limited text uses one incremental UTF-8 decoder

The shared body reader counts bytes before decoding, preserves characters
across chunk boundaries, cancels failed reads and releases the reader lock.
Scan, referral, hosted provider, Lander DNS, RDAP and DNSSEC callers supply
their own size limits and keep their existing response classification.
RDAP keeps its explicit empty-body error and parses the decoded text in
place of an intermediate full-size byte copy.

Provisioning assets have an independent deadline that can cancel, race and
discard late binding responses. Incoming proxy commands have their own
request cancellation contract. Raw bodies and strictly decoded Park.io
exports are tracked as separate migrations.

## A31. Park.io exports share quote validation and input budgets

The Active export importer and pilot qualification use the same strict
comma-separated quote validator and Park.io byte and row budgets. The
Active import retains its paid and on-platform admission, and the pilot
retains its header and date policy. Each translates quote violations to
its existing `invalid_csv` error. The tolerant tokenizer remains available
to spreadsheet imports. Pilot inspection uses the already validated rows
and returns only counters and its existing safe header metadata.

## A32. Bounded byte collection and protocol cleanup have distinct owners

One bounded chunk consumer counts bytes before visiting them. Text
readers decode incrementally, and byte readers collect the original bytes
for hashing, signing, response replay or strict decoding. Each caller
retains its reader cancellation and error behavior. The proxy scheduler
still returns its existing validation response on an oversized command.

The hosted and tenant Park.io readers use the same strict decoder after
successful collection and cancellation. Each retains its original error
class. The CDP browser function and provisioning asset deadline run under
their own execution contracts.

## A33. Browser requests derive their argument and result types from the API

Each HTTP call uses a method from `ApiMethodName`, the corresponding
`DombotApi` argument tuple and its result. Polling, date revival and
browser-native actions remain explicit adapter behavior. HTTP serializes
omitted middle arguments as null and trims trailing optional slots, which
the portable invocation layer restores against each request schema.

The November merge wired the browser's exchange-rate method to the
settings route. The browser now calls the existing `getExchangeRates`
endpoint. The compiler rejects the old mapping because settings and rate
rows have distinct shapes. A signed local tenant fixture tests readback
of a persisted rate through the browser API.

## A34. The browser generates ordinary calls from the shared request names

The desktop request registry supplies all 104 request names to the
browser adapter. The browser derives the URL from each name, removing its
91 manual pass-through declarations. The 13 browser-specific request
overrides and six subscriptions remain explicit. Worker handlers are
checked against the same API type. A before and after test compares the
visible method set and the HTTP path and positional arguments for every
pass-through call.

## A35. Renderer portfolio fields are projected by one snapshot module

Full sync, registrar sync, account enablement, startup hydration and cache
updates use the same seven-field projection. The caller owns timestamp
fallbacks, source transitions and refresh ticks. Startup uses the cache's
details, and subsequent cache events overlay the latest summary and detail
on the existing view. An empty cache event retains prior display labels and
timing, and explicit cache clearing resets the complete projection.

## A36. Single and bulk changes project confirmed fields onto the same row model

The shared projection resolves an account and domain key against current
enrichment and inventory. A single action captures its rollback row when
it starts and can overlay newer detail when it finishes. Bulk results
resolve the row at delivery time and update progress through the bulk
state owner. Both project onto an existing row and apply the existing
success checks.

## A37. Renderer detail requests keep account-scoped settlement rights

The detail loader owns deduplication, pending markers, failures and paced
lanes. A full reset retires all reads. Successful registrar sync and account
enablement changes retire the affected account's reads and its row overlays.
Other accounts keep their pending work and pacing. The old request identity
cannot overwrite newer detail or turn off its loading flag. A completed
cache probe checks its identity before scheduling a registrar fallback.

## A38. Inventory selection resets with its page and filter context

Startup and explicit inventory tasks use the same filter defaults. Filter
changes and page-size preferences publish page one and empty selection
atomically. Ordinary pagination and Manage or Publish mode changes keep
their existing context and selection behavior.

## A39. Bulk snapshots supply outstanding targets and single writes own their activity

The public registrar-job snapshot lists claimed and queued targets from
existing runner state. The additive field remains optional for older
hosts. Start can retain exact request targets, and reattach can retain
known targets for the same job. An older job with unknown targets shows
job progress without inferring activity from the inventory.

Rows are busy when a single write still owns them or a running bulk job
lists them as outstanding. Sequential progress consumes one occurrence of
the account-scoped target. Bulk completion leaves independent single writes
intact. Stored jobs retain their existing format.

## A40. Bulk views merge reads and ordered events without regressing progress

The renderer captures its bulk view before a start or attach request. A
response for another job applies only if no event or read has replaced the
observed view. A response for the same job cannot lower the completed count
or replace a terminal state with a running one. A replayed progress event
is ignored. A gap triggers one shared read of the existing snapshot API
while the renderer keeps the current ordered result prefix.

## A41. Registrar cancellation records a complete target partition

Canceling retires the pending array and records its canceled outcomes in
one update before emitting their ordered progress events. Each claimed
outcome retires one occurrence. Normal results, canceled targets and
restart reconciliation share status accounting. Worker requests still
flush queued storage writes through their existing persistence boundary.

## A42. Renderer optimism is a display projection over confirmed detail

Confirmed detail remains the source for cache and write reconciliation.
An optimistic write owns a separate ordered patch. Later confirmed fields
retire earlier speculation for those fields. On failure only that write's
remaining layer disappears. An older host's success without a patch
promotes the fields still held by that write. Account and full inventory
resets discard speculative detail in their scope. Display consumers use a
stable selector that composes the remaining layers with confirmed rows.

## A43. Bulk eligibility uses confirmed account-scoped evidence

The bulk preview keeps the selected row as its target and reads confirmed
values to determine whether work is already applied. Lock and privacy
require confirmed detail. List-accurate auto-renew can use the inventory
summary. The shared evidence reader indexes the current inventory once
and matches by account and domain so another account with the same name
cannot supply the evidence.

## A44. Inventory identity survives detail projection across renderer views

The shared row projection keeps domain name, registrar, account ID and
account label from the inventory. Complete detail supplies the remaining
values, including deliberate absence of obsolete diagnostics. The Domains
list, publication workspace, Sales, presets and CSV enumeration share the
same rule. Sales keeps its original evidence requirement for lock controls.

## A45. Inventory CSV uses one confirmed-value export context

The Domains and Settings exports share column context, status and account
labels. The caller supplies the ordered row scope. Active registrar values
come from current confirmed inventory and detail. Imported, market and
Archive observations supplied with the selection keep their existing
meaning. The page retains its standing timestamp and file-save behavior.

## A46. Archive registration fields share one cached observation projection

Archive, Settings CSV and scoped CSV project the same cached evidence.
A confirmed registration supplies its registrar and dates. A confirmed
free name clears those fields. Missing and unresolved observations retain
historical values and differ only in their pending state. Exports remain
cache readers and keep historical events intact.

## A47. Registration cache merges follow observation time

The loaded lookup and exact-evidence namespaces and the renderer share one
ordering rule. A later arrival cannot displace a newer observation. Exact
registry provenance is preferred when timestamps tie. A failed lookup
leaves earlier evidence intact. Exact and general cache entries retain
their separate trust boundaries and existing storage shapes.

## A48. Exact registry evidence has its own cache selection

Authoritative lookups can reuse direct evidence even after a fresher
non-authoritative observation updates the general cache. Only marked
exact-name evidence satisfies an authoritative lookup. Recovery and lookup
share the one-day freshness rule. Forced refresh and the exact expiry
boundary still request the registry.

## A49. RDAP response admission remains scoped to the requested name

Ordinary and direct lookups reject a supplied `ldhName` that conflicts
with the requested name. Ordinary lookup still accepts legacy documents
without an explicit name. Malformed payload translation returns no
observation for that name and keeps the other responses in the batch.
The existing negative-result and direct-registry criteria remain intact.

## A50. MCP Archive exposes current evidence beside historical inventory

The portfolio query keeps existing registrar, date, filter and sort
semantics. A departed row with cached evidence adds a registration
observation with its current status, registrar, dates and observation
time. Renderer Archive and MCP share that observation projection. Direct
cache reads use normalized names and do not fetch RDAP.

## A51. Direct and collection Archive reads share one historical row projection

The direct lookup matches a normalized name in current inventory before
falling back to Archive. Collection and direct lookups use the same
historical row builder. MCP and Activity no longer allocate singleton
collections to construct one row. Standing retains its existing rules.

## A52. Views share portfolio membership before presentation overlays

One inventory module supplies synced rows, imports that no account holds,
and history-only Archive rows. MCP, renderer and admin paths use that
membership rule. The display paths retain their own confirmed detail,
market, registration and renewal-evidence projections.

## A53. Admin inventory uses the reported snapshot clock for ownership

The detailed snapshot and metric summary use the supplied time when
classifying imported rows. Detailed totals and row flags reuse the same
classification. History-only rows produced by the shared inventory
builder supply the summary Archive count.

## A54. Standard Base64 byte conversion has one portable implementation

Encrypted storage, exported bundles, Park.io pilot envelopes, provider
signatures, provisioning and the static font use the portable byte codec.
Their framing, KDF and envelope validation remain with the existing
owners. The decoder retains native padding and whitespace behavior.

## A55. URL-safe byte conversion and S256 proof use portable primitives

Worker tokens use the shared URL-safe codec with the existing padding and
whitespace behavior. The root-secret reader retains its own trimming.
Both MCP authorization paths use one S256 digest comparison, and hosted
verifier admission stays at the hosted boundary. Cursor setup serializes
its normalized catalog URL with the same standard Base64 codec.

## A56. Hexadecimal byte formatting is common across digest and proof callers

The same lowercase byte codec serves random IDs, signatures, fingerprints
and content digests. Each caller owns the bytes it supplies and how it
uses the resulting text. The codec preserves zero padding and view bounds.

## A57. Web Crypto SHA-256 and its hexadecimal form share one digest owner

The portable digest accepts UTF-8 text or a byte source. Proof callers
keep their existing framed bytes and output encodings. The duplicate
provisioning hash module is removed. Hosted token hashing preserves its
text role and provisioning bootstrap consumes the same primitive.

## A58. Settings export and rotation recovery share one sealed file format

The renderer and rotation CLI invoke the same module to seal the export.
The sealer and its Base64 dependency use typed native ESM so the CLI
starts on the supported Node line without a transpiler or startup flag.
The module owns envelope admission and keeps the existing format and
work factor. The CLI owns backup staging, file permissions and rotation
sequencing.

## A59. The root rotation generation commitment is shared across runtimes

The portable root-key module owns the generation derivation, its URL-safe
encoding and the generation header used by CLI and Worker. Existing Worker
derivations keep their individual purpose labels and salts and use the
same raw-key primitive. The hosted Park.io pilot derives a non-exportable
AES key from its actor-specific input using its existing contract. The
rotation CLI generates the next secret; D1 remains the authority for
admission, draining and retirement.

## A60. A market limiter owns numeric Retry-After delays

Atom, Spaceship, Dynadot and paced fetch use the same conversion from a
positive numeric header to milliseconds. Callers choose when to treat a
response as rate-limited and what to do when a delay is absent. In
particular, Atom has no fallback pause. Afternic records its seconds on an
error, while the Dynadot proxy layer and browser pricing consume their
existing deadline contracts, including date-based cases.

## A61. A serialized request decides cooldown before releasing its turn

The paced HTTP transport and Dynadot client finish reading and classifying
a response, then apply any cooldown while they still own the serial turn.
Dynadot HTTP failures take precedence over envelope status. Both adapters
share this rule for successful HTTP responses. A returned registrar
response remains readable by the SDK. Hosted admission remains owned by
the durable scheduler.

## A62. Cooldowns keep one deadline and sleep in timer-sized intervals

The market limiter rejects a deadline that cannot be represented at
millisecond precision. Numeric header callers use their existing
fallback when that happens. Invalid direct pauses leave previous
cooldown state intact. Each sleep fits the host timer and is followed
by a fresh read of the shared deadline, so a later cooldown extension
also governs the next admission.

## A63. Market adapters share an attempt budget and exponential backoff

The shared runner owns the initial attempt, retry count and delay schedule.
Each provider decides which typed errors and operations support retries.
A retry delegated to a rate limiter consumes one attempt. Afternic applies
its shared cooldown only when it will retry and keeps the 1 s base delay.
The other adapters keep the 2 s base delay. The default remains three
retries. A NaN budget does not admit another attempt.

## A64. Sedo busy faults authorize write retries

The existing busy-fault list is the authority on whether an ambiguous
Sedo write may be replayed. Its read retry policy also considers the
transport status. One fault decision supplies both paths.

## A65. Market transport failure classification covers the complete response

The shared request transport classifies failures from both fetch and
response body consumption. Adapters keep their typed errors, messages,
request IDs and endpoint logging. Dynadot keeps body consumption inside
the same serial turn. Dynadot and Spaceship reads now reach their existing
typed retry policy when the response body fails. Their writes remain
one-shot with the provider's typed transport error.

## A66. Dynadot and Spaceship retain a received REST refusal

If a failed HTTP response loses its body, Dynadot and Spaceship pass its
status and headers through their existing rejection paths. That keeps an
authentication refusal terminal and applies a confirmed 429's cooldown.
A successful HTTP response whose body fails still uses the typed
transport failure. Other adapters retain their body-failure policy.

## A67. One local limiter owns a linked Dynadot account's cooldown

The linked registrar transport enters the market account limiter directly.
A confirmed HTTP 429 records the normalized deadline when its headers
arrive. Response buffering, decoding and any successful-envelope 429
classification remain inside the serial turn. Response failures still
reach the SDK. Unlinked transports use their private queue and local
cooldown. Hosted admission remains with the durable scheduler.

## A68. Market transport owns common retry status and REST codes

All five adapters share the no-response and server-error status rule.
Dynadot and Spaceship share the matching REST outcomes. Their 403
distinction and Spaceship's 422 mapping stay at the provider boundary.
Atom's quota evidence, Afternic's rate-limit status and Sedo's busy
faults continue to determine their provider-specific retry eligibility.

## A69. A bounded Dynadot decoder owns inventory admission

The shared decoder returns a verdict for valid inventory, a provider
refusal or an invalid response. Valid inventory requires HTTP 200 and an
explicit list, including an empty one. A business refusal reaches the
SDK. Invalid inventory preserves cached holdings. The Worker requires
the accepted verdict to record recovery success. It keeps its own
lease and circuit outcome policy. The registrar reuses the same decoded
envelope for pricing evidence and cooldown classification.

## A70. One wire module owns Dynadot circuit metadata

The shared rate-limit module owns the circuit schema and type, response
header handling, shared cooldown marker and uncertain recovery encoding.
The Worker attaches only the scheduler's circuit status. The registrar
validates and consumes the internal header before SDK delivery. Each
caller retains its error message and format. The Worker reads Retry-After
from the shared parser directly.

## A71. One Dynadot request descriptor supplies route purpose

The descriptor combines the effective method with the exact REST and
classic operation. A call-site method override wins over the Request
method. Worker leases treat account reads as general traffic and require
GET on recognized inventory or pricing routes. Diagnostics retain a
separate account label and receive the endpoint without the URL.
Pricing capability checks reuse the operation and still verify origin,
key, REST price flag and route identity.

## A72. Dynadot cooldown provenance distinguishes deferral from a provider attempt

The rate-limit wire module owns both queue cooldown markers and their
recognition. Inventory and renewal pricing use that recognition when
accounting for provider failures. The SDK retains its cooldown body
and the Worker forwards diagnostic metadata only when the shared decoder
accepts it. A plain scheduler deferral still returns its cooldown marker
and Retry-After.

## A73. One Dynadot circuit contract projects retained recovery state

The circuit module owns the schema, probe ceiling, disposition and
account recovery projection. Inventory and pricing supply their own
attempt counts and retain their message context. Guarded rearm keeps
its exact incident checks and merges the projection into the existing
record. Admin displays the same terminal reason and the scheduler still
owns durable admission.

## A74. Dynadot inventory scheduling and dispatch share their hold decision

Account retry time and the retained circuit deadline both gate inventory
dispatch. Terminal circuits hold all triggers. The existing failed-row
rules still apply to accounts without circuit evidence. The host's
fresh-cache scheduler admits due legacy rows with an open circuit and
uses the same hold as direct synchronization.

## A75. Self-hosted renewal steps share a D1 lease and a write fence

Self-hosted HTTP and scheduled renewal steps acquire the same D1 lease
under the existing per-isolate request lock. A contender returns the
current progress. The owner hydrates after acquisition and holds the
lease until writes drain. Each owned document write batch validates
the token and database deadline in the same transaction. An expired
owner's cleanup can only delete its own token. The five-minute lease
allows a subsequent step after an interrupted request. Managed
pricing uses the existing workspace coordinator.

## A76. Self-hosted renewal writes validate the account snapshot

The guarded D1 hydration captures the persisted document versions from
the same query that supplies the core cache. A guarded mutation checks
its original row and the associated account's portfolio row where
applicable. The lease token, deadline and document versions are checked
in the same D1 batch as the write. Successful writes update the observed
version for later writes in the same step. Conflicts are scoped to the
affected account's records.

## A77. A renewal result owns one atomic per-account document batch

An incremental result commits its queue update with the corresponding
quote detail or inventory restriction. Encryption seals the batch
before D1 submits it. D1 evaluates the existing guards and executes the
row writes in one transaction. Namespace memory publishes after success
and respects later optimistic writes. Desktop keeps its ordinary quote
cache path using the same detail construction.

## A78. Renewal queue repair reuses current-generation quote evidence

A fresh durable quote recorded at or after the job's inventory snapshot
can complete a pending name left by older two-write releases. Only the
matching generation qualifies. Existing failure records retain their
strategy-specific retry rules. Cooldown and attempt metadata remain
with the job.

## A79. Verified registrar connections publish credentials with the account

Atomic storage adapters commit the new account row and its normalized
credentials in one document batch. The credential writer retains
per-account ordering and the encrypted layer seals before committing.
The account ID comes from the prepared account write. Desktop storage
retains the existing compensation path. Provider validation and label
checks still precede publication.

## A80. Verified self-hosted connections check durable collection membership

Provider validation completes before publication. The publisher reloads
the account and credential state and runs the existing duplicate
predicates. D1 checks exact collection membership and persisted values
in the same statement as the account and credential writes. A conflict
retries the short publication phase against a newer snapshot. Hosted
publication continues through the existing workspace coordinator.

## A81. Manual registrar naming uses the same durable publication rule

Self-hosted blank-account creation and rename share the verified
connection publisher's collection admission. The core keeps the
display-name and automatic-numbering rules. A conflicting publication
refreshes the account state before applying either rule. Atomic stores
publish the saved account to cache after durability. Desktop retains
ordinary namespace writes.

## A82. First-sync tracking merges into the current account record

The account service owns the first tracking timestamp and its
existing implicit default behavior. D1 compares the exact row read
for an update and retries the transformation when the row changes.
The encrypted adapter retains unreadable records. Namespace
publication follows the durable update and respects newer local
optimistic writes. Tracking skips a tombstone and changes only
the tracking timestamp on an active account.

## A83. Registrar inventory publication uses its connection version

The credential service validates the connection held by the inventory
request. The D1 document store captures the exact durable version and
checks it inside the write transaction. The version is independent of
account labels. The primary inventory and incremental pricing job publish
together. Date changes to cached details use the same condition. An
expired outcome refreshes the request's view and is excluded from the
history diff. Retirement retains established history. The adapter
acknowledges conditional writes using the SQL-returned key because
publication triggers also change rows. Desktop uses its serialized
namespace writes.

## A84. Follow-up registrar reads share the original connection admission

Inventory carries its original connection version through inline renewal
quotes and Name.com ownership reconciliation. Per-domain quotes, account
TLD rates and ownership updates prepare their existing typed namespace
records. The single-writer path writes the prepared record directly. D1
checks the original credential row in the transaction before publishing.
Before history comparison, the sync checks the condition for every
completed account. This also covers a provider read that produced no
write. Account labels can change independently of the connection version.

## A85. Registrar retirement clears durable account partitions

Retirement revokes credentials before clearing cache partitions. Exact
deletion covers keys missing from the hydrated request. D1 deletes the
literal account prefix from its current rows and the encryption wrapper
can forward key deletion directly. The cache and pricing services own
their respective partitions. Cache refresh and credential replacement
use hydrated selection. The account service retains the latest tracking
date on the retirement record. A86 commits that record with credential
revocation. Domain history and manual overrides keep their existing owners.

## A86. Credential publication and retirement use the same account version

The account service admits credential and proxy changes from the current
durable account row. It retries metadata conflicts without repeating
provider checks. Retirement revokes credentials and records the tombstone
in one D1 transaction. The conditional document batch checks the original
row and mutates it last when it is part of the write. An implicit default
can use an absent account row as its condition. Namespace memory publishes
the staged changes after commit. Cache and linked-market cleanup follow
retirement and can be retried. Earlier history remains available.

## A87. Direct detail reads merge against the current connection and detail

Provider detail, delegation fallback and cached RDAP enrichment capture the
same durable credential version as inventory. The encrypted store merges
the current detail row. D1 checks both row versions in the same write.
A changed detail row retries the transform and preserves a newer renewal
quote. A changed connection rejects the observation. RDAP enrichment keeps
the existing detail age. An empty lookup can return the last known detail
while its connection is current. A pure cache read keeps its snapshot path.

## A88. Confirmed registrar controls project through the original connection

The domain operation prepares one connection for the provider call and any
readback. Cache projection merges fields into existing inventory and detail
through that connection's credential condition. It retains the detail age
and unrelated quote fields from the current row. The cache operation owns
its optional write failure so the caller can still return the confirmed
provider outcome and record history. Required writes keep their flush
failure reporting. An unknown outcome remains unknown when its original
connection can no longer be used to verify it.

## A89. Credential replacement and cache invalidation share a commit

The account service plans invalidation from the durable account and prior
credential versions. Cache owners prepare exact and literal-prefix deletes
for the account's observations. D1 checks the original versions through the
transaction and replaces checked rows together in its final statement.
Namecheap retains observations when the checked username and key match.
Unreadable prior credentials qualify for replacement and full invalidation.
User-entered prices, history and sibling account partitions keep their
existing owners.

## A90. Linked market publication follows registrar revocation

Market connection and linkage capture the original registrar credential
and market account rows before checking the provider. D1 checks those
versions while publishing account data and the credential handoff.
Standalone credential changes use the same market account guard.
Registrar retirement revokes its credentials, then reads durable links
and rechecks each current account before deleting it. The market account
and its owned cache partitions share one deletion transaction. Sales
remain historical. Later settings merges require an existing account.

## A91. The single-market-link rule is checked at publication

The market service evaluates the existing single-link rule against the
persisted collection after provider validation. The encrypted store opens
those records for the rule. D1 checks membership and row versions in the
same transaction as the validated credentials and target account version.
A competing collection change can retry the publication check. Provider
validation remains outside that retry. A losing conversion retains its
own key. Existing market records remain available for explicit removal.

## A92. Market cache observations follow the connection that fetched them

Full sync and targeted listing refresh capture the market account and its
own or linked registrar credentials. Each bounded cache publication checks
those versions. Listings, stats, traffic, search snapshots and final sync
state share the publication rule. Verification metadata commits with the
final state. Already requested sales can complete historical recording.
Sale deduplication treats the current operation's account as the source of
the new observation even if that account retired during the request.

## A93. Market commands retain their starting connection for cache publication

Listing writes, deletions and follow-ups capture one market connection
before sending their first provider command. Cache puts and deletes use
that same condition, with optional write-failure reporting. Confirmed
provider results survive local cache faults and superseded connections.
Later batches are marked unsent when the connection changes. Optional
readback and relisting use the original condition too. The queued-job
boundary is tracked separately from a command already in progress.

## A94. A queued market job binds dispatch to its original credentials

Enqueue persists one opaque connection version per market account. It
combines the account identity and registrar link with a fingerprint of the
sealed credential version. D1 fingerprints the same row its publication
condition captured. The encrypted desktop store can read the fingerprint
from the stored envelope. Dispatch checks the queued version on the
adapter's captured connection, so retries and restarts use the original
authorization. A rename leaves that version usable. Pending legacy
targets without a version are recorded as unsent. Interrupted targets
retain their unknown outcome. The public job snapshot omits the versions.

## A95. Market steps acquire a durable claim before sending

The market runner claims a slice with an atomic update of the persisted
job. Each claim has one owner and a five-minute recovery window. Contenders
read live progress. Dispatch checks ownership and cancellation before
sending. Settlement updates the latest job only for the same owner and
preserves a cancellation made during the request. Expired or legacy
in-flight targets recover as unknown and stay out of the queue. A late
response cannot replace a recovered outcome. Explicit rate-limit responses
keep their existing retry contract.

## A96. Registrar steps share the durable bulk claim protocol

Registrar and market steps use the same persisted claim protocol and
five-minute recovery window. Reattaching clients recheck at most five
seconds after observing a live claim. A registrar step preserves its provider
lanes and settles each selected occurrence independently. Dispatch checks the
persisted claim before sending, including after asynchronous preflight.
Cancellation and recovery preserve settled results. Expired and legacy
in-flight occurrences receive an unknown outcome and stay out of the queue.
A late confirmed response can still contribute domain history while the
recovered job receipt stays fixed. Authorization codes and other
session-only result data never enter the job document. Desktop startup
continues to close interrupted registrar jobs and resume eligible market work.

## A97. A queued registrar operation uses the original credential version

Both bulk runners capture credential versions per account before enqueue.
Registrar control captures one client and checks its credential version
and current claim before sending. Operations that read before writing
check again at the mutation. Unknown-result readback stays on the
captured client and checks whether the credential is current.

The version follows the credential row, so a label change leaves the job
authorized. Encrypted rows use their existing fingerprint. Legacy
unsealed Worker rows use a root-derived keyed fingerprint of the checked
row. A plaintext desktop uses a random session identifier associated
with the current credential object. The existing Desktop startup policy
closes interrupted registrar jobs.

The public job snapshot omits version metadata. An older pending target
without a binding receives an unsent failure. An interrupted in-flight
target retains the existing unknown-outcome handling.

## A98. Registrar control checks committed enablement before dispatch

The registrar state owner keeps the disabled-account list. A toggle
merges just one account into the latest stored value. A confirmation
awaits persistence. The same persisted shape supports existing settings
and backups. Request-local account and portfolio reads reuse the same
membership rule.

Provider dispatch uses the captured registrar control client only after
verifying credential authority, optional job ownership, and persisted
enablement for that account. A read-then-write operation checks again at
the mutation. Readback after an uncertain response also checks current
authority. Direct API and queued domain controls use the same dispatch
boundary.

Single-writer namespace merges now read the persisted value inside the
shared queue and publish the outcome only after a successful write.
The same staged publication rule applies on concurrent-writer stores.
Inventory history serializes comparisons and waits for first-sync tracking
markers to commit before the next observation. Direct optimistic writes
keep their existing behavior.

## A99. Inventory and scheduled quote writes require current enablement

The registrar observation checks credential and account authority before
inventory and follow-up calls. Its cache writes conditionally publish the
original credential version against the enabled account predicate.
Publication checks the current disabled list, so a prior toggle of a
different account does not discard this account's in-flight result.
History checks the same observation when accepting inventory changes.

Scheduled renewal pricing uses that publication boundary. Disabling
suspends the queue and leaves the last confirmed quote visible when the
account is re-enabled. Conditional D1 batches compose with the existing
self-hosted lease and inventory snapshot guard. The guard advances its
local snapshot only when the conditional batch actually wrote. The
hosted coordinator, provider pacing, retries and cooldowns retain their
existing authority.

## A100. Direct renewal quote reads share registrar observation

The held-name quote and the live part of the MCP estimate check the same
captured connection and persisted enablement before sending and before
accepting a result. The held-name route returns its existing empty result
when admission is lost. Namecheap continues to require a matching
per-name premium result for that route.

After admission is lost, the estimate reads the committed inventory,
per-name quote, override, portal observation and shopper rate. The same
selector owns both hydrated and persisted estimates. Existing evidence
retains its age and an invalidated cache entry drops out of selection.
Neither direct quote path writes quote caches.

## A101. Live domain detail shares registrar observation

The detail reader captures one client and checks its connection before
external reads, between registrar, DNS and registry phases, and before
accepting the result. Renewal and uncertain-operation readback reuse
their original connection. Cache-only detail remains a local projection.

The detail cache merges the latest row while checking both the captured
credential version and the current enabled account predicate. A merge
rechecks the eligibility collection after a competing change, preserving
detail and pricing fields written by independent work. Conditional
batches and merges use the same encrypted collection boundary.

## A102. API and MCP share the live domain control readers

The domain service owns capability checks, holding-account resolution
and live result qualification for URL forwarding, email forwarding,
DNSSEC and transfer status. The API and MCP retain their existing
response shapes. An empty list or null requires a current connection.

Read preflight and transfer authorization-code requests reuse the
captured control connection. A response is rejected after the account
is disabled or its credentials change. A provider error still reaches
the caller while its connection remains current. Forwarding writes,
transfer approval and their confirmation semantics remain in the
operation dispatcher.

## A103. Registrar pricing and availability share the connection reader

The registrar connection owner checks the connection before sending and
before accepting a live read. Domain controls, registration quotes and
the MCP pricing and availability tools use that same implementation.

The registration quote still converts an exact registration fee into a
currency-specific decimal and preserves the no-fee response. MCP retains
the provider pricing shape and the existing batch bound. Revoked reads
return errors. This keeps provider responses distinct from missing
pricing or an empty availability result.

## A104. Paid operations authorize each SDK send on the captured connection

Registration, transfer-in and renewal share one sender. It checks
the selected and enabled connection at invocation and again before
each SDK request leaves the tenant transport. A connection change
also stops the remainder of a multi-request provider call, including
a paid request after a successful pricing preflight.

The request uses the original direct or fixed-proxy transport. The
Dynadot scoped fetch shares the existing lane and runs its check after
pacing. Provider retry classification stays with the SDK. A confirmed
receipt stays valid after a later account change. Registration's
optional inventory refresh uses the original connection and drains
its writes without changing the registrar receipt if storage fails.

## A105. DNS and contact controls use the domain operation boundary

DNS and contact reads use the captured registrar connection through
the reply. Full DNS replacement, additive TXT and contact updates share
the guarded mutation sender. Each request in a multi-step provider
operation requires the current connection. An interrupted replacement
stops further requests and leaves registrar state available for reconciliation.

The domain service records accepted changes and notifies the portfolio.
MCP retains the raw registrar result. Contact history contains only the
submitted roles, while DNS history uses the established record format.

## A106. Live inventory and fallback reads share the guarded transport

The registrar service owns the MCP live inventory and preserves its
account labels and registry date qualification. The list is a read-only
result. Domain and nameserver fallbacks keep the selected account and
the existing cached-detail and field-merging behavior.

Reads and mutations share the scoped registrar transport. It checks
admission before each paginated or multi-request SDK send. The read
also checks the credential and account before accepting results, so a
revoked page cannot escape as a partial list. Provider errors retain
their existing behavior while the connection is current.

## A107. Saved registrar diagnostics use the shared guarded reader

Web and MCP delegate to the same saved-account test. It checks the
captured credential and enabled state before each request and before
returning a success or provider failure. A label-only rename leaves
the credential authority usable.

The host-managed proxy probe builds a temporary client bound to that
route and uses the same saved-account authority. It preserves its
one-attempt policy. The saved override and cached client remain in use
for normal calls. New-account candidate checks precede publication
and keep their own validation contract.

## A108. Registrar authority binds the selected route

A registrar connection captures its credential version and route choice.
Fresh account and profile predicates check the selected profile and its
URL and egress address. Display labels and unrelated profiles can change
without invalidating a connection. A host-managed diagnostic selects the
managed route independently of the saved override.

D1 evaluates the projected route rows together with the original
credential version at admission, conditional publication and merge.
Single-writer admission reads the same projected values from storage.
Queued registrar jobs bind an opaque route-and-credential version.
Credential-only jobs from older engines require re-queuing when a
pending command cannot prove its route.

## A109. Market observations own the selected route and adapter

A market observation captures the linked registrar route or its own
profile, together with credential authority. It builds the adapter from
that snapshot and checks the route before network sends and at cache
publication. Public route and account labels stay outside the projected
match. A publication that replaces market-account metadata also checks
the original metadata to preserve concurrent user edits.

Queued writes bind the effective route and credential together. Older
credential-only jobs cannot prove that route and remain unsent.
Confirmed replies still return if a cache projection loses admission.
An interrupted transport send remains a local admission error, so it
bypasses provider network retry classification.

## A110. Direct market reads accept results through the captured connection

Core API and MCP listing defaults use one live reader. Statistics,
categories, payments, grading results and appraisals use the same
connection check before requests and before accepting results. Stored
statistics and queue planning use the capability catalog. Grading
submission uses the mutation path and keeps its provider receipt.

The architecture checker prevents direct raw registrar and market
factory imports at the Core API and MCP boundaries. Named metadata
and connection-aware service imports remain supported.

## A111. Proxy removal and account publication share the durable selection

The proxy profile store owns the profile record and its write check.
Registrar and market account owners supply their current references.
The removal checks both collections for new references and commits the
detaches with the profile deletion. An account save that selects a
removed profile fails before publishing credentials or account metadata.
Registrar rename merges the durable record so it cannot restore a proxy
selection removed by another Worker.

The conditional D1 writer uses the existing version predicates and
batches the admitted account updates with a single exact-key deletion.
The delete follows the grouped upsert and requires the same number of
SQLite changes as the group. The self-hosted account naming scope shares
the collection-version representation. The desktop serializes assigning
and removing the same profile and persists the detaches before deletion.
The persisted profile, registrar account, and market account formats
are unchanged. [D1 batches](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) [SQLite changes](https://www.sqlite.org/lang_corefunc.html#changes)

## A112. Registrar candidate publication uses the validated route

The proxy profile owner supplies one snapshot for the selected physical
route. The registrar account owner adds the saved assignment when the
operation preserves it. New account validation and GoDaddy Optional
settings validation carry that snapshot into publication. A new
account has no saved assignment to compare. An explicit selection
supplies the assignment that will be written.

D1 projects the physical route into the credential and account batch
using the profile ID, URL and egress, so a profile label change remains
publishable. Self-hosted publication retains the collection check for
duplicate credentials and account names. The desktop checks the
snapshot inside the same profile and credential queues used by other
writers. Managed and direct routing use the host-side snapshot check.

## A113. Native DNS operations share the routed registrar authority

The registrar authority owns credential, enabled-account and route
admission. D1 checks these against one version predicate. Single-writer
storage also checks the persisted credential when a saved row exists.
The native DNS adapters hold this authority for one provider instance
created in the current job step or request. A composite DNS snapshot cannot
mix pages, public delegation evidence and records from different native
connections. [Workers request-scoped state](https://developers.cloudflare.com/workers/best-practices/#do-not-store-request-scoped-state-in-global-scope)

Both adapters check the active task lease and the connection before
handing a write to the selected transport. Dynadot does this inside the
paced sender. A stale read is discarded. A confirmed write keeps its
receipt, and the runner reconciles it when readback loses authority.
A definite admission rejection clears only the newly armed, unsent
intent. The fixed-scope Dynadot setup closes that intent as rejected.

The Worker proxy scheduler has its own asynchronous lease after native
admission. A separate fixture verified that this boundary still needs
to carry admission to the tunnel. DNS mutation shapes, recovery records
and account identity on approved plans retain their existing contracts.

## A114. Carry connection admission to the transport that sends

Native DNS, saved registrar and saved market operations supply their
existing request checks to the transport. The scoped fetch preserves
that callback through provider pacing and origin pinning. The callback
travels in a closure and never in request metadata or scheduler
commands. Ordinary injected fetchers still check immediately before
their call.

Worker proxy transport checks after acquiring the lease and confirms
that the grant still covers the full tunnel budget. A rejected
operation releases the fenced grant and preserves the local error.
Vendor outcome reporting applies to attempts handed to the tunnel.
Body and socket cleanup still precede release after a send. Desktop
checks after framing the request body and before opening the connection.
The scheduler command and cooldown contracts are retained.

## A115. Candidate validation uses the captured route before each send

First connections check the proposed physical route through the existing
scoped SDK fetch, including a GoDaddy Optional lookup after the main
connection test. Updating Optional settings also verifies that the saved
account is still active. A retained assignment includes its persisted
selection in the check. The scoped SDK cancellation preserves the
local stale-route error. Stable provider failures retain their existing
connection and Optional messages.

Market connect, credential replacement and registrar linking share one
candidate validation path. It checks the captured market record, route
and linked registrar credential before dispatch and at publication. The
existing uniqueness, label and transactional publication contracts
remain in place.

## A116. Use one saved registrar predicate for dispatch

Saved registrar dispatch and readback share the combined credential,
route and enablement predicate. A failed check may inspect the route
again to retain the existing diagnostic, and that read cannot
authorize a send. On D1, a conflicting shared enablement row can be
projected again once while the original credential version stays
pinned. The desktop store checks its persisted credential after the
queued route and enablement reads.

Auto-renew, transfer lock, privacy, nameservers, forwarding and
transfer approvals use the existing scoped mutation sender. The
optional default-nameserver readback uses the scoped reader and
preserves the provider's confirmed reset when the read is interrupted.

## A117. Bulk claims participate in the dispatch predicate

The bulk runner owns the projected job check. It matches the job, claim
owner, original deadline, target membership and cancellation state.
Registrar and market dispatch combine that projection with their existing
connection checks. Both recheck the captured deadline after storage
admission. Registrar dispatch also checks its local abort signal.

D1 observes the job and connection together using the same document
version predicate. The desktop uses its existing serialized namespace
read path. A denial can inspect ownership separately to classify the
error. That inspection never permits a send. Cache projection and
confirmed receipts retain their connection checks after a claim is
lost. Expired targets remain eligible for existing reconciliation
without replaying the provider operation.

## A118. Admit native DNS writes against lease and connection together

Native DNS dispatch accepts a host-owned read guard. D1 executes the
guard and the document-version predicate in one transaction on the
same binding, then rechecks the time bound. The portable store keeps
its single-writer behavior. A separate lease read can classify a denial
and cannot authorize a send. [D1 batch transactions](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)

Lander jobs guard lease identity, generation, deadline and the captured
job phase. Intent checkpoints and step saves also check that phase, so
a previous forward step cannot overwrite a newly requested restore. A
definite denial can clear its exact unsent intent when the original
lease still owns that checkpoint. The scoped Dynadot initialization
checks its domain lock and the live
configured scope through the same dispatch path. Recovery continues
to preserve confirmed receipts and reconcile uncertain submissions.

## A119. Check the approved publication with native DNS dispatch

Forward DNS dispatch checks the approved draft revision, published
revision and the observed available state in the same D1 transaction as
the job lease and registrar connection. Draft and publication revisions
are separate because an existing published page can precede the draft
being reviewed. Publishing for the approved job refreshes its own
operational revision before DNS admission. The observed ownership
deadline still applies at handoff.

Restore uses its existing retained plan and recovery authorization.
Editing or pausing a page during forward admission stops the write
with a publication diagnostic and clears its definitely unsent intent.

## A120. Automatic publication commits under the active Lander approval

The Lander job supplies its approved draft and publication revisions,
item and parent digest, generation, phase and live lease to
Sales publication. The Sales transaction checks that authority before
updating the page, review receipt and dependent projections. The
same authority is checked before handing a route reservation to the
gateway.

The running job can consume only its matching review. The manual
review's expiry remains as originally stored. Existing Sales jobs and
ordinary Sales publication retain their approval paths.

## A121. Commit publication against the database deadline

Sales reviews, shop reviews and parent change sets compare their
persisted deadlines with the SQLite clock inside the write
transaction. Sale publication also binds the observed ownership
deadline. Shop publication rechecks the control deadlines of its
members. The Sales writer checks its own review and current control
before starting route reservation.

A consumed ordinary Sales review still returns its existing receipt.
The Lander publication path continues to use the active approved job
and the pinned review without renewing manual expiry.

## A122. Carry parent publication authority to route reservation

A compound Sales publication carries the exact parent review and its
dependency generation to the route handoff. The writer checks those
alongside the child review, listing, destination and verified control
in one D1 read transaction. The parent commit reuses its predicates.
An existing child receipt still needs current parent authority before
any route repair requested by the compound publication. Only the
change-set writer can commit its prepared child statements with the
parent transaction.

Lander uses the same reservation check with its active approval. Its
permission to use the matched review after manual expiry stays
specific to that job. Ordinary Sales continues to use the deadline
of its own review.

## A123. Evaluate Lander confirmation and lease deadlines in D1

Approval checks the stored review deadline in the transaction that
queues items and starts the job. An already accepted digest can return
its running state after the original confirmation deadline.

D1 issues item leases and evaluates their deadlines at each guarded
checkpoint. The initial ready state, digest and sealed plan are stored
together. An expired step cannot arm a DNS intent or change the
recovery checkpoint.

## A124. Discovery and execution share the Lander item lease

The worker claims an item before resolving its preparation listing
or discovering DNS. Both a successful checkpoint and a discovery
hold require the live lease and current preparation phase. The
release matches its own token. An older discovery cannot publish a
result into the checkpoint of its successor.

The work response is a hint using the existing step reference. It
checks the observed phase, sealed checkpoint, schedule and available
lease after opening or preparing the evidence.

## A125. Tenant work authority follows the hosted Lander operation

The tenant signs the available item checkpoint using its own key.
The checkpoint covers the job and item phases, listing, generation,
sealed payload and schedule. The gateway sends the opaque proof over
the existing signed controller service binding. The read checks the
exact checkpoint in D1 and does not hydrate portfolio documents.
The tenant also matches the checkpoint when claiming the next step
to consume the hosting result.

The scheduler checks both tenant authority and the workspace lease
at entry and before guarded hosting changes. Cloudflare and the two
databases commit independently. If admission closes before a call
starts, the controller clears its exact unsent intent. Calls already
sent use the existing readback and reconciliation paths.

An older tenant can still return work for native DNS steps. The
updated gateway waits for a tenant that supplies authority before
performing hosted changes. An older gateway can use the unchanged
step request during a rolling release. Update the gateway first
when the release requires the stronger hosting handoff immediately.

## A126. A Sales hostname detach keeps its revocation epoch until acknowledgement

The control row enters `detaching` at the next epoch. This
immediately removes routing eligibility, invalidates the previous
activation challenge and reserves the hostname during revocation.
Manual detach, maintenance and Lander cleanup use the same
controller. Retry sends the same disabled binding at the saved
epoch. The tenant accepts a replay of the exact epoch and rejects
an older epoch once a newer binding owns the hostname.

The controller releases only claims for the same workspace and
listing through the epoch before revocation. It stores `detached`
after the tenant acknowledges the disable and the claim release
succeeds. Lander then cleans its retained provider resources.
An explicit retry of a retained older `detached` row can replay
the same disable for recovery. The bounded maintenance query
resumes new pending rows even if their host leaves the activation
allowlist. A gateway rollback can leave pending rows for the
updated maintenance controller to resume.

## A127. The deletion operation owns the exact removed domain set

The core domain deletion returns its unique canonical names.
The Worker passes them to Sales and notifications and can
acknowledge them to the gateway in a negotiated internal header.
The header has one position per validated request name and is
bounded by the existing bulk deletion limit. The public response
keeps streaming the existing event history.

The gateway records the listing and hostname epochs it observed
before dispatch. Only a successful response with a valid receipt
can detach rows that still match that observation. Retained names,
newer epochs and pending revocations keep their current states.
Older tenants continue to serve deletion and event history. The
updated gateway skips immediate hostname updates until a tenant
supplies the receipt. Ship the gateway first to stop the former
request-based detachment during a mixed-version rollout.

## A128. Acknowledged Sales detach commits binding and claim in one transaction

Both the tenant disable acknowledgement and the domain deletion
receipt finish through the hostname claim owner. The exact
hostname, workspace, listing and observed epoch select each
eligible control row. The same selection releases held Sales
claims through the previous epoch and commits the detached state
in one D1 transaction. Large selections use bounded SQL
parameters within that transaction. A failed write rolls back
both changes across all segments.

An acknowledged deletion can reconcile a retained detached row
without advancing its epoch. A newer binding or a claim outside
the exact workspace, listing and epoch range is preserved. The
existing fallback for control databases without the claim table
still commits the binding state.

Sales claim acquisition matches the exact current registry
generation in the write itself. A paused activation cannot
acquire an old claim after detachment.

## A129. Sales provider mutations revalidate the current hostname claim at dispatch

Sales claim acquisition and dispatch share the open workspace
and exact binding generation rules. When the claim table exists,
dispatch also requires the held Sales claim for that generation.
The pre-claim schema keeps its exact registry check.

Provider reads can gather observations. Create, certificate
refresh and tenant enablement revalidate before sending, after
any asynchronous discovery. Lander dispatch also keeps its
existing work and workspace checks. A rejected certificate
attempt clears its exact unsent marker. Once a request may have
reached the provider, the existing readback and reconciliation
rules apply.

## A130. Sales hostname creation consumes one retained intent per binding epoch

The ordinary Sales controller records a unique creation intent in
the current control plan after empty provider discovery. Only the
caller that acquired that intent can dispatch the create. Dispatch
revalidates the intent alongside the binding epoch and claim.
The current gate clears only a matching intent when it can prove
the request never left the controller.

An uncertain create retains the intent while subsequent attempts
read the provider. A single matching hostname can reconcile the
binding, and the controller records its provider ID before later
verification. Concurrent callers can continue through readback as
soon as the provider is visible. The intent stays private to the
control plan. Lander keeps its own exact preparation intent, and
the two creation paths exclude each other for the same binding.

## A131. Replacing a Sales plan preserves pending provider creation

The plan writer checks the expected binding epoch, state,
provider ID and creation marker in the same D1 update.
Concurrent activation therefore cannot lose its creation intent
to an older plan write.

An unresolved creation holds across detach and plan replacement.
The same workspace and listing can recover it by reading one
matching provider hostname. A replacement after that readback
carries the provider ID into the new plan. Lander and Portfolio
admission preserve unresolved Sales ownership, even when tenant
routing has been detached. Proven unsent work can clear its exact
marker after the binding epoch advances.

## A132. Sales maintenance resolves detached creates from the retained binding

The existing bounded maintenance queue includes detached Sales
rows with an unresolved creation intent. It observes the provider
from the retained binding, including after listing deletion.
Empty or ambiguous observations preserve the intent and retry
schedule.

A single matching resource can record its provider ID only if
the workspace is still open and the workspace, listing, epoch,
detached state and creation intent are still current. The row
stays detached. Readback evidence remains private and the same
binding can retain the observed ID when it is explicitly planned
again. Ordinary detach of an already settled binding permits a
fresh plan.

## A133. A missing retained Sales provider ID needs exact hostname evidence

Only Cloudflare's structured HTTP 404 with custom-hostname code
1436 sends a retained Sales ID to reconciliation. The controller
uses exact hostname discovery for activation and recovery. A
unique replacement can update the current binding. A consistent
empty result lets the current binding reserve one new create.
Malformed, partial or conflicting responses retain the evidence
for the next check. [Cloudflare custom hostname status codes](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/reference/status-codes/custom-hostnames/) · [List Custom Hostnames](https://developers.cloudflare.com/api/resources/custom_hostnames/methods/list/)

Recovery matches the exact retained ID and binding epoch in
D1. Subsequent claim receipts, certificate attempts, routing
admission and activation checkpoints also match the provider ID.
Lander-owned bindings continue through their qualified
preparation and recovery workflow.

## A134. Custom hostname creation uses one provider rejection contract

Sales, Lander and Portfolio use the same documented HTTP status
and API code pairs. A structured response can release a create
intent when every error establishes an input, authentication or
entitlement rejection and the response carries no resource
receipt. The next normal attempt still checks its authority,
provider discovery and capacity. Duplicate, malformed, conflicting
and uncertain results retain their existing recovery state.
[Cloudflare custom hostname status codes](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/reference/status-codes/custom-hostnames/)

## A135. Worker route creation preserves unconfirmed operations

Portfolio and Lander read Worker route create receipts through
one bounded decoder. The documented HTTP 200 response must
carry a successful, complete route ID, pattern and script
without conflicting errors. The owning controller checks the
exact expected pattern and Worker. Other replies preserve the
durable operation. A subsequent visible route needs ownership
reconciliation before adoption. [Cloudflare Create Worker Route](https://developers.cloudflare.com/api/resources/workers/subresources/routes/methods/create/)

Portfolio revalidates the workspace, binding epoch, DNS check
generation, certificate, held claim and exact operation after
route discovery. An unsent operation can close if authority
changes. A valid receipt from a request already sent can still
be stored for the same detaching operation so cleanup can
remove that exact route.

## A136. Portfolio certificate and route creation share the dispatch fence

Both create paths require the open workspace, held claim, exact
binding epoch, plan revision, check generation, operation and
provider checkpoint. Certificate creation runs that check after
the capacity read, at the last handoff before provider dispatch.

An unsent operation can close when authority changes. A
confirmed certificate receipt can still be stored for the same
operation after detach starts, so maintenance can clean up the
exact retained certificate.

## A137. Certificate removal requires exact Cloudflare evidence

Portfolio and Lander use the same custom hostname removal
evidence. A delete receipt with the exact retained ID or a
structured HTTP 404 with custom-hostname code 1436 confirms
absence of that resource. An ID-less success triggers exact
by-ID readback. Conflicting IDs or ambiguous errors leave
certificate cleanup unconfirmed. [Cloudflare custom hostname status codes](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/reference/status-codes/custom-hostnames/) · [Delete Custom Hostname](https://developers.cloudflare.com/api/resources/custom_hostnames/methods/delete/)

Lander preparation can recover positive visibility by finding
the same ID and hostname in its provider list. That read-only
fallback is separate from destructive cleanup. Portfolio keeps
the detaching row and its claim until the certificate handoff
completes.

## A138. Lander owns the claim until provider cleanup completes

Tenant routing revocation and detach completion are distinct.
Manual Sales revocation, Sales maintenance and a tenant deletion
receipt keep the Lander state detaching while its retained
provider resources need cleanup. The Lander restore checks the
exact claim, connection generation and resource IDs before
provider writes.

Successful cleanup clears the retained resource IDs and releases
the prior claim through the shared D1 completion transaction.
Legacy detached rows with resource IDs can recover their earlier
claim only when the registry still identifies the same Sales
lineage. A later Portfolio or Sales owner keeps its claim and
resources.

## A139. Worker route removal uses exact receipts or a complete zone list

Portfolio and Lander read the same documented single-page
Worker route list. The existing route must match the retained
ID, pattern and Worker before either controller sends a delete.
A documented HTTP 200 receipt with the exact route ID confirms
the delete. An ID-less success requires another complete list
showing absence of that ID. A complete initial list can also
confirm an earlier removal without sending again.

Partial responses, contradictory list metadata, unstructured
errors and mismatched receipts retain the cleanup state. [Cloudflare Delete Worker Route](https://developers.cloudflare.com/api/resources/workers/subresources/routes/methods/delete/) · [Cloudflare List Worker Routes](https://developers.cloudflare.com/api/resources/workers/subresources/routes/methods/list/)

## A140. Lander restoration retains exact listing-deletion authority

The Sales deletion transaction records a private retirement receipt
for the exact Lander item, listing and domain. Restore uses that
receipt only for the retained checkpoint, while current DNS still
matches its saved account, zone and nameservers. Current transaction
evidence and changed DNS records retain their protective holds.

Both restore paths recheck the current listing authority before
dispatch. An acknowledged retirement requires an absent listing
and domain successor. A live-listing restore still needs the
original listing and its current observation. Forward DNS work
keeps its own listing and publication checks.

Current tenant D1 owns the receipt. It follows the exact live
job and is classified with Lander infrastructure for maintenance.

## A141. Lander forward hosting requires the current Sales listing

The scheduler, hosted authority reader and lease claim use the
same listing predicate. Bound forward work needs the original
listing and domain. A retirement receipt stops forward work
even when another listing reuses the old ID. The scheduler
holds a stale item when it reaches the due queue.

Deleting an existing listing also retires unbound frozen work
for its exact domain. Discovery creates any missing draft inside
the current item and listing guard. This prevents a suspended
discovery request from recreating the removed draft. Restore
continues through the retained recovery state.

## A142. Lander approval rechecks ready listings in D1

The approval transaction combines the exact manifest and
confirmation deadline with the current listing predicate for
every ready item. A missing, mismatched, unbound or retired
listing leaves the reviewed manifest unqueued. The comparison
applies at commit, including when a deletion races approval.
Preexisting held items stay outside the queue, and retries of
an already accepted manifest retain their existing result.

## A143. Lander forward authority follows the reviewed Sales revisions

The sealed item plan owns the reviewed terms. D1 indexes its
listing, draft revision, publication revision and optional
private publication review against the item generation and
plan digest. The same transaction records the ready state and
its lookup, including when certificate rotation requires a
revised plan. Existing jobs can recover missing lookups from
their authenticated plan and exact item checkpoint.

Approval checks every ready item's exact revisions inside the
queue transaction. Scheduling, hosted authority validation
and lease acquisition use the same revision predicate for
forward work. A private target can proceed while its original
Sales review is unconsumed. Once a page is published, its
revision must match the reviewed target. Restore keeps its
own listing and DNS authority, and DNS dispatch still checks
the current publication and operational revision.

## A144. Lander forward work requires an eligible Sales publication

The Lander controller uses the same published-page predicate
at approval, approved-work issuance, hosting validation, lease
claim and DNS dispatch. A matching page must currently be available.
DNS dispatch additionally rechecks the operational revision
observed for that specific write.

First publication checks the operational revision carried by
its exact, unconsumed Sales review. Sales owns that revision
even when the Lander plan was sealed after an earlier listing
read. The shared review matcher binds the listing and the draft
and publication revisions. The tenant recovers the derived
operational revision from that review for existing plans,
reading each approval page as a batch.

The forward rules also apply to certificate re-review and the
private publication transaction. Restore keeps its existing
authority and can run before migration `0017` is installed.

## A145. Sales reconciliation commits against its observed state

Reconciliation reads the approved source revision, availability,
operational revision and control expiry before observing a listing.
It writes the result only while those values still match. Publishing
rotates the operational revision, and a control renewal can advance
the expiry while keeping the revision stable. The same comparison
therefore protects both writers.

When the listing has no retained approved source, reconciliation
uses the legacy draft and also checks its revision. Private edits
still leave the approved source authoritative when it exists.
A displaced observation is dropped without replaying its request-local
provider evidence.

## A146. Tenant DNS control changes follow public Sales eligibility

The tenant lease store owns the current DNS receipt and its
publication effects. Page reads, directory discovery, inquiry
admission and control transitions use the same public availability
states. Renewal extends control for eligible pages and leaves the
published terms, revision and current availability intact. Loss
and a newly required review remove public eligibility in the same
transaction that accepts the observation.

A new loss also advances the operational revision on a private
draft while preserving its availability state. A prepared Sales
publication cannot commit using the earlier proof. Further
observations of the same loss avoid invalidating private drafts
again. A restored DNS proof still requires fresh publication.
Prior receipt replays remain acknowledgements and never apply
their old effects to a newer publication.

## A147. New public inquiries check eligibility at the D1 write

The inquiry transaction compares control expiry and, for an
offer, price-source expiry with the SQLite clock. The exact
publication revision and eligible availability are checked in
the same guard. A failed guard saves no inquiry, verification
token or outbox entry.

The request timestamp still records creation metadata. Exact
retries of a previously accepted inquiry return its receipt.

## A148. Sales delivery leases use the D1 clock

The Sales outbox issues leases and calculates retry deadlines
with the SQLite clock. A single live-lease predicate protects
ordinary and reply-address claims as well as acknowledgements.
The reply-address transaction also checks the grant deadline
before it records the claim and inserts the grant together.

Leasing and maintenance share the same expiry statement.
An expired lease goes to the existing unknown state and
remains outside the automatic retry queue. A157 later
distinguishes expired reservations that never received a claim.

## A149. Portfolio notification claims and receipts follow durable state

The tenant notification store uses SQLite time to issue and
check delivery leases. A claim or stale-content suppression
requires the matching live lease. Expiry permits a new lease
for unclaimed work and preserves claimed work as unknown.
Previously claimed attempts retain their late receipt path.

One D1 batch records an acknowledgement and updates the
associated events from its persisted state. A failed event
write rolls back the acknowledgement. An exact receipt retry
also repairs pending events left by older versions. Pre-send
acknowledgements require a live lease while an exact retry of
an already recorded outcome still returns its receipt status.

## A150. Hosted notification acknowledgement recovery is independent of sending

The control ledger stores the classified provider outcome and
its acknowledgement status. Gateway migration `0030` adds
the acknowledgement queue, and backfills legacy accepted,
retryable and failed outcomes with known provider provenance.
Legacy unknown and suppressed outcomes retain their original
ambiguity. Rows from an older gateway during rollout remain
eligible on the same provenance rule.

A scheduled pass replays up to five exact outcomes for open
workspaces. Opt-out and the mail gate govern sending and do
not prevent acknowledgement recovery. Transport failures keep
their receipt pending with a five-minute delay. Explicit tenant
rejection is retained as a separate resolution. No recovery path
opens a delivery claim or calls the provider.

## A151. Portfolio notification send admission follows current recipient authority

The gateway uses one recipient predicate at selection, attempt
reservation and final provider admission. It binds the reviewed
preference revision, current owner address, verified recipient
hash and open workspace. The final read follows tenant claim
and message preparation and includes the exact sending attempt.

A lost admission records known suppression on the attempt and
uses the existing tenant acknowledgement workflow. The weekly
delivery checkpoint advances on provider acceptance.

## A152. Sales email shares the verified workspace recipient boundary

The hosted dispatchers share one open-workspace and verified
recipient query. Sales binds the current owner address and
verification hash again after tenant claim and checks the exact
sending attempt. Seller inquiry preferences apply to seller
alerts. Buyer verification and replies keep their own rules.

A denied provider admission records known suppression on the
existing attempt and acknowledges the outcome to the tenant.

## A153. Sales acceptance recovery binds the original claimed lease

The tenant retains the lease identity on a claimed send when
it expires or becomes accepted. Normal acknowledgements still
require a current lease. The signed acceptance-only path matches
the exact outbox item and original claim. An accepted replay must
also match the saved provider receipt.

Control migration `0031` adds an indexed acknowledgement queue
for saved provider acceptances. The gateway replays up to five
receipts independently of send admission. A transport failure
backs off. A tenant rejection leaves the provider outcome
and the rejection in the ledger. Historical rows whose lease
identity was already erased lack the evidence for automatic
reconciliation.

## A154. Sales rate-limit recovery requires explicit provider evidence

The gateway and tenant share the two recoverable rate-limit codes
and the one-hour retry delay. The gateway can replay either an
acceptance or an explicit rate-limit rejection for the original
claimed lease. Ordinary acknowledgements still require a current
lease. Late recovery and exact replay preserve the attempt limit.

Recovery rechecks the lead, recipient suppression and exact buyer
link, including its validity at the scheduled retry time. Claiming
the retry checks the same send conditions again. A replaced or
short-lived link remains suppressed. An ambiguous provider outcome
stays unknown.

Control migration `0032` extends the due index to retryable
receipts. Both gateway generations can query the index during
rollout. The new signed retry route applies the shared code contract.

## A155. Sales terminal receipts resolve the original claimed send

Provider classification and tenant receipt validation use one
outcome contract. The signed recovery routes share a single
store transition for accepted, retryable and terminal results.
Definitive suppression or rejection matches the exact original
claim and stays terminal. Exact replay preserves the stored
timestamp and conflicting evidence is declined.

Control migration `0033` widens the due index for known
terminal receipts. Earlier gateway queries continue to use
the same index within their supported outcome scope.

## A156. Known unsent Sales attempts carry explicit gateway evidence

When the final gateway admission declines a claimed send, the
control ledger records a pre-send suppression decision and an
empty provider receipt. A signed terminal replay matches the
original tenant claim. Immediate acknowledgement and delayed
recovery use the same exact evidence.

Control migration `0034` allows this separate evidence in the
existing due queue. Earlier gateway versions can still query
the index within their provider receipt scope. Migration leaves
historical suppressed rows with empty receipts unclassified.
The tenant matches the retained claim, terminal state and empty
provider receipt when it receives the same evidence again.

## A157. Sales reclaims expired reservations that never received a send claim

The hosted Sales dispatcher requires a successful tenant claim
before provider dispatch. Both claim paths persist that boundary
under the live D1 lease. The expiry statement returns unclaimed
reservations to retryable, releases one unused attempt and
invalidates the old lease identity. Claimed work retains its
unknown outcome and original recovery identity. Historical
unknown rows remain evidence holds.

## A158. Sales charges attempts at the durable send claim

Ordinary and reply-address claims increment attempts in the
same write that records the claim. Pre-claim deferrals leave
new lease counts intact and preserve their retry delay. The
fifth claimed attempt still caps retry. A158 replaces the
new-lease reservation accounting documented in A157.

Tenant migration `0018` adds the lease identity that is
counted at claim. A pre-upgrade lease already reserved an
attempt, so claiming it does not charge again. Deferral or
expiry releases its existing reservation. Historical counts
are retained.

## A159. Email quota reservation admits every required bucket together

The hosted email budget owner builds shared campaign buckets
and reserves the complete set of counters in one D1 batch.
The first write checks every relevant limit against current
counts. A denied first write aborts the transaction using
the existing counter constraint.

Sales includes global, workspace and campaign quotas in that
reservation. Authentication includes its own limits and the
same campaign keys. Portfolio mail keeps its configured
headroom. An admitted attempt still charges its reservation
when the provider fails. Authentication retains its budget
retry guidance.

## A160. Email quota retention follows the shared budget owner

The hosted quota owner prepares expiry writes for both installed
email ledgers. The hourly gateway batch deletes rows past the
same cutoff. Live rows remain available for admission.
Campaign lifetime keys retain their usage even when an older
import stored a finite expiry.

## A161. D1 lineage follows bounded composed SQL fragments

The analyzer follows const aliases, concatenation and template
substitutions in prepared SQL. A typed array map joined with a
literal separator contributes possible table references from its
single synchronous return expression. The caller owns those
possible references. Custom methods, async callbacks and unused
templates outside prepare arguments stay outside that inference.
Computed statements remain visible for review.

## A162. D1 lineage recognizes SQLite token boundaries

The same scanner handles source statements, finite table slots
and trigger bodies. It consumes comments and quoted text as units
and interprets quoted table names at a table operand. SQLite
accepts single quotes at that position for historical compatibility.
Leading comments and comments between SQL tokens preserve the
statement's role. The report keeps its computed-site inventory for
references beyond the analyzer's static evidence.

## A163. Provisioning artifacts use the shared byte counter

Setup and recovery stream their immutable artifacts through the
same bounded chunk consumer as other Worker readers. The artifact
owner retains UTF-8 decoding, the deadline, cancellation and the
disposal of late service-binding responses. An expired read takes
precedence over stream completion and size errors.

The Park.io browser download executes in a separate CDP realm and
shares the Park.io size limit as a call argument. Sharing its
Worker implementation would require building or serializing code
across the browser boundary. Its self-contained read remains part
of the browser transport.

## A164. Finite D1 table slots use one SQL composition model

Literal SQL and possible references share the same sequence of
static strings and unknown expressions. The sequence comes from
templates, concatenation and const aliases. The scanner resolves
finite string types only where the surrounding SQL establishes a
complete table operand. Composed array fragments contribute
possible references when the insertion is outside quoted text.

The QA retirement allowlist is a literal tuple so its seven fixed
write targets are visible. Tables discovered from schema metadata
still require review at the computed site.

## A165. HTML text and quoted attributes share one encoder

The portable HTML encoder owns the five character-to-entity
mappings. Hosted pages, publication and Sales renderers, email
and MCP approval use it. Owner sites no longer import the
portfolio renderer for encoding. Sales converts nullish and
non-string inputs at its existing boundary.

URL validation, inline JSON encoding and trusted markup assembly
belong to their existing context owners.

## A166. Design tokens follow the surface that owns their role

The product's [visual direction](../../.impeccable.md) specifies
the hosted and managed presentation. The repository's [branding
policy](../product-branding.md) preserves the upstream site and
desktop identity. Six source scopes implement those decisions,
as recorded in the [inventory](inventory.md#design-token-owners).

Archivo uses the shared versioned asset. Color, spacing and font
fallbacks follow the surface's current role and CSS cascade. A
value shared by several selectors can be centralized when those
selectors represent the same approved role. A visual unification
across surfaces needs a reviewed palette and layout contract.

## A167. Known array arguments are outside D1 prepare lineage

D1 statements accept text. The Sales publication store also has
a `prepare` method, whose first argument is an array of review
items. The scanner uses the TypeScript argument type to omit
known arrays and tuples from the unresolved SQL inventory.
Unknown or otherwise opaque arguments still require review.

## A168. Sales backup and restore expose their bounded table sets

The existing restore column map supplies the table type used by
the export reader and restore insert writer. Data probes and
replacement deletes retain literal tuples with their existing
feature gates. The lineage scanner inspects mapped SQL when all
branches of the source type are arrays or tuples. It continues
to report those prepares as computed for review.

## A169. D1 lineage follows the one-argument prepare contract

Both Worker binding definitions declare one SQL argument.
Calls with multiple explicit arguments use a different prepare
contract. The scanner retains spread arguments whose final
argument count or SQL text remains unknown.

## A170. Runtime policy follows authenticated and stateful boundaries

Hosted sign-in owns account admission and account-session cookies.
The tenant Worker selects and validates its configured auth mode,
including signed gateway requests. Its configuration declares the
required proof material for that mode.

Marketplace attempts share a transport retry loop. Hosted signed
observations renew their proof and cancellation per attempt.
Sales delivery persists its retry authority in tenant leases and
hosted receipts. Tenant sync diagnostics record source attempts.
Gateway observations record read and validation outcomes.

The D1 report retains runtime schema discovery, conditional SQL and
manifest-driven bootstrap as computed evidence. The corresponding
feature owners control their runtime admission and table choices.
