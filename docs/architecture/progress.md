# Architecture progress

## 2026-11-28

- Created an isolated worktree from hosted main `c1846066`. Mapped entry
  points, source imports, durable state ownership and release boundaries.
- The baseline AST scan found two runtime strongly connected components:
  hosted notification settings and sales delivery, and the core registrar
  and bulk-job component. It also surfaced three type-only components.
- Migrated verified recipient ownership across every hosted caller. The
  existing notification, sales delivery, passwordless, public route, lander
  service and inquiry suites established a baseline of 131 passed, one
  skipped. Added a saved-row compatibility case using a fixed v1 hash.
- Added the graph and architecture check to CI. The check accepts the current
  source and rejects both edges of the hosted notification cycle on the
  original source. The core cycle remained tracked in the work queue at that point.
- Verified the migration with typechecking, ESLint, the pinned engine, the
  hosted gateway dry-run, and the existing security and relay checks. The
  repository suite passed 3,517 cases with two skipped and two Worker fixture
  timeouts at four workers. Both affected files passed a serial rerun (92
  cases). The guard also rejected a type-only renderer alias from core in
  an isolated probe.
- Added a defer/resume test through the normal portable API. The first run on
  the old implementation passed all 60 focused cases, including the new
  regression. Moved the decision to the background orchestrator and routed
  both the API and Worker schedule through it. Removed the final runtime
  cycle and its nine-edge allowance. Rebuilt the matching managed engine
  and web artifacts as `2.2.2-hosted.18`.
- The new source and engine passed 65 focused core and artifact tests.
  The current graph contains zero runtime cyclic edges without an
  allowance, and reports the remaining type-only edges separately.
- Verified six cookie-selection cases on the old gateway, including local
  HTTP with no configured canonical origin, and exact-name and duplicate
  precedence on HTTPS. Moved hosted cookie policy and new-session expiry
  into one module and migrated all production readers and issuers. A lint
  probe confirmed a hard-coded hosted cookie outside its owner is rejected.
- Hosted typecheck and lint passed. The gateway dry-run and seven focused
  hosted suites passed after migration, covering 143 cases across session
  handling, tenant isolation, notifications, Park.io and hosted MCP.
- Migrated the three remaining type-dependent strongly connected components
  in the table components and shared contracts. The original nine source
  suites passed 81 cases. The expanded guard detects the old edges and the
  new graph reports zero cycles with or without type references.
- The same nine suites passed 81 cases after the type moves. The pinned
  `2.2.2-hosted.19` package passed provenance checks. Its Worker bytes match
  `.18` after normalizing the injected version and source digest. All web
  asset hashes and the engine type contract match exactly. The intermediate
  local archive stays available through its commit.
- Local repository verification passed with 325 test files, 3,521 cases
  passed and two opt-in browser cases skipped by the default command.
  The separate security and relay suites each passed four cases. Typecheck,
  lint, changelog, architecture and all CI dry-run bundles passed. The
  final graph covers 676 source files and 2,853 resolved import edges.
- Ran the opt-in referral handoff and Sales Inbox case in desktop and
  mobile Chrome against the disposable local fixture. The manual account
  QA server remains a separate opt-in fixture. Repository CI configuration
  is updated. Verification in this worktree used local fixtures and builds.

## 2026-11-28 continuation

- Established the exact private and public MCP wire responses before editing.
  Two private tool groups and the hosted catalog now share the same JSON
  text encoder. Migrated provider, write service and demo terminal failures
  to one constructor. The post-change focused run passed 229 cases, and the
  local hosted MCP route verified compact JSON and unavailable-listing errors.
  Typecheck, lint and architecture checks passed. The engine was rebuilt and
  verified as `2.2.2-hosted.20`.
- Consolidated portfolio suffix parsing in the existing shared TLD module.
  Moved pricing, exports, publication workspace, sales, demo and renderer
  callers, including handwritten inline extraction. The CSV baseline covered
  compound and IDN suffixes before editing. Afterward, 226 focused cases
  passed, including case-preserving display and explicit suffix
  normalization. Architecture and the pinned `2.2.2-hosted.21` engine checks
  passed.
- The npm file pin now selects the engine build version. Verification checks
  agreement with the lock, and the standalone source carries the same
  version without a recursive dependency. All six integrity tests passed.
  Independently extracted the `2.2.2-hosted.22` source, installed from its
  lock offline and rebuilt it. The version, source hash, Worker hash and
  engine contract version matched the original artifact.
- Established the five public font responses before migration. The shared
  asset now supplies every versioned response and the hosted forwarding
  file is gone. The same five-entry test confirmed the font hash and cache
  directives. It also caught a lost gateway middleware header during the
  refactor, so the gateway retains Hono's context-aware response. Engine
  `2.2.2-hosted.23` includes the new asset handling.
- Rebuilt the final `2.2.2-hosted.23` artifact from its extracted source
  with the same dependency lock. The source and Worker hashes matched.
  The dependency graph still has zero runtime and type import cycles across
  677 source files and 2,872 resolved imports. An independent topological
  check also visited all 677 files.
- The full local run passed 3,526 cases across 326 files with two opt-in
  browser cases skipped by default. The separate desktop/mobile referral
  case passed, and the manual account QA server remains opt-in. Typecheck,
  ESLint, changelog, engine admission, seven Worker dry-runs, three web
  builds, and the security and relay suites passed locally.

## Desktop and marketplace continuation

- Removed 104 duplicated preload request bodies and moved their dispatch onto
  the channel owner shared by preload and Electron main. A separate build
  comparison matched 936 synthetic invocations and all six subscriptions,
  including the desktop proxy option and Electron event stripping. The pinned
  `2.2.2-hosted.24` Worker and web assets match the previous artifact after
  normalizing the injected Worker version and source digest.
- Replaced the replicated marketplace ID checks with one ordered list.
  The type, API argument schema and three MCP filters derive from it. The
  registry now requires every ID and verifies the ID inside each entry.
  The same 113 focused cases passed before and after the change, including
  registry and real tool schema acceptance. Typecheck, lint, architecture
  and admission of the `2.2.2-hosted.25` engine passed.
- Unified market wire record and string conversion, and moved three
  provider clients to one ordered batch partitioner. The baseline passed
  283 client and adapter cases. After migration, those and two focused
  wire-value cases passed, including the existing provider batching checks.
- Reproduced staging retention on an isolated failed engine pack. The
  missing Worker entrypoint produced its normal error and left an engine
  directory under the fixture's temp root. The new cleanup passed the
  regression, and real successful packaging left no engine staging
  directory. All seven packaging tests passed and `2.2.2-hosted.27` passed
  engine admission.
- Mapped all 40 portable namespace owners and their cache and local flags.
  An independent TypeScript scan matched the executable inventory exactly.
  Added CI checks for unique stable names and fixtures that exercise alias
  resolution, duplicate owners and computed names.
- The first full run hit local `EADDRNOTAVAIL` while Miniflare opened
  loopback connections. The two affected hosted files passed all 40
  cases when isolated. The complete serial rerun then passed 3,539 cases
  across 329 files, with two opt-in browser cases skipped. No runtime
  change was needed to obtain that result.
- Security and relay suites passed four cases each. Typecheck, lint,
  changelog validation, seven Worker dry-runs, three web builds and the
  Vite preload build passed locally. The final graph resolved 681 source
  files and 2,884 imports with no static runtime or type cycles.
- Removed three staging copies matching this worktree's package
  provenance, reclaiming 57,599,392 bytes. The durable package receipts
  remain in the corresponding Git commits.

## Cold storage and D1 continuation

- Extracted the durable MCP storage contract from the OAuth service,
  migrated Worker preflight and Electron legacy readers, and removed the
  credential service's name forwarding. Existing pairing keys, expiry
  semantics and the fail-closed enable setting are preserved. All 74
  tests passed before and after the change, with two added fixtures for
  the cold read budget and desktop file migration. Architecture checks
  reject transitive stateful dependencies on both cold paths, and the
  pinned `2.2.2-hosted.28` engine passed admission.
- Migrated every Worker construction of the tenant data cipher to the
  same key helper. Bootstrap and preflight now use the same encrypted D1
  opener. The old boundary passed 97 tests, and the new path passed 98,
  including an actual SQLite test of an envelope produced by the old
  derivation and its preserved raw view. Startup, root rotation, restore
  and separated feature store checks passed. The `2.2.2-hosted.29`
  artifact passed engine admission.
- Consolidated eleven strict table probes and three application table
  enumerations. SQLite fixtures verify absent migrations, views and exact
  private prefixes. The six baseline suites passed 138 cases. The
  post-change suites passed 178 cases, with one opt-in browser fixture
  skipped. The `2.2.2-hosted.30` artifact passed engine admission.
- Added the direct D1 lineage command and owner guide. Independent
  migration replay counts agree on 41 tenant tables and 61 control-plane
  physical tables, including five FTS shadows. The report also resolves
  the publication generation's trigger writers and the inquiry table rebuild.
- Bound the maintenance filter from its canonical six-namespace policy and
  migrated notification backup, renewal decisions and sync monitor reads to
  durable name and key definitions. The new test inserts 606 ignored rows
  and preserves the empty revision. The focused maintenance, backup,
  notification and monitoring suites passed 71 tests, with one opt-in
  browser test skipped. The `2.2.2-hosted.31` engine passed admission.
- Re-checked all 40 portable namespace names, owners and flags against the
  prior inventory and both physical D1 table inventories against independent
  migration replay. They matched, and the migration streams are unchanged.
- Added typed constant resolution to the D1 audit and shared compiler
  setup with the existing architecture and namespace checks. The updated
  report reduced computed prepare sites from 56 to 40 while preserving
  schema definitions and trigger provenance. The fixture verifies an
  imported query is attributed to its caller and an unresolved dynamic
  statement stays visible. Both audit suites passed all five cases.
- The first full run exposed two fixtures still asserting retired
  implementation details. The publication concurrency fixture now opens
  an encrypted in-memory store through the new factory contract. The
  sync monitor fixture checks the exact bound namespace and key. All 29
  targeted cases passed after adjusting the fixtures. The repacked
  `2.2.2-hosted.32` Worker matches `.31` after normalizing the injected
  version and digest. Web assets and engine types match byte for byte.
- The full serial run on the corrected storage revision passed 3,548
  tests across 331 files, with two opt-in cases skipped by default.
  The separate Chrome referral handoff passed. Security and relay suites
  passed four tests each. Typecheck, lint, changelog, seven Worker dry-runs
  and all three Web builds passed locally.
- Audited the leading dynamic D1 call sites during that run. The admin
  list, refresh and profile reads now use one account read model. The
  isolated admin baseline passed all 18 cases, and the post-change admin
  and lineage suites passed 20 cases. Hosted typecheck, targeted lint
  and the final gateway bundle passed. The lineage report has 38 remaining
  runtime-fragment locations, and the dependency graph covers 686 files,
  2,909 edges and 40 namespace owners without static import cycles.

## Sales restore and QA cleanup continuation

- Moved Sales replacement SQL below the backup decoder. Row arity follows
  its table's column definition, and the same batch retains bounded payloads,
  optional table handling and ordered deletes. Added a real D1 rollback
  fixture, confirmed it on the previous implementation and passed all 98
  Sales, Lander and publication backup cases after migration. The pinned
  `2.2.2-hosted.33` artifact passed admission.
- Extracted the QA identity contract and control-plane store. Creation,
  scoped reference scanning, freeze and retirement retain their current
  transactions. The five-column fixture independently verifies that
  unknown references hold before provider removal. Both baseline and
  refactored QA, alarm and RPC suites passed all 27 cases. Hosted typecheck,
  targeted lint and the provisioner dry-run passed.
- Extracted a read-only QA tenant inspector from provider reconciliation.
  A new lease fixture demonstrates that the schema and lease count are
  read again after the first drain wait. The refactored QA, alarm and
  provisioning RPC suites passed all 28 cases. Hosted typecheck,
  targeted lint and architecture checks passed.
- Moved the remaining direct D1 queries and checkpoint writes out of the
  QA workflow. The transport fixture observes the durable attempt and
  absence records before each simulated provider delete. The baseline
  proved the order and all 29 QA, alarm and provisioning RPC cases passed
  after the change, with hosted typecheck and targeted lint.
- Extended D1 lineage with finite type-constrained template table targets.
  The report identifies seven possible Sales restore insert targets and
  retains all 40 computed sites. The fixture distinguishes a finite target
  set from an arbitrary string and an identifier joined with a suffix.
  Both architecture and lineage suites passed five tests.
- Migrated allocation, recovery and QA cleanup to one Cloudflare account
  transport and success-envelope decoder. A recovery baseline verified
  distinct HTTP and settings errors before tenant qualification. All 56
  provisioning, recovery, QA, RPC and transport cases passed after all
  three callers moved. The account endpoint and bearer construction now
  each have one source owner.
- The QA run contract now owns the three-attempt limit used by failure
  persistence, expiry selection and alarm rearming. The 28 D1 and native
  alarm cases passed before and after the change. The expiry selector
  respects the exact due time and attempt cutoff, and the alarm uses the
  saved retry time. The affected provisioner bundle passed its dry-run.
- The first serial full run passed 3,559 cases and exposed one lineage
  test that exceeded Vitest's default five seconds during its real
  repository scan. The same scan passed in isolation. The two lineage
  fixtures now use one asynchronous CLI runner with a 12-second child
  deadline inside their 15-second test windows. The architecture and
  lineage suites passed all five cases with their existing assertions.
- The engine archive comparison against `.32` found 806 identical files,
  no removed paths and only the Sales restore source, its fixture, bundled
  engine and package provenance changed or added. Both migration streams
  have an empty diff against the start of this continuation.
- The final serial run passed 3,560 cases across 332 files, with two
  opt-in cases skipped by default. The separate desktop and mobile
  Chrome referral and Sales Inbox case passed. The security and relay
  suites passed four tests each. Typecheck, lint, changelog, engine
  admission, seven Worker dry-runs and the Web, Demo and site builds
  passed locally. The graph covers 691 source files, 2,924 import edges
  and 40 namespace owners, with zero runtime and type-only import cycles.

## Hosted Cloudflare control-plane transport

- Established an 87-case baseline across Sales, Lander and portfolio domain
  routes, then migrated all four hosted zone callers. All 88 post-change
  cases passed. The new transport fixture pins the exact credential, URL,
  manual redirect, ten-second deadline and JSON handling. The architecture
  and D1 suites passed six cases, including the new check that permits the
  two hosted endpoint owners and rejects a third. Hosted typecheck and
  targeted lint passed.
- Centralized the Sales and portfolio zone credential rules. A fixture
  proved that uppercase, whitespace, missing zone and empty token inputs
  fail both readiness and provider calls without a request. The valid pair
  still passes both. All 33 focused cases passed before the change and all
  89 affected hosted cases passed afterward, with typecheck, lint and the
  architecture check.
- Migrated the duplicated UTF-8 loops in scan, Sales inspection, Lander
  hosting and DNS, RDAP and DNSSEC to one shared reader. Hosted referral
  routes now import the reader directly. The baseline and post-change
  suites each passed 186 cases with one opt-in case skipped. Split UTF-8,
  exact limits, overflow, failed cancellation and Sales fallback on an
  oversized reply were covered. Typecheck, lint and the architecture
  check passed for the changed source.
- The rebuilt `2.2.2-hosted.34` package passed engine admission. Its Web
  assets matched `.33` byte for byte. Both D1 migration streams have an
  empty diff against the start of this continuation.
- Audited the next Park.io syntax migration. The current Active and pilot
  validators returned identical outcomes for 19,608 inputs covering quotes,
  commas, line breaks, spaces and byte-order marks. The workflows retain
  distinct column and row policies. Publication imports also accept mixed
  separators and have their own compatibility contract.
- The final local suite passed 3,566 cases across 334 files, with two
  default skips. The separate desktop and mobile Chrome referral and
  Sales Inbox case passed. The security and relay suites passed four
  cases each. Typecheck, lint, changelog, Web, Demo and site builds and
  seven Worker dry-runs passed. The dependency graph covers 694 source
  files, 2,940 edges and 40 namespace owners, with zero runtime or
  type-only import cycles. The D1 report retains 40 computed sites.

## Park.io CSV and bounded body ownership

- Merged the mirrored strict CSV quote scanner and duplicate Park.io
  budgets. Pilot inspection now parses its input once and derives
  counts from the validated rows. The comparison against the old
  scanner matched on all 19,608 inputs. The local Park.io and CSV
  baseline passed 136 cases. After migration, all 142 cases passed,
  along with typecheck, lint and the architecture check.
- Unified stream byte counting and assembly across Park.io, Dynadot,
  changelog, local MCP and the proxy scheduler, and reused the same count
  in the shared incremental UTF-8 decoder. The baseline and migrated
  suites each passed 103 cases. Added fixtures prove that Park.io reports
  an oversized body before decoding bad bytes, and preserves the existing
  missing-body and malformed-text outcomes. Typecheck, lint, architecture
  and engine package validation passed. `.35` and `.36` record the two
  independently verified engine revisions.
- Bound browser HTTP requests to shared method names, arguments and
  results. The baseline reproduced the exchange-rate call returning
  application settings. The new type contract rejects the old mapping.
  A signed local browser-client-to-tenant fixture returned the exact rate
  row seeded in D1. All 34 focused cases passed, including optional slots,
  connection response negotiation and pricing polling. The `.37` engine
  package passed admission.
- Audited all 104 desktop and Worker request names against the browser.
  Removed 91 duplicate direct bindings by deriving them from the existing
  registry. Kept 13 explicit browser overrides and six subscriptions. The
  before and after fixture replays each direct route and argument tuple.
  The 18 browser baseline cases passed, and 34 browser, preload, upstream
  parity and signed tenant cases passed after migration. The `.38` engine
  package passed admission.
- The final local suite passed 3,578 cases across 334 files, with two
  opt-in cases skipped by default. Desktop and mobile Chrome referral
  and Sales Inbox verification passed separately. Security and relay each
  passed four cases. Typecheck, lint, changelog, the Web, Demo and site
  builds, and seven Worker dry-runs passed. The architecture graph has
  695 source files, 2,948 edges and 40 namespace owners, with zero runtime
  and type-only cycles. The D1 migration streams are unchanged and the
  lineage report still records 40 computed locations.
- Audited the next renderer state batch. The same seven portfolio fields
  are written by five actions. The two cache paths use the snapshot time,
  full and registrar sync fall back to the current time, and enabling or
  disabling an account first retains the prior load time. The projection
  can be centralized while each action keeps its source transition and
  detail invalidation behavior.

## Renderer inventory state and detail lifecycle

- Moved the five renderer inventory actions to one typed snapshot
  projection. Startup hydration and cache updates share cached detail
  merging, and initialization and explicit reset share an empty projection.
  The 37 focused cases passed before and after migration. The added cases
  exercise timestamp fallback, cache-versus-live completion, registrar
  detail scope and the overlay order. All type, lint and architecture checks
  passed for the touched files.
- Moved single and bulk domain outcomes onto the same account-scoped row
  and patch projection. All 40 focused cases passed before and after.
  Added coverage for optimistic rollback on an uncertain result, the
  launch-time row lookup boundary and a confirmed bulk update that
  preserves other-account state. The `.39` and `.40` engine revisions
  independently passed admission.
- Reproduced three renderer detail failures. Late answers repopulated
  detail after account sync and disable, and a retired cache probe started
  a registrar read after a full reset. The detail loader now owns request
  settlement and queue invalidation. An additional case proves that a
  late result cannot turn off a newer same-row loading flag. All 50 focused
  cases passed after the change, including the pacing and rate-limit suite.
- Consolidated inventory filter defaults and selection resets. Two
  subscriber-level cases first reproduced intermediate preference states,
  then verified one publication with page one and empty selection. All
  34 focused cases passed. The `.41` and `.42` engine revisions
  independently passed admission.
- Requalified selection through the packaged renderer in local Chrome.
  The opt-in script now hides the cleared Registrar control through the
  visible Filters menu and switches the touch viewport from cards to table
  before using table selection. The complete 11-case run passed, including
  cross-page selection, filtered pricing and notes writes to disposable
  D1, CSV targets, delayed folder completion, Activity and touch selection.
- The final local suite passed 3,592 cases across 335 files, with two
  default skips. Security and relay passed four cases each, and the
  separate desktop and mobile referral and Sales Inbox case passed.
  Typecheck, lint, changelog, Web, Demo and site builds, seven Worker
  dry-runs and engine `.42` admission passed. The architecture graph has
  697 files, 2,954 edges and 40 namespace owners with zero static import
  cycles. Both migration streams have an empty diff. The D1 report still
  tracks 40 computed sites.
- The next bulk-state review found that `getBulkJob` projects completed
  results without the persisted pending or in-flight targets. On reattach
  the renderer infers those targets from whichever inventory rows are in
  view. Review the public snapshot contract and independent single-operation
  busy flags before migrating that projection.

## Bulk target and event ownership

- Reproduced missing bulk target snapshots, unrelated rows marked busy on
  reattach and an overlapping single write clearing a bulk flag. The runner
  now provides outstanding targets and the renderer projects independent
  busy sources. The 73 focused tests passed. The signed `.43` tenant read
  returned queued and claimed targets for a legacy D1 job with the legacy
  account mapping intact and its stored bytes unchanged.
- Reproduced four delayed snapshot orderings and a skipped progress event.
  The renderer preserves newer or terminal state, ignores duplicate
  results and reconciles a gap by reading the authoritative snapshot once.
  All 71 focused cases, typecheck, lint and architecture checks passed.
  Engine `.44` passed admission.
- Reproduced cancellation events that double-counted a target as both
  outstanding and recorded. Cancellation now publishes one coherent
  partition and emits progress with its original sequence. Tests read
  public snapshots during cancellation and inspect queued persisted writes
  before and after one claim. A repeated-target fixture verifies one
  completion retires one occurrence. All 81 focused tests passed.
- A bundled renderer probe reproduced the next ownership issue. A single
  optimistic lock write failed after a confirmed bulk nameserver update,
  and rollback restored the old nameservers. A second probe confirmed
  the same rollback also erased a later success for the optimistic field
  itself. Both cases require ownership evidence beyond comparing field
  values at rollback time.
- The final full suite passed 3,605 tests across 335 files with two
  default skips. The signed legacy-job route passed again with engine
  `.45`. All 11 packaged desktop and touch selection scenarios passed,
  as did the separate referral and Sales Inbox desktop and touch case.
  Security and relay each passed four tests. Typecheck, lint, changelog,
  engine admission, Web, Demo and site builds and seven Worker dry-runs
  passed. The dependency graph covers 698 files, 2,957 edges and 40
  namespace owners with no static cycles. Both migration streams have an
  empty diff and the D1 lineage report retains 40 computed sites.

## Confirmed renderer inventory and optimistic display

- Reproduced four failing overlap or clear scenarios through store actions.
  Confirmed detail and each write's speculative fields now have separate
  state ownership. Verified same-field and unrelated confirmations,
  account isolation, newer speculative layers, explicit reset and legacy
  acknowledgments. All 90 focused tests passed, with typecheck, lint,
  architecture and engine `.46` admission.
- Reproduced three optimistic-only flag values being classified as
  already applied. The two bulk dialogs now use the same confirmed row
  evidence. A fourth case verifies that confirmed evidence can still
  skip one account without skipping another account with the same name.
  All 78 focused tests, typecheck, lint and architecture checks passed.
- Reproduced a CSV row carrying stale provider identity from loaded
  detail. Five renderer consumers now use one row projection with
  inventory identity. The test also verifies that a stale creation-date
  diagnostic does not reappear when detail has superseded it. All 146
  targeted tests passed. Engines `.47` and `.48` passed admission.
- Reproduced a Settings export serializing a pending auto-renew toggle.
  Both CSV entry points now share one context and confirmed registrar
  values while preserving the chosen row order and Archive observations.
  The final CSV-focused suite passed 126 cases, with typecheck, lint,
  architecture and `.49` engine admission.
- The next Archive audit bundled the current Settings row enumerator with
  a synthetic removal and an existing exact-name registration observation.
  The CSV row retained the historical 2026 expiry and omitted creation
  and registrar evidence despite an observed 2029 expiry. The Archive
  page already applies the cached observation. The next batch can share
  that projection without changing provider requests or history records.
  A second probe saved the actual CSV through the existing exporter. A
  registered observation omitted its registrar and current dates, and a
  negative observation produced `Deleted` with the historical expiry
  still present. These are distinct from no observation, which should
  keep historical fields.
- The final local suite passed 3,617 cases in 335 files with two default
  skips. All 11 packaged desktop and touch selection cases passed,
  including the actual selected-row CSV download. The separate referral
  and Sales Inbox desktop/mobile case passed, and security and relay each
  passed four tests. Typecheck, lint, changelog, engine `.49`, Web, Demo
  and site builds and seven Worker dry-runs passed. The graph covers
  699 files, 2,968 edges and 40 namespace owners with zero static cycles.
  Both migration streams have an empty diff, and the D1 lineage report
  retains 40 computed locations.

## Archive evidence and registration cache ordering

- Reproduced Settings CSV omitting positive registration evidence and
  exporting a stale expiry for a confirmed free name. Archive and both
  export paths now share the same projection. The fixture checks positive,
  free, unresolved and unchecked cases. All 74 targeted tests passed,
  along with typecheck, lint and engine `.50` admission.
- Reproduced a slow response body overwriting a newer negative result in
  the core cache and a late browser response doing the same in the view.
  The two paths share observation ordering. A failed request still preserves
  prior evidence. All 92 targeted tests passed, along with typecheck,
  lint, architecture and engine `.51` admission.
- Reproduced a redundant authoritative lookup after a general observation
  replaced the shared cache row. Authoritative reads now reuse fresh exact
  evidence. The fixture verifies separate cache semantics, expiry at
  exactly one day, and forced refresh. All 102 targeted tests passed.
- Reproduced an ordinary lookup caching another domain's explicit identity
  and malformed payloads aborting a whole batch. It now binds explicit
  names and isolates malformed bodies. Five tests cover wrong identity,
  null, array and malformed fields. All 111 targeted cases passed with
  typecheck, lint and architecture checks. Engines `.52` and `.53`
  independently passed admission.
- Audited the next portable Archive output. `portfolio_query` receives
  only cached registration booleans. A bundled probe with the same row
  and metadata produced a historical 2026 expiry in MCP and an observed
  2029 expiry in the renderer. The documented MCP registrar for departed
  rows is the last account's registrar. A shared evidence projection must
  preserve that distinction when exposing current registration.
- The final local suite passed 3,626 tests across 335 files with two
  default skips. All 11 packaged desktop and touch selection scenarios
  passed, and the separate desktop/mobile referral and Sales Inbox case
  passed. Security and relay each passed four tests. Typecheck, lint,
  changelog, Web, Demo and site builds, seven Worker dry-runs and engine
  `.53` admission passed. The graph covers 701 files, 2,976 edges and 40
  namespace owners with no static cycles. Both migration streams have an
  empty diff and the D1 report retains 40 computed locations.

## Portable Archive and direct name views

- The MCP contract now projects cached registration evidence
  alongside historical fields. Positive, free and absent observations
  retain the documented meanings and the previous date and account values.
  Renderer and MCP share the current-observation fields. The test also
  confirms that normalized cache reads do not generate requests. All 180
  targeted tests and `.54` engine admission passed.
- Direct MCP and Activity standing now share the same historical row
  projection as collection reads. The comparison fixture verifies that
  current inventory wins and a missing name yields no row. All 175
  targeted cases passed, with typecheck, lint, architecture and `.55`
  engine admission.
- Migrated repeated portfolio composition across MCP, Domains, CSV,
  Activity, workspace, folders, metrics, Renewals, admin and notice
  inputs. The fixture verifies synced rows, imports without a matching
  account and history-only rows compose in that order. All 233 targeted
  tests, typecheck, lint, architecture and engine `.56` passed.
- Reproduced the admin detail and metric clock mismatch with a captured
  snapshot time and a later wall clock. Both now classify ownership at
  the reported time, and detailed rows reuse their total's classification.
  All 202 targeted tests passed, with typecheck, lint and `.57` engine
  admission.
- The next read-only AST scan found an exact duplicated Base64 decoder
  in encrypted storage and sealed bundles. Other callers use variants in
  Worker keys, MCP challenges and provider signing. The codec batch must
  preserve padding, URL-safe framing and each envelope's validation.
  The other exact function match is a tenant coordinator test fixture,
  whose independent implementation remains useful for verification.
  A runtime probe confirmed that standard decoding accepts padded and
  unpadded text and ASCII whitespace, while the Worker secret wrapper
  also accepts Unicode whitespace at the edges. Keep that normalization
  with the secret reader when sharing the byte primitive.
- The final local suite passed 3,632 tests across 335 files with two
  default skips. All 11 packaged desktop and touch selection scenarios
  passed, as did the separate desktop/mobile referral and Sales Inbox
  case. Security and relay each passed four tests. Typecheck, lint,
  changelog, Web, Demo and site builds, seven Worker dry-runs and `.57`
  engine admission passed. The dependency graph covers 702 files,
  2,981 edges and 40 namespace owners with no static cycles. Both
  migration streams have an empty diff, and the D1 report retains 40
  computed locations.

## Portable byte codecs and proof encoding

- Extracted the standard Base64 byte conversion across storage, sealed
  export, hosted envelopes, signatures, provisioning and the static font.
  Prior-engine ciphertext fixtures still open, a large payload matches
  independent encoding, and the font payload retains its exact SHA-256.
  The 108 baseline tests and all 110 migrated tests passed, with typecheck,
  lint, architecture and `.58` engine admission.
- Migrated URL-safe byte conversion and S256 proof comparison. The
  existing Worker root-secret trimming and hosted verifier validation
  retain coverage. All 132 baseline and 135 migrated targeted cases
  passed. The local Cursor link fixture decoded the same catalog URL.
  Typecheck, lint, architecture and engine `.59` admission passed.
- A structural scan found and migrated 23 equivalent hexadecimal sites
  across 20 files. The byte fixture covers all 256 values and sliced
  views. All 210 targeted cases passed with one opt-in browser skip,
  along with typecheck, lint, architecture and engine `.60` admission.
- Migrated 21 SHA-256 call sites and removed the parallel provisioning
  hash module. UTF-8 and sliced-byte fixtures agree with independent
  vectors. All 217 targeted tests passed with one opt-in skip, with
  typecheck, lint, architecture and `.61` engine admission.
- Audited the next binary-format handoff without running key rotation.
  The rotation CLI's pure sealing routine and the shared reader
  interoperate on synthetic data. Direct Node import of the shared
  TypeScript sealer currently fails at its extensionless codec import;
  the next batch should verify the CLI runtime boundary before migrating.
- A fixed-clock differential probe signed a synthetic UTF-8 request
  through the prior and current gateway modules. The complete signed
  bytes matched. No request was sent.
- The final local suite passed 3,640 tests across 338 files, with two
  default skips. All 11 packaged desktop and touch selection cases
  passed, as did the separate desktop/mobile referral and Sales Inbox
  case. Security and relay each passed four tests. Typecheck, lint,
  changelog, Web, Demo and site builds, seven Worker dry-runs and engine
  `.61` admission passed. The graph covers 705 files, 3,028 edges and 40
  namespace owners with zero static cycles. Both migration streams have
  an empty diff and the D1 report retains 40 computed locations.

## Portable recovery and root rotation

- Migrated the rotation CLI to the Settings bundle sealer and removed its
  duplicate. Converted the existing sealer and byte codec to checked native
  ESM, then migrated all imports. The package still invokes the CLI as a
  plain Node script. All 42 targeted Node 22.22.2 tests passed, including
  historical sealed data, initial and final recovery readback, file modes
  and the Worker retirement fixture. Typecheck, lint (including shared ESM),
  the architecture scan, Web build and engine `.62` admission passed.
  CLI requests and secret writes were fully stubbed.
- Consolidated root generation, its HTTP header and the underlying raw
  Worker derivation. The 96-test baseline passed before migration. The
  Node 22.22.2 follow-up passed all 109 tests, including Park.io storage,
  the two-isolate rotation runtime and independent Node HKDF references.
  The CLI fixture asserts both retirement requests and the recovery
  filename bind to the same generation as the subsequent import.
  The graph checked 706 files, 3,033 edges and 40 namespace owners with
  zero cycles. Typecheck, lint, changelog, Web, Demo and site builds,
  seven Worker dry-runs and engine `.63` admission passed. Both migration
  streams have an empty diff and D1 lineage retains 40 computed locations.
- The full local suite passed 3,641 tests across 338 files, with two
  default skips. The optional Chrome referral and Sales Inbox case passed
  separately. Security and relay checks each passed four tests.
- Chrome used the packaged Settings workflow against a disposable
  synthetic tenant. The browser downloaded a sealed file that Node
  opened to the exact export. A wrong passphrase sent no restore request.
  The correct passphrase sent one successful restore. Readback preserved
  the backed-up expiration date and removed a row created after export.
- Traced repeated numeric Retry-After conversion to four market callers.
  Similar headers in the renderer, hosted observations and the Dynadot
  proxy also carry other deadline units or provider policies. The
  first comparison will use the market clients and the paced transport.

## Market request pacing and response classification

- Moved four numeric Retry-After callers onto the market limiter.
  The 152 baseline and migrated targeted tests agree, including
  fractional seconds, a date, zero, negatives, a missing delay and
  Dynadot's successful HTTP response with an envelope limit. Atom still
  adds no pause when the header is missing. Typecheck, lint, the
  architecture scan, the Web build and engine `.64` admission passed.
- Reproduced a serial leak with a deferred response classifier. The
  next request previously started at 0 ms against a required 5,000 ms.
  Moved classification and cooldown inside the turn for paced fetch and
  Dynadot marketplace. A second fixture sends a registrar envelope 429
  and observes the queued marketplace read at precisely +8,000 ms.
  All 200 market tests, the Web build and engine `.65` admission passed.
- Reproduced the host timer overflow and five deadline regressions.
  Invalid and unrepresentable headers now use their caller's fallback.
  A valid 3,000,000,000 ms cooldown waits in two timer-sized slices and
  an invalid direct pause preserves the existing deadline. Node 22
  passed 260 market, transport and scheduler tests. Typecheck, lint,
  architecture, changelog, Web, Demo, site and seven Worker dry-runs
  passed with engine `.66`. D1 lineage still has 40 computed locations
  and both migration streams have an empty diff.
- The final local suite passed 3,655 tests across 338 files with two
  default skips. Security and relay checks each passed four. The graph
  reported zero static cycles across 706 files and 3,033 edges, with
  40 durable namespace owners. The four packaged Web asset hashes
  match the pre-change engine `.63`.
- Scanned retry loops separately from admission. Each of the five
  market adapters defaults to three retries. Atom, Dynadot, Spaceship
  and Sedo start exponential backoff at 2 s. Afternic starts at 1 s.
  The next comparison will also track limiter-backed delays and the
  operation-level differences for writes.

## Market retry execution and transport outcomes

- Consolidated all five retry loops. The 207-test baseline covered
  a paced retry followed by exponential delay and Afternic's exhausted
  budget. A separate failing fixture showed Afternic retrying a request
  with a NaN budget. All 208 migrated market tests passed, with the
  original backoff, write and limiter contracts covered. The Web build
  and engine `.67` admission passed.
- Reproduced Sedo replaying a domain deletion four times for both E6
  and E12 fault bodies carried by HTTP 502. The provider's existing
  busy-fault list now owns write admission. Both refusals send once.
  Busy writes and the existing idempotent-read policies remain covered.
  All 210 market tests, the Web build and engine `.68` admission passed.
- Unified fetch and response-body error classification across all five
  adapters. Four failing fixtures reproduced raw body timeouts escaping
  from Dynadot and Spaceship. The same fixtures now prove one backoff
  and successful retry for reads, and one send with a typed timeout for
  writes. All 214 market tests and 289 Node 22 market, write-coordinator
  and scheduler tests passed. Typecheck, lint, architecture, changelog,
  Web, Demo, site and seven Worker dry-runs passed. Engine `.69` passed
  admission and all four packaged Web asset hashes match `.66`.
  D1 lineage reports 40 computed locations and both migration streams
  have an empty diff.
- Traced the next classification boundary. The five error classes share
  a no-response or 5xx check. Atom, Dynadot and Spaceship add the same
  typed rate-limit code, Afternic uses its HTTP status, and Sedo consults
  the provider busy-fault set.
- The `.69` full suite passed 3,664 tests with two default skips. An
  additional receipt exposed two gaps before final qualification. On
  Dynadot and Spaceship, a body timeout after HTTP 401 could trigger
  another attempt and a body timeout after HTTP 429 could retry at 2 s
  despite an 8 s header. Both adapters now retain HTTP status and headers
  from a known refusal. The four regressions passed along with all 218
  market cases and 293 Node 22 market, write-coordinator and scheduler
  tests. Typecheck, lint, architecture, changelog, engine `.70` admission
  and the self-hosted, tenant and provisioner dry-runs passed. The four
  packaged Web assets still match `.66`.
- The final `.70` full suite passed 3,668 tests across 338 files with
  two default skips. Security and relay suites passed four tests each
  during this batch. The graph covered 708 files, 3,044 edges and 40
  namespace owners with zero static cycles.
- Reproduced the distinct local registrar SDK handoff through the same
  wrappers used by a linked Dynadot market account. The inner registrar
  transport recorded a received 429 with an 8 s header before its stream
  failed. The market request on the same key started at 0 ms. The next
  registrar read still saw a local 429 with the original delay and did
  not send upstream. That establishes the remaining scope for a shared
  cooldown handoff. The same probe reproduced on the pre-batch commit
  `3595c467`. Hosted scheduler and circuit behavior have their own
  existing admission contract.

## Linked Dynadot cooldown and market response ownership

- Added a real registrar SDK and linked market fixture. A 3 s body
  failure let the market request leave at 3 s. A readable body delayed
  to the same point pushed its start to 11 s because two layers applied
  one header. Both now start at the original 8 s deadline. The SDK
  still emits RateLimitError for a readable 429 and ConnectionError
  for a failed stream. Removed both superseded paced fetch wrappers.
  The 79 targeted tests and engine `.71` admission passed.
- Consolidated transport status eligibility across five market adapters
  and the common REST code mapping used by Dynadot and Spaceship. The
  230-test baseline and migrated run agree. Cases cover no response,
  4xx and 5xx, provider-specific 403 and 422 mapping, quota and busy
  faults. Node 22 passed all 410 targeted market, registrar, proxy and
  scheduler tests. Typecheck, lint, architecture, changelog, Web, Demo,
  site and seven Worker dry-runs passed with engine `.72`. The four
  packaged Web hashes match `.70`. Both D1 migration streams have an
  empty diff.
- The final full regression passed 3,682 tests in 339 files with two
  default skips. Security and relay checks each passed four tests.
  The graph found zero static cycles across 708 sources and 3,052
  edges. Namespace ownership and the two D1 lineages reported 40
  durable owners and 40 computed sites respectively.
- Compared the next inventory boundary using six synthetic payloads.
  An explicit empty list can close recovery. A missing list, malformed
  name, invalid JSON and HTTP 201 with a 200 envelope fail admission.
  A provider refusal inside HTTP 200 passes through to the SDK as
  business evidence and cannot close recovery. The Worker tunnel body
  cap, registrar buffering cap and inventory validation currently
  all use 2 MiB. The next decision can share one verdict while
  retaining the SDK and scheduler's distinct uses for it.

## Dynadot inventory admission and recovery wire ownership

- Verified a 48-test baseline for the registrar and managed Worker.
  Migrated both to one bounded response decoder and removed the
  boolean inventory validator and the registrar's secondary parse.
  The registrar reuses the parsed envelope for pricing and cooldown.
  An explicit empty list can close recovery. A provider refusal retains
  its SDK response. Invalid payloads preserve cached holdings and
  cannot close recovery. A multibyte fixture admits exactly 2 MiB and
  rejects one byte more. All 99 targeted tests, typecheck, lint,
  architecture and engine `.73` admission passed.
- Consolidated circuit header handling, status schema type, cooldown
  marker text and uncertain recovery deadline encoding. Removed the
  Worker import of the registrar transport for Retry-After conversion.
  The 68-test baseline pinned error and header handoff. The new
  exact-time fixtures cover rounding and the one-second minimum. All
  433 Node 22 market, registrar, proxy and scheduler tests passed.
  Typecheck, lint, architecture, changelog, Web, Demo, site and seven
  Worker dry-runs passed with engine `.74`. All four packaged Web
  hashes match `.72`. Both D1 streams have an empty diff.
- The final full regression passed 3,697 tests across 340 files with
  two default skips. Security and relay checks passed four tests each.
  The graph reports zero static cycles across 709 sources and 3,054
  edges. D1 lineage still records 40 computed locations. The Worker
  now depends directly on the two shared Dynadot modules for response
  admission and rate-limit metadata.
- Compared nine real classifier inputs locally. The scheduler requires
  GET and exact pricing routes. The diagnostic path also labels POST
  inventory, non-pricing classic commands and unrelated bulk-search
  paths as inventory or pricing. The account read deliberately has a
  diagnostic label without inventory or pricing lease admission.

## Dynadot purpose and cooldown accounting ownership

- Five failing baseline cases pinned incorrect diagnostic labels,
  including a Request whose method was overridden to POST. Replaced
  the duplicated route predicates with one effective request descriptor.
  Five Worker cases exercise acquire and release through the transport,
  including inventory reads and writes, account reads, and classic
  renew with and without the price-only flag. All 103 targeted tests
  passed with engine `.75` admission.
- Consolidated local and shared cooldown marker recognition and removed
  the Worker's raw diagnostic-prefix check. A 67-test baseline pinned
  scheduler deferrals and retry accounting. Repeated deferrals of either
  type leave the renewal quote pending at its normal cooldown and avoid
  a new inventory failure record. The Worker forwards valid circuit
  diagnostics and plain cooldowns without opening a socket. The final
  Node 22 targeted suite passed 479 tests. Typecheck, lint, architecture,
  changelog, Web, Demo, site and seven Worker dry-runs passed with
  engine `.76`. The four packaged Web assets match `.74` and both
  D1 migration streams have an empty diff.
- The final regression passed 3,716 tests across 340 files with two
  default skips. Security and Relay checks each passed four tests.
  The architecture graph reports zero static cycles across 710 sources
  and 3,058 edges, with 40 durable namespace owners. D1 lineage still
  reports 40 computed preparation sites.
- Traced the next account recovery state boundary. Inventory sync
  increments on an actual failed probe, renewal pricing carries the
  inventory attempt count forward, and guarded rearm preserves it.
  All three derive the local state and retry time from the retained
  circuit. Their caller-specific attempt and checkpoint rules need to
  survive a shared projection.

## Dynadot circuit projection and inventory admission

- Established a 32-test account recovery baseline. A genuine inventory
  refusal spends one prior attempt and retains the circuit's deadline.
  Renewal pricing carries the inventory count forward. Guarded rearm
  keeps the original checkpoints and updates the deadline only after
  the incident guards pass. All three use one circuit projection.
  Admin uses the same disposition and the scheduler and schema share
  its probe ceiling. The 80 targeted tests and engine `.77` admission
  passed.
- Four failing fixtures exposed gaps between the fresh-cache scheduler
  and direct inventory admission. A due legacy failed row with an open
  circuit was skipped. Missing or older account retry dates could permit
  a send before the circuit deadline, and a terminal old deferred row
  could be reported as scheduled work. Both entry points now use one
  hold decision. The 54 recovery and pricing tests and all 522 Node 22
  targeted tests passed. Typecheck, lint, changelog, Web, Demo, site,
  seven Worker dry-runs and engine `.78` admission passed. The four
  Web assets match `.76` and both D1 streams have an empty diff.
- The final full regression passed 3,721 tests in 340 files with two
  default skips. Security and Relay checks passed four each. The graph
  reports zero static cycles across 711 sources and 3,061 edges, with
  40 durable namespace owners. The two D1 lineages still report 40
  computed preparation sites.
- Reproduced a separate in-flight renewal pricing gap with two synthetic
  requests for the same account. Both selected the first name. After
  the first saved its quote, the second returned a rate limit and
  restored that name to the pending list. This establishes the next
  shape of the core race. The normal Worker holds its request lock
  around hydrate, handle and flush. Managed requests use one workspace
  coordinator, and desktop leaves incremental pricing disabled. The
  reproduction covers direct core invocation. The next check will
  qualify self-hosted Worker isolates using a shared D1 fixture before
  choosing an ownership change.

## Self-hosted renewal step ownership

- Ran authenticated public API requests through two independently
  instantiated Worker scripts sharing D1. Before the fix, two requests
  sent the first quote twice and a late 429 restored remaining work
  from one to two. The self-hosted browser and cron now enter a common
  D1 lease. The owner hydrates after admission and batches its writes
  with the lease token and expiry guard. Four Worker cases cover
  contention, expiry, a live replacement, and a completed replacement.
  Migration `0014_renewal_pricing_lease.sql` is additive and the
  self-hosting guide records the upgrade order.
- All 141 Node 22 targeted tests passed. Typecheck, lint, architecture,
  changelog, Web, Demo, site, seven Worker dry-runs and engine `.79`
  admission passed. The four packaged Web hashes match `.78`.
  The control D1 migration stream has an empty diff. Tenant D1 adds
  only the quote-step lease.
- The final full regression passed 3,725 tests across 341 files with
  two default skips. Security and Relay checks passed four tests each.
  The graph has zero static cycles across 712 sources and 3,062 edges,
  with 40 namespace owners. D1 lineage still reports 40 computed
  preparation sites.
- Reproduced a second cross-isolate interleaving against the repaired
  build. While one Worker held a live quote-step lease, the other
  refreshed inventory from two domains to one. It stored a newer job
  containing only the remaining domain. The old quote returned a
  429 and stored both names with the older job generation. The public
  inventory still showed only the remaining domain. The next scope
  is the interaction between inventory generation and quote completion.

## Renewal quote inventory snapshot fencing

- Added two failing baseline cases through authenticated Worker routes.
  After another isolate removed one holding, a late 429 restored the
  older pending list and a successful late response wrote the older
  job generation. The guarded D1 write now checks the exact hydrated
  target row and that account's inventory row before committing.
  The fixture checks the encrypted store's durable queue and detail
  values. A third new case verifies that another account's quote
  commits during a conflict. All 144 Node 22 targeted tests passed.
- Engine `.80`, typecheck, lint, architecture, changelog, Web, Demo,
  site and seven Worker dry-runs passed. The four packaged Web hashes
  match `.79`. Both D1 migration streams have an empty diff.
- The final full regression passed 3,728 tests in 341 files with two
  default skips. Security and Relay checks passed four each. The graph
  found zero static cycles across 712 sources and 3,065 edges, with
  40 namespace owners. D1 lineage reports 41 computed preparation
  locations, including the new guarded write query.
- A separate temporary D1 failure probe blocked the queue update
  after a successful provider reply. The quote detail was durable and
  the original pending names survived. The next Worker queried the
  completed name again. The next scope is atomic per-account outcome
  persistence across quote detail, inventory restriction and queue.

## Atomic incremental renewal results and legacy queue repair

- Reproduced a queue write failure through the two-Worker fixture.
  The previous runtime saved quote detail before the queue failed.
  Incremental results now batch the detail or account restriction with
  the queue update. D1 fault injection rolls back both writes and the
  following request can commit the retry. Memory tests also preserve
  a newer queued optimistic change and retain the old inventory and
  job when a restriction batch fails. All 48 targeted tests and engine
  `.81` admission passed.
- The legacy-data baseline repeated a name whose quote had already
  landed during the matching inventory generation. Reconciliation now
  consumes that evidence. Pre-inventory quotes and recorded
  strategy retries remain pending. The tests retain the original
  cooldown and attempts through the repair, then verify the next
  provider request. All 44 pricing and recovery cases passed.
- Final Node 22 targeting passed 206 tests with one default skip.
  Typecheck, lint, architecture, changelog, Web, Demo, site, seven
  Worker dry-runs and engine `.82` admission passed. The four
  packaged Web hashes match `.80` and both D1 migration streams
  have an empty diff.
- The first full run found three desktop premium quote cases using
  the ordinary cache interface. Restored that write path and retained
  one quote detail constructor for both desktop writes and Worker
  batches. All 109 desktop, pricing and namespace targeted tests
  passed with engine `.83` admission.
- The final `.83` full regression passed 3,734 tests across 341 files
  with two default skips. The Node 22 targeted suite passed 283 with
  one skip. Typecheck, lint, security, Relay, changelog, Web, Demo, site
  and all seven Worker dry-runs passed on the final build. The graph
  reports zero static cycles across 712 sources and 3,065 edges, with
  40 namespace owners. D1 still reports 41 computed preparation sites
  and both migration streams have an empty diff.
- A temporary authenticated Worker probe succeeded at the provider
  connection test and then failed account insertion and its compensating
  credential deletion. The API returned 500 and D1 retained one encrypted
  credential row without an account. The next scope is the verified
  account publication transaction on atomic storage adapters.

- A separate shared-D1 probe overlapped the provider validation of two
  identical account connections from independent Worker isolates.
  Both returned 200 and stored account and credential pairs.
  Durable duplicate admission is a separate account identity concern.

## Registrar account and credential publication

- The authenticated self-hosted Worker fixture first reproduced an
  orphan credential row when account insertion and compensation both
  failed. Verified publication now commits account and credential
  rows as one batch on atomic stores. The injected failures leave
  zero rows and a retry saves both under the same account ID.
  The desktop-style fallback regression continues to exercise
  compensation. Both connection response formats retain coverage.
- Node 22 targeted 288 passing tests with one default skip. Engine
  `.84`, typecheck, lint, architecture, changelog, Web, Demo, site and
  all seven Worker dry-runs passed. The four packaged Web hashes match
  `.83`. Both D1 migration streams have an empty diff.
- The full regression passed 3,733 tests and skipped two by default.
  Two DNS restore tests exceeded the five-second limit in that run.
  Both passed in an isolated replay, and the entire DNS test file
  passed all 33 tests separately with the original timeout. The
  tested source stayed identical across those runs. Security and
  Relay checks passed four tests each. The architecture graph has
  zero static cycles across 712 sources and 3,065 edges, with 40
  namespace owners. D1 lineage reports 41 computed preparation sites.
- Split the known two-isolate duplicate into independent fixtures.
  Identical credentials with different labels and different credentials
  with the same displayed label each produced two validated account
  pairs. Two distinct connections also produced two pairs as expected.
  The next decision must preserve both admission predicates and the
  distinct-connection behavior.

## Verified registrar connection admission across self-hosted Workers

- Pinned credential identity, normalized display name and distinct
  connection behavior at the authenticated API route. Both duplicate
  cases passed through on the baseline. The D1 publication checks
  durable account and credential collections and retries against a
  fresh hydrate when another isolate commits first. Both duplicates
  are rejected, and both distinct connections commit. Each provider
  validates exactly once. A storage test verifies that a changed row
  with the same key also rejects publication. The 128 targeted tests
  passed with one default skip.
- Broader Node 22 verification passed 292 tests with one default skip.
  Typecheck, lint, architecture, changelog, security, Relay, Web, Demo,
  site and seven Worker dry-runs passed with engine `.85`. All four
  Web assets match `.84`. Both D1 migration streams have an empty diff.
- The final default full regression passed 3,739 tests in 342 files
  with two skips. The architecture graph reports zero static cycles
  across 713 source files and 3,070 import edges. D1 lineage still
  reports 41 computed preparation sites.
- Probed the two separate manual label writers with a fixture barrier
  after both Workers hydrated from shared D1. Concurrent blank-account
  create and concurrent rename each returned two successes and stored
  `Fixture` and `fixture`. This scopes the next mutation paths that
  need the same durable display-name admission.

## Manual registrar naming across self-hosted Workers

- Added a Worker fixture barrier immediately after both isolates
  hydrate. The old runtime accepted both explicit names for create
  and rename, and gave both unnamed accounts `Account 1`.
  Manual create and rename now use the existing collection publisher.
  The explicit duplicate cases each admit one write. Concurrent
  automatic renames both succeed and allocate different numbers.
  The connected-account cases and ordinary cache scope remain covered.
  The five targeted files passed 131 tests with one default skip.
- Final verification passed 3,742 tests across 342 files with two
  default skips. Node 22 targeting passed 295 tests with one skip.
  Typecheck, lint, architecture, changelog, security, Relay, Web,
  Demo, site and seven Worker dry-runs passed with engine `.86`.
  The four packaged Web asset hashes match `.85` and both D1
  migration streams have an empty diff. The graph found zero static
  cycles across 713 sources and 3,070 import edges.
- A separate shared-D1 probe held the first inventory fetch while
  another Worker completed an account rename. The durable label
  changed to `After`. Completing inventory then set the tracked
  marker and restored `Before`. First-sync marker ownership is the
  next scope.

## Registrar first-sync tracking ownership

- The two authenticated Worker baseline cases lost a concurrent rename
  and a concurrent removal tombstone respectively. Tracking now
  merges the marker into the current account via an encrypted D1
  compare-and-set. The new tests keep the rename, retain the exact
  tombstone, retry a same-key write conflict and retain unreadable
  ciphertext. The seven targeted files passed 98 tests with one
  default skip. Engine `.87` admission passed.
- Final verification passed 3,746 tests in 342 files with two default
  skips. The solo full run took 486.92 seconds. Node 22 targeting
  passed 318 tests with one skip. Typecheck, lint, architecture,
  changelog, security, Relay, Web, Demo, site and seven Worker
  dry-runs passed. The four packaged Web hashes match `.86`.
  Both D1 migration streams have an empty diff. The graph reports
  zero static cycles across 713 sources and 3,070 import edges.
- A follow-up read-only probe observed the same removal interleaving
  after this fix. The tombstone survived, credentials stayed absent
  and the public portfolio contained zero names. The old in-flight
  inventory response recreated the account's cached inventory,
  pricing job and history baseline. This establishes the next
  account-lifecycle check for inventory publication.

## Registrar inventory publication by credential version

- The two-Worker regression failed against the previous engine when a
  removed account's delayed provider reply recreated its inventory. The
  credential service now captures a condition before the provider pull.
  The D1 transaction verifies the exact encrypted credential row when
  publishing the inventory and incremental pricing job. Account labels
  can change while the pull is in flight. Cached date changes reuse the
  same condition. A rejected pull refreshes the response view and is
  excluded from history comparison.
- The first implementation detected writes using D1 change counts.
  The real migrations install a trigger on inventory, so a successful
  write can change more than one row. The adapter uses the returned key
  to acknowledge successful publication.
- The final Node 22 selection passed all 171 tests. The shared-D1
  cases verify rename, removal, credential replacement and removal
  after a prior successful sync. The new connection can sync after an
  old result is rejected, and prior history survives retirement.
  The pinned engine `.89` passed provenance checks and seven Worker
  dry-runs. Both D1 migration streams have an empty diff.
- Two synthetic follow-up probes paused Name.com after its primary
  inventory committed, then removed the account in another Worker.
  The delayed ownership check recreated the portfolio and a history
  baseline. A delayed inline quote also recreated detail. The two
  write paths are recorded as the next lifecycle scope.
- The full default run passed 3,747 tests, skipped two and timed out
  in one Lander fixture while seeding 521 local listings. The entire
  Lander file passed all 33 tests when run alone on the same source
  and engine, with no fixture or timeout changes. Typecheck, lint,
  changelog, D1 lineage, security, Relay, Web, Demo and site checks
  passed. All four packaged Web asset hashes match `.87`. The graph
  has 713 sources, 3,070 import edges and zero cycles including types.

## Follow-up registrar observations

- Promoted the Name.com probes to shared-D1 regressions. Four of the
  original five cases failed before the fix. Concurrent rename was the
  positive control. Five lifecycle variations and an unavailable quote
  now verify Name.com ownership, domain quotes, API response and history.
  Two GoDaddy cases verify the same rule for account-scoped TLD rates.
- The inventory connection condition now owns dependent writes and the
  final history admission read. Prepared namespace writes can publish
  directly on a single-writer store or commit conditionally on D1.
  The inline and incremental per-name pricing paths share the quote
  record builder. Removed accounts retain prior history. A rejected
  observation cannot advance it or alter a sibling account's baseline.
- A follow-up probe paused an authenticated removal just after hydration.
  A Name.com quote committed while the credentials were still valid.
  Removal then deleted credentials and inventory, and the admitted quote
  survived. The previous history baseline remained intact. This isolates
  the removal path's dependence on locally hydrated detail keys.
- Final verification passed 351 Node 22 tests with one default skip.
  Engine `.90` provenance, typecheck, lint, changelog, security, Relay,
  Web, Demo, site and all seven Worker dry-runs passed. All four packaged
  Web asset hashes match `.89`. Both D1 migration streams have an empty
  diff. The graph has 713 sources, 3,071 import edges and zero cycles
  including types.
- The full default run passed 3,750 tests, skipped two and recorded six
  failures in passwordless authentication, Sales domain control and
  product branding. The 500-attendee case timed out before further
  failures in its shared fixture. The three files passed all 73 tests
  on an isolated rerun using the same code, engine and timeouts.

## Registrar retirement cache cleanup

- Moved the shared-D1 quote probe into the Worker suite. The original
  code returned success and retained the quote. The regression also
  checks a portal quote, a sibling with a similar key, a manual override
  and the completed sync's history baseline.
- Durable key deletion now covers credentials, inventory and queued
  renewal jobs created after the removal request hydrated. Account cache
  and pricing partitions use one literal prefix convention. The account
  service records the tombstone against the latest persisted metadata.
  A stale unconfigured sync keeps freshly admitted state intact.
- Probed a credential save paused before dispatch on one Worker. The
  other completed retirement and persisted a tombstone. The paused save
  then returned 200 and recreated the credential row. This repro scopes
  the next lifecycle admission change.
- Final local verification passed 412 Node 22 tests across 27 files,
  with one default skip. Engine `.91` provenance, typecheck, lint,
  changelog, security, Relay, Web, Demo, site and seven Worker dry-runs
  passed. The four packaged Web asset hashes match `.90`. Both D1
  migration streams have an empty diff. The graph has 713 sources,
  3,071 import edges and zero cycles including types.

## Registrar credentials and retirement transaction

- Promoted the stale credential-save probe to the shared-D1 suite. The
  old removal case returned 200. The rename control passed. The new test
  verifies that credential and proxy changes retain the latest label.
  A save that arrives after retirement is rejected. The existing
  retirement case covers credentials and inventory that committed first.
- The account service now holds the checked account version, credentials
  and proxy changes together. Retirement commits the tombstone with
  credential revocation. Injected D1 failures verify rollback before
  retirement and recovery when cache deletion fails after retirement.
  Legacy proxy migration uses the same credential publication path.
- A synthetic direct Name.com detail lookup was paused at the provider
  while the other Worker retired the account. It returned 200 and
  recreated cached detail after retirement, with credentials still
  absent. The backlog tracks explicit detail and its fallback paths.
- Final local verification passed 513 Node 22 tests across 31 files,
  with one default skip. Engine `.92` provenance, lint, typecheck,
  changelog, security, Relay, Web, Demo, site and seven Worker dry-runs
  passed. Both migration streams have an empty diff. All four packaged
  Web hashes match `.91`. The graph reports 713 sources, 3,071 import
  edges and zero cycles including types.

## Registrar detail and concurrent quote merge

- Promoted the direct detail probe into the shared-D1 suite. The first
  five cases failed on the previous source. Provider detail, DNS fallback
  and cached RDAP enrichment were admitted after retirement or credential
  replacement. A slow detail request also overwrote a newer renewal quote.
- The detail path checks the captured credential and current detail together.
  SQLite tests replace each row during the transform. A current connection
  retries against newer detail. A retired connection cannot republish the
  row. The shared-D1 suite covers a DNS answer with no delegation and a
  concurrent quote during RDAP enrichment, including the detail timestamp.
- A separate synthetic Name.com auto-renew change returned `ok` after the
  account retired and recreated the inventory and detail caches. The next
  scope is the cache projection of confirmed registrar controls. Provider
  outcomes and confirmed history keep their existing contracts.
- Final local verification passed 630 Node 22 tests in 36 files, with
  one default skip. Engine `.93` provenance, typecheck, lint, changelog,
  security, Relay, Web, Demo, site and seven Worker dry-runs passed. All
  four packaged Web hashes match `.92`; both migration streams have an
  empty diff. The graph reports 713 sources, 3,072 import edges and zero
  cycles including types.

## Confirmed registrar controls and cache projection

- The original shared-D1 cases left cached inventory and detail after a
  removal or credential replacement. An active connection's slow patch
  overwrote a newer quote and detail age. An unknown result after rotation
  already stayed unknown and provided the control case.
- Auto-renew, privacy, transfer lock, nameserver updates and renewal share
  the original connection through their cache projection and readback.
  D1 merges only existing rows. Shared-D1 tests preserve confirmed history,
  reject the old connection's projection and retain a newer quote. An
  injected cache error still returns provider success and writes history.
- A separate synthetic rotation began before the old connection synced.
  New credentials committed while the prior inventory and detail rows
  remained. Logged-in `listPortfolio(false)` then returned the old domain.
  Credential publication and cache invalidation are the next scope.
- Final local verification passed 769 Node 22 tests in 39 files, with
  one default skip. Engine `.94` provenance, typecheck, lint, changelog,
  security, Relay, Web, Demo, site and seven Worker dry-runs passed.
  The four packaged Web hashes match `.93`. Both migration streams have
  an empty diff. The graph reports 713 sources, 3,072 import edges and
  zero cycles including types.

## Registrar credential rotation cache handoff

- Promoted the logged-in cached-portfolio repro to a shared-D1 regression.
  The previous runtime accepted rotation without clearing inventory or
  detail committed after hydration. It also returned success when an
  injected cleanup fault was in place. A rotation now changes credentials
  and invalidates account observations in one D1 transaction. A failed
  delete rolls the credential replacement back as well.
- Namecheap continuity uses the credential version seen at commit.
  Shared-D1 cases retain cache for the same key, discard it when another
  credential won first and recover from an unreadable credential envelope.
  History, manual prices and adjacent account partitions remain intact.
- A synthetic Dynadot market connection waited at provider validation
  while the other Worker retired the registrar account. It returned 200
  and left a persisted market link to the tombstone. This isolates the
  next account-lifecycle scope.
- The 39-file Node 22 run passed 761 tests with one default skip and 13
  timeouts in the Worker fixture during the interrupted session. The
  affected file then passed all 42 tests on the same Node version and
  timeouts. Engine `.95` provenance, typecheck, lint, changelog, security,
  Relay, Web, Demo, site and seven Worker dry-runs passed. The packaged
  Web hashes match `.94`; both migration streams have an empty diff.
  The graph reports 713 sources, 3,073 import edges and zero cycles.

## Market links and registrar retirement

- Promoted the shared-D1 probe to cover both orderings. Validation
  finishing after registrar retirement or key replacement cannot publish
  a link. A rejected conversion retains the standalone market's key.
  If publication wins first, retirement finds the durable link even
  when it was absent from the request's original snapshot.
- Market account deletion batches credentials, sync status and owned
  caches under the current row version. The link-first test confirms
  sales history survives. Settings updates merge only into existing
  accounts, including the verification value learned during market sync.
- A concurrent same-registrar duplication probe returned two successful
  responses and read two durable links. The next receipt covers the
  single-link rule across different market account ids.
- Final local verification passed 966 Node 22 tests across 48 files,
  with one default skip. Engine `.96` provenance, typecheck, lint,
  changelog, security, Relay, Web, Demo, site and seven Worker dry-runs
  passed. All four packaged Web hashes match `.95` and both migration
  streams have an empty diff. The graph reports 713 sources, 3,073 import
  edges and zero cycles including types.

## Market link uniqueness

- Shared-D1 races used two new links and a new link competing with a
  conversion. Both races returned two successes on the previous source.
  Each now admits one link and returns the existing duplicate diagnostic
  to the other request. A rejected conversion retains its own key.
- SQLite regressions intervene between collection read and commit with an
  insertion and a same-count row replacement. Both reject the stale
  publication. The two-Worker retirement, rotation and cleanup controls
  continue to pass through the same condition boundary.
- A separate market refresh paused at provider readback while the other
  Worker retired the registrar and removed the linked account. The late
  refresh returned success and recreated the market sync-state row. This
  isolates the next cache-publication boundary.
- Final local verification passed 970 Node 22 tests across 48 files,
  with one default skip. Engine `.97` provenance, typecheck, lint,
  changelog, security, Relay, Web, Demo, site and seven Worker dry-runs
  passed. All four packaged Web hashes match `.96` and both migration
  streams have an empty diff. The graph reports 713 sources, 3,073 import
  edges and zero cycles including types.

## Market sync cache publication and retired accounts

- The shared-D1 baseline recreated sync state after retirement and
  changed the state after a linked credential replacement. Full refresh,
  targeted listing refresh and traffic observations now publish through
  the account and credential versions used for the provider calls.
- The shared-D1 fixtures confirm late state and listing rows are rejected.
  A sale already requested completes historical recording after retirement.
  Deduplication leaves the sale read by the current sync in history and
  considers duplicates from other account ids. The regression verifies
  its sold event and the absence of a recreated sync row.
- A separate synthetic Dynadot listing write returned provider success
  and recreated a listing after another Worker retired the account. This
  establishes the next cache-projection scope for confirmed market writes.
- Final local verification passed 974 Node 22 tests across 48 files,
  with one default skip. Engine `.98` provenance, typecheck, lint,
  changelog, security, Relay, Web, Demo, site and seven Worker dry-runs
  passed. The four packaged Web hashes match `.97`. Both migration
  streams have an empty diff. The graph has 713 sources, 3,074 import
  edges and zero cycles including types.

## Confirmed market command cache projection

- Shared-D1 regressions covered a listing after retirement, a listing and
  delisting after credential replacement, and a local insert fault. All
  four failed on the previous source. The confirmed provider results now
  survive and the cache stays with its current connection. A second
  batch after retirement is marked unsent.
- Listing changes, asking-price pushes and relists, discounts and DNS
  verification share the connection used for their provider calls.
  Optional cache faults are handled by the projection and do not replace
  confirmed outcomes. Required storage writes keep their flush behavior.
- A synthetic market bulk job was queued before linked credentials
  rotated. Advancing it began a provider write with the replacement key
  and marked the job successful. The next scope is admission of queued
  targets at dispatch, before a provider call begins.
- Final local verification passed 978 Node 22 tests across 48 files,
  with one default skip. Engine `.99` provenance, typecheck, lint,
  changelog, security, Relay, Web, Demo, site and seven Worker dry-runs
  passed. All packaged Web hashes match `.98`; the two migration streams
  have an empty diff. The graph reports 713 sources, 3,075 import edges
  and zero cycles including types.

## Queued market connection authorization

- A recorded two-Worker regression resumed an old queued target with the
  replacement credential on the previous source. A second case changed
  the market label and kept the credential version. Rotation now records
  an unsent failure. The rename still sends one provider command.
- The queued checkpoint stores an opaque version derived from sealed
  credentials. The public result omits it. Legacy pending targets are
  recorded as unsent if their original connection cannot be verified;
  the interrupted outcome for a previously claimed target is retained.
- A separate step probe released two Workers after each hydrated one
  pending target. The fake provider observed two writes and the
  persisted job had one successful result. Dispatch claims are the
  next durability scope.
- Final local verification passed 1,009 Node 22 tests across 50 files,
  with one default skip. Engine `.100` provenance, typecheck, lint,
  changelog, security, Relay, Web, Demo, site and seven Worker dry-runs
  passed. The packaged Web hashes match `.99`; both migration streams
  have an empty diff. The graph reports 713 sources, 3,078 import edges
  and zero cycles including types.

## Durable market bulk step claims

- The synchronized two-Worker baseline sent the same queued market
  command twice. The new fixture observes one provider write and one
  recorded result. A live competitor reads progress while the owner
  finishes. Cancellation leaves the confirmed write intact and stops
  the waiting target.
- Claimed slices have a bounded recovery window. A dispatch checks its
  current claim before sending. The expiry fixture recovers an unknown
  outcome and keeps it after the old worker returns. The legacy in-flight
  and explicit rate-limit regressions keep their existing behavior.
- An independent registrar bulk probe sent two synthetic Name.com
  auto-renew commands for one queued target and read one successful
  result. The registrar runner remains the next durability scope.
- The broad Node 22 run passed 1,012 tests, skipped one and found one
  invalid test reference. The corrected `.102` candidate passed all 157
  tests in seven affected files. Its Worker payload matches `.101` after
  version and provenance normalization, and all four Web hashes match.
  Final engine provenance, typecheck, lint, changelog and seven Worker
  dry-runs passed. Both D1 migration streams have an empty diff. The
  architecture graph has 713 sources, 3,078 import edges and zero cycles
  including types.

## Durable registrar bulk step claims

- The previous source sent two synthetic Name.com auto-renew requests
  for a single queued occurrence across two Workers. The regression now
  observes one request and one successful durable result.
- Market and registrar slices share persisted claim handling. Registrar
  results remain visible item by item, including duplicated selections.
  The expiry regression verifies that a competing Worker recovers an
  unknown outcome and that a late confirmed response still records domain
  history. Reattaching clients recheck live claims within five seconds.
  Authorization codes remain available only in the live session.
- A separate authenticated two-Worker probe queued an auto-renew
  operation, replaced the Name.com token and then advanced the job.
  The synthetic provider observed one command with the replacement
  token, and the durable result reported success. Enqueue-time
  registrar connection authority is the next scope.
- The broad local Node 22 run passed 1,016 tests across 50 files with
  one default skip. After shortening the reattach interval, nine affected
  files passed and one unit assertion still expected the lease expiry.
  The corrected expectation covers both the short interval and recovery
  at expiry, and all 45 tests in the three bulk and HTTP unit files passed
  on rerun. The three targeted claim and dispatch regressions also passed.
- Final engine `.105` provenance, architecture, lint, typecheck, Demo,
  site, security, Relay, changelog and seven Worker dry-runs passed.
  The final engine contains the corrected regression. Its Worker payload
  matches the tested `.104` after normalizing version and provenance,
  and all four Web assets match `.102`. Both D1 migration streams have
  an empty diff. The graph has 713 source files, 3,078 import edges and
  zero runtime or type-inclusive cycles.

## Queued registrar connection authorization

- Two Workers reproduced a queued Name.com operation using replacement
  credentials. A legacy pending job also sent a command without a binding.
  The final regression observes zero sends for both cases, one send after
  a label-only rename, and one send with an unchanged legacy credential row.
- One captured registrar client supplies the mutation and readback. A DNS
  test changes credential authority after the read and observes no write.
  The plaintext desktop fixture keeps its version after editing a different
  account and changes it when the original credential is saved again.
- A separate two-Worker fixture paused the queued step after hydration.
  A second Worker disabled the Name.com account and the persisted state
  confirmed the change. The resumed step still sent one synthetic
  command and recorded success. Persisted enablement admission is next.
- Final Node 22 verification passed 1,022 tests across 50 files with one
  default skip. Engine `.106` provenance, architecture, lint, typecheck,
  security, Relay, Demo, site, changelog and seven Worker dry-runs passed.
  All four Web assets match `.105` and both D1 migration streams have an
  empty diff. The graph has 713 source files, 3,079 import edges and zero
  runtime or type-inclusive cycles.

## Durable registrar control enablement

- A synchronized pair of Workers overwrote one account's change while
  enabling a different account. The same fixture now preserves both
  changes. Hydrated direct and queued domain controls both stop before
  a provider request when another Worker has disabled the account.
- A single-writer fixture reproduced a failed merge leaking into the
  next successful write. Namespace merges now share the ordered
  publication rule and the regression verifies memory and disk after
  an injected failure. Inventory history used to depend on an optimistic
  first-sync tracking marker. It now serializes observations and waits
  for that marker. An overlapping-sync test verifies both the starting
  baseline and the next inventory change.
- The next authenticated probe paused a Name.com inventory refresh
  after hydration. Another Worker committed the disabled state. The
  resumed refresh still sent one provider request and published its
  holdings. Inventory and scheduled quote admission remain next.
- Final Node 22 verification passed 1,071 tests across 54 files with
  one default skip. Engine `.109` provenance, architecture, lint,
  typecheck, security, Relay, Demo, site, changelog and seven Worker
  dry-runs passed. All four Web assets match `.106`. Both D1 migration
  streams have an empty diff. The graph has 713 source files, 3,080
  import edges and no runtime or type-inclusive cycles.

## Durable registrar inventory and pricing admission

- The two-Worker baseline sent an inventory request after disablement,
  performed a follow-up quote after a late inventory response, and
  advanced a scheduled renewal job with a late quote. The final
  fixtures stop an unsent refresh, discard late unauthorized data and
  preserve the pending quote. A separate account's toggle still permits
  the current inventory and quote to publish.
- One registrar observation owns dispatch, conditional cache writes, and
  admission to inventory history. The conditional D1 commit retains the
  existing lease and snapshot checks, including rollback on a failed
  quote queue write. In-process race fixtures now wait for the actual
  provider dispatch before changing credentials.
- A separate authenticated two-Worker probe confirmed that the live
  held-name quote still sent one synthetic Name.com request and returned
  the quote after the account was disabled. Direct quote admission is
  the next scope.
- Final Node 22 verification passed 1,076 tests across 54 files with
  one default skip. Engine `.110` provenance, architecture, lint,
  typecheck, security, Relay, Demo, site, changelog and seven Worker
  dry-runs passed. All four Web assets match `.109`. Both D1 migration
  streams have an empty diff. The graph has 713 source files, 3,080
  import edges and no runtime or type-inclusive cycles.

## Durable admission for direct renewal quotes

- The two-Worker baseline made a Name.com request after disablement and
  returned late quotes after disablement or credential replacement.
  The final fixtures send zero requests when already disabled, return
  an empty held-name result for revoked in-flight quotes, and still
  return the quote after a label-only rename.
- The MCP estimate rejects a late live quote and uses the persisted
  price sources. A retained quote keeps its original age, and a purged
  per-name quote gives way to the saved shopper rate. The exact route
  retains the Namecheap premium match, and neither path writes pricing.
- A separate authenticated two-Worker fixture confirmed a hydrated
  Name.com detail refresh still sent one request, returned detail, and
  published it after the account was disabled. Live detail admission
  is the next scope.
- Final Node 22 verification passed 1,086 tests across 55 files with
  one default skip. Engine `.111` provenance, architecture, lint,
  typecheck, security, Relay, Demo, site, changelog and seven Worker
  dry-runs passed. All four Web assets match `.110`. Both D1 migration
  streams have an empty diff. The graph has 713 source files, 3,080
  import edges and no runtime or type-inclusive cycles.

## Durable admission for live domain detail

- The two-Worker baseline sent a hydrated detail refresh after
  disablement and returned late registrar, DNS and registry results.
  The final fixture sends zero requests once disabled, rejects those
  late results, and preserves the preexisting detail. An unrelated
  account toggle still admits the result.
- D1 encrypted document merges now enforce the enabled account
  predicate together with the captured credential and current cache
  row. A synthetic toggle inside the merge prevents publication for
  the affected account and retries successfully for an unrelated
  account. Existing tests cover quote preservation, cached-only reads,
  credential rotation, and confirmed operation outcomes.
- A separate authenticated two-Worker fixture confirmed that an
  already hydrated Dynadot URL forwarding read still sent one
  synthetic provider request and returned a rule after disablement.
  Direct forwarding and transfer-status admission are next.
- Final Node 22 verification passed 1,093 tests across 55 files with
  one default skip. Engine `.112` provenance, architecture, lint,
  typecheck, security, Relay, Demo, site, changelog and seven Worker
  dry-runs passed. All four Web assets match `.111`. Both D1 migration
  streams have an empty diff. The graph has 713 source files, 3,079
  import edges and no runtime or type-inclusive cycles.

## Durable admission for live registrar control readback

- Two Workers reproduced URL forwarding after a committed disable,
  and late email forwarding and transfer-status responses after a
  disable or credential replacement. The final fixtures stop the
  unsent request, reject revoked results, and retain the ISO transfer
  result after a label-only rename.
- API and MCP entries now delegate to the domain service. MCP fixtures
  verify the empty forwarding and DNSSEC shapes, then observe no new
  provider request after a durable disable. A revoked connection
  also withholds an in-flight transfer authorization code.
- A separate authenticated two-Worker probe confirmed an already
  hydrated Name.com registration quote still sent one synthetic
  provider request and returned the USD 18.00 fixture fee after
  disablement. Connected-account pricing and availability are next.
- Final Node 22 verification passed 1,111 tests across 56 files with
  one default skip. Engine `.114` provenance, architecture, lint,
  typecheck, security, Relay, Demo, site, changelog and seven Worker
  dry-runs passed. All four Web assets match `.112`. Both D1 migration
  streams have an empty diff. The graph has 713 source files, 3,077
  import edges and no runtime or type-inclusive cycles.

## Durable admission for registration pricing and availability

- The two-Worker baseline sent a registration quote after disablement
  and returned an in-flight result after credential replacement.
  The final fixtures prevent the first send, discard the revoked
  result and retain the USD 18.00 quote after a label-only rename.
- Actual MCP protocol calls use the shared connection reader. They
  reject stale sends and late availability, preserve the raw pricing
  and empty-input rejection, and still accept exactly 100 names in
  one bounded call while rejecting 101 before contacting the provider.
- A separate synthetic MCP fixture left the request's account view
  hydrated while committing a disable. The spend-capable registration
  tool called the fake provider once and returned its success.
  Registration and transfer dispatch admission remain next.
- Final Node 22 verification passed 1,118 tests across 56 files with
  one default skip. Engine `.115` provenance, architecture, lint,
  typecheck, security, Relay, Demo, site, changelog and seven Worker
  dry-runs passed. All four Web assets match `.114`. Both D1 migration
  streams have an empty diff. The graph has 713 source files, 3,077
  import edges and no runtime or type-inclusive cycles.

## Durable dispatch admission for paid registrar operations

- The MCP spend-permission route and real Name.com SDK were
  exercised with synthetic transport. A durable disable before the
  request stops it; a disable or credential rotation during preflight
  prevents the paid send. This includes renewal, which also has a
  pricing preflight.
- Payment acceptance after disablement remains visible. Synthetic
  ambiguous registrar replies made one paid request and returned
  an outcome-unknown message. A failed inventory write after acceptance
  preserves the receipt. The Dynadot scoped fetch checks authority
  after waiting in the original pacing lane.
- A separate MCP fixture ran the direct DNS tool with a stale hydrated
  account view. The synthetic provider received one write after the
  disable and one history event was recorded. DNS and contact
  control admission remain next.
- Final Node 22 verification passed 1,163 tests across 59 files with
  one default skip. Engine `.116` provenance, architecture, lint,
  typecheck, security, Relay, Demo, site, changelog and seven Worker
  dry-runs passed. All four Web assets match `.115`. Both D1 migration
  streams have an empty diff. The graph has 713 source files, 3,077
  import edges and no runtime or type-inclusive cycles.

## Durable admission for direct DNS and contact controls

- The previous direct MCP DNS write called the synthetic provider and
  recorded history from a stale account view. Actual MCP route tests
  now send zero requests for both disabled writes and withhold DNS
  and contact reads revoked during the reply.
- The real Cloudflare adapter was exercised with synthetic HTTP. The
  replacement sends no mutation after a preflight disable, and stops
  after one deletion when disabled mid-replacement. Neither case
  records a completed replacement.
- Accepted DNS and contact results retain the raw receipt and history
  shape. Contact history contains roles only. A synthetic ambiguous
  DNS reply sends once and does not record a completed replacement.
- A separate direct MCP inventory probe reached a synthetic Gandi
  provider and returned one domain after a committed account disable.
  Live listing and fallback read admission are next.
- Final Node 22 verification passed 1,170 tests across 60 files with
  one default skip. Engine `.117` provenance, architecture, lint,
  typecheck, security, Relay, Demo, site, changelog and seven Worker
  dry-runs passed. All four Web assets match `.116`. Both D1 migration
  streams have an empty diff. The graph has 713 source files, 3,075
  import edges and no runtime or type-inclusive cycles.

## Durable admission for live inventory and detail fallbacks

- The prior MCP inventory probe returned a provider domain from a stale
  account view. The final actual MCP route sends zero requests after
  disablement and stops after a first page when disabled between pages.
  A revoked result withholds the partial list.
- Raw detail and nameserver fallback replies are withheld after a
  committed disable. The MCP cache and row overlays retain their
  existing behavior. A live inventory fixture preserves account labels
  and date qualification without writing the portfolio.
- The request scope is shared by reads and mutations. The tracked
  provider lookups and domain controls forward it through SDK options,
  keeping the original routing and pacing.
- A separate direct MCP connection-diagnostic probe still sent one
  synthetic provider request and reported success after a durable
  disable. Connected-account diagnostics are next.
- Final Node 22 verification passed 1,173 tests across 61 files with
  one default skip. Engine `.119` provenance, architecture, lint,
  typecheck, security, Relay, Demo, site, changelog and seven Worker
  dry-runs passed. All four Web assets match `.117`. Both D1 migration
  streams have an empty diff. The graph has 713 source files, 3,074
  import edges and no runtime or type-inclusive cycles.

## Durable admission for connected-account diagnostics

- Two-Worker Web and synthetic MCP fixtures deny an unsent diagnostic
  after disablement and withhold replies revoked during the request.
  Credential replacement invalidates the Web reply; a label-only rename
  preserves it.
- The managed-proxy diagnostic uses the same account authority. Tests
  preserve the saved override and cached client, use the selected
  managed route, and preserve a provider failure for a current account.
  A new candidate can still be verified and published while the
  registrar's default account is disabled.
- A separate saved-route probe paused a Namecheap diagnostic after its
  send, saved a replacement proxy through the Core API and received a
  success from the old route. The next diagnostic used the new route.
  Binding connection authority to the route is the next scope.
- Final Node 22 verification passed 1,182 tests across 61 files with
  one default skip. Engine `.120` provenance, architecture, lint,
  typecheck, security, Relay, Demo, site, changelog and seven Worker
  dry-runs passed. All four Web assets match `.119`. Both D1 migration
  streams have an empty diff. The graph has 713 source files, 3,074
  import edges and no runtime or type-inclusive cycles.

## Registrar connection route version admission

- The prior proxy-change probe returned a success on the old route.
  The final fixtures reject that reply and reject a durable proxy
  assignment changed by another Worker. Renaming the selected profile
  and editing an unrelated profile keep the diagnostic valid.
- A two-Worker route change leaves a previously queued registrar write
  unsent and stops a late inventory result before cache and history.
  Encrypted D1 tests verify projected route admission, commit and merge
  while leaving display labels outside the match.
- A separate linked-market probe showed the old observation still
  reported current after its registrar proxy was replaced. Its
  queued connection version also remained equal. Market route
  admission is next.
- Final Node 22 verification passed 1,189 tests across 61 files with
  one default skip. Engine `.121` provenance, architecture, lint,
  typecheck, security, Relay, Demo, site, changelog and seven Worker
  dry-runs passed. All four Web assets match `.120`. Both D1 migration
  streams have an empty diff. The graph has 713 source files, 3,075
  import edges and no runtime or type-inclusive cycles.

## Market connection route version admission

- Linked and standalone route fixtures now invalidate the captured
  observation and queued version after proxy replacement. Profile
  renames and unrelated profile changes retain the version. Concurrent
  market metadata edits survive a stale verification update.
- The dual-Worker queue fixture reports a changed connection with zero
  provider writes after route reassignment. A separate in-flight write
  returns its confirmed result and leaves stale cache data unpublished.
- Late-sync regressions initially timed out. A local admission rejection
  was classified as a retryable network failure, delaying successive
  reads. The transport now preserves the interruption, and all 15
  targeted Worker regressions passed after the fix.
- A separate native Afternic fixture paused the Core listing-defaults
  handler and replaced the selected proxy. It still returned the old
  route's settings. Direct market read admission is next.
- Final Node 22 verification passed 1,374 tests across 68 files with
  one default skip, including the five supported market client suites.
  Engine `.122` provenance, architecture, lint, typecheck, security,
  Relay, Demo, site, changelog and seven Worker dry-runs passed.
  All four Web assets match `.121`. Both D1 migration streams have an
  empty diff. The graph has 713 sources, 3,076 import edges and no
  runtime or type-inclusive cycles.

## Durable admission for direct market reads

- The native Afternic fixtures exercise both the Core API and MCP through
  a synthetic proxy. A reply from a superseded route is rejected and
  a fresh request returns the settings from the replacement route.
- Live market results use the captured connection. Stored statistics
  and queue planning read capabilities from the catalog. Grading
  submission retains the write receipt and its existing result shape.
- The architecture check admits catalog and service imports and rejects
  raw provider access through an alias or dynamic import in a handler.
- A separate two-Worker probe paused a hydrated proxy removal while
  another Worker assigned an account to the profile. Removal returned
  success, deleted the profile and left the durable account pointing
  to it. Proxy retirement and assignment are next.
- Final Node 22 verification passed 1,388 tests across 71 files with
  one default skip. Engine `.123` provenance, architecture, lint,
  typecheck, security, Relay, Demo, site, changelog and seven Worker
  dry-runs passed. All four Web assets match `.122`. Both D1 migration
  streams have an empty diff. The graph has 713 source files, 3,076
  import edges and no runtime or type-inclusive cycles.

## Atomic proxy retirement and assignment

- The pre-change two-Worker fixture returned a successful removal and
  kept a registrar account pointing to the deleted proxy. The regression
  now verifies both commit orders. It also inserts a standalone market
  account after hydration and checks that removal preserves its other
  metadata.
- Storage tests cover a successful mixed batch and a competing account
  insert between the two collection reads. The latter preserves the
  profile and both original selections. A desktop market connection
  fixture verifies that withdrawing the route during provider validation
  leaves no account or credentials.
- A separate Namecheap fixture paused candidate validation on the
  original proxy and replaced the profile. The candidate still connected
  with the same profile ID even though the replacement was never used
  in validation. Carrying the validated physical route into registrar
  candidate publication is next.
- Final Node 22 verification passed 1,393 tests across 71 files with
  one default skip. Engine `.124` provenance, architecture, lint,
  typecheck, D1 lineage, security, Relay, Demo, site and the seven
  Worker dry-runs passed. All four Web assets match `.123`. Both D1
  migration streams have an empty diff. The graph has 714 source files,
  3,084 import edges and no runtime or type-inclusive cycles.

## Registrar candidate publication through the validated route

- The baseline Namecheap probe published a candidate using a replaced
  fixed-IP profile with the same ID. Candidate creation now carries the
  validation snapshot through name and credential deduplication. The
  conditional batch includes its route projection.
- GoDaddy Optional settings saves bind the validated route and, when
  retained, the account's current proxy selection. The route-resolving
  code now has one owner and the account service supplies the saved
  assignment guard.
- Two authenticated Workers exercised profile URL, egress and label
  changes during validation. Separate cases changed the profile after
  D1 had prepared the conditional batch. Physical changes rejected the
  publication, label edits stayed publishable and storage retries did
  not repeat provider validation. Managed-route and GoDaddy Optional
  settings fixtures passed as well.
- A synthetic Dynadot Lander DNS read still accepted its reply after
  the stored credential row was replaced. Native Lander DNS admission
  is the next scope.
- The Node 22 matrix covered 76 files and 1,493 tests. The first run
  passed 1,481, skipped one and had 11 failures confined to the Lander
  job suite, including timeouts and state assertions. The unchanged
  branch passed all 33 Lander job tests in isolation with the original
  timeouts. Two representative tests also passed at the prior commit.
  The combined coverage records 1,492 passes and one default skip.
- Engine `.125` provenance, architecture, lint, typecheck, D1 lineage,
  security, Relay, Demo, site and seven Worker dry-runs passed. All four
  Web assets match `.124`. Both D1 migration streams have an empty
  diff. The graph has 714 source files, 3,084 import edges and no
  runtime or type-inclusive cycles.

## Native Lander DNS connection admission

- The original Dynadot probe accepted a suspended read after the durable
  credential row changed. Both adapters now use the shared account,
  credential, enablement and route checks for coherent snapshots,
  dispatch admission and readback. The native send checks the job fence
  in both adapters. Dynadot applies the check after local pacing.
- The durable recovery fixture distinguishes a rejected, unsent mutation
  from an acknowledged one whose verification was interrupted. Only a
  new unsent intent is cleared. Readback in a fresh step reconciles an
  acknowledged write once, without repeating the native mutation.
- A separate Worker transport probe paused the shared proxy scheduler
  and replaced the durable credential before releasing the lease. The
  tunnel still received the original authorization. Carrying admission
  through the scheduler is the next batch.
- Final serial Node 22 verification passed 1,531 tests across 77 files
  with one default skip. This includes all 94 native DNS, Worker and
  recovery tests. Engine `.126` provenance, architecture, lint, typecheck,
  D1 lineage, security, Relay, Demo, site and seven Worker dry-runs passed.
  The four Web assets match `.125`, both migration streams are unchanged
  and the graph has 716 sources, 3,087 edges and no runtime or
  type-inclusive cycles.

## Request admission after the proxy lease

- The baseline synthetic Cloudflare DNS write reached the tunnel with
  its old token after the account changed during lease acquisition.
  Native DNS, saved registrar and saved market fixtures now reject
  at that boundary and release the lease without constructing a tunnel.
- Tests cover an expired dispatch budget, a confirmed write received
  after credential rotation and the desktop streamed-body boundary.
  Shared Dynadot pacing, cooldown and fenced release stay in their
  existing owners.
- A separate Namecheap candidate fixture replaced the selected proxy
  while acquisition waited. The candidate still sent validation over
  that proxy before publication correctly rejected it. Admission during
  candidate validation is the next batch.
- Final serial Node 22 verification passed 1,563 tests across 81 files
  with one default skip. Engine `.127` provenance, architecture, lint,
  typecheck, D1 lineage, security, Relay, Demo, site and seven Worker
  dry-runs passed. All four Web assets match `.126`, both migration
  streams are unchanged and the graph has 717 sources, 3,092 edges
  and no runtime or type-inclusive cycles.

## Candidate validation before provider dispatch

- The original Namecheap candidate sent validation through a replaced
  proxy before refusing to publish. The new Worker transport fixture
  shows no tunnel opening and no account or credential publication.
  Renaming the same physical proxy still allows validation and saving.
- The GoDaddy fixture covers the Optional lookup for first connections
  after the primary test and for existing accounts whose record is
  retired while queued. A stale Optional request is not treated as
  bad vendor credentials.
- Candidate market fixtures cover initial connect, replacement credentials
  and linking to a registrar. The captured account and linked credential
  are checked through the existing durable publication condition.
- A separate saved Namecheap fixture rotated the credential row after
  route admission and while the final enablement read was waiting.
  The transport received the old test credential. A combined
  dispatch predicate and D1 reproduction are next.
- Final serial Node 22 verification passed 1,570 tests across 81 files
  with one default skip. Engine `.128` provenance, architecture, lint,
  typecheck, D1 lineage, security, Relay, Demo, site and seven Worker
  dry-runs passed. All four Web assets match `.127`, both migration
  streams are unchanged and the graph has 717 sources, 3,092 edges
  and no runtime or type-inclusive cycles.

## One saved registrar dispatch predicate

- The two-Worker D1 baseline sent a provider request after credential
  rotation or target disablement during the separate enablement read.
  The combined predicate stops both requests. A sibling toggle
  refreshes the shared projection and allows the selected account.
- Desktop-style storage rejected the earlier synthetic late credential
  replacement. Existing diagnostics retain their unsent meaning and
  dispatch never falls through after failed admission.
- Routine registrar writes use the scoped sender and preserve
  confirmed receipts. A synthetic auto-renew fixture covers rotation
  before tunnel handoff and after a provider send.
- An independent shared-D1 fixture expired a bulk claim while its
  final account admission was waiting. The second Worker recovered
  the job before the first Worker sent the queued mutation. Combining
  claim ownership with connection admission is next.
- Final serial Node 22 verification covered 81 files with 1,576
  passes and one default skip. The finalized proxy fixture was
  separately rerun with all 43 tests passing. Engine `.129`
  provenance, architecture, lint, typecheck, D1 lineage, security,
  Relay, Demo, site and the seven Worker dry-runs passed. All four
  Web assets match `.128`, both migration streams are unchanged
  and the dependency graph has 717 sources, 3,092 edges and no
  runtime or type-inclusive cycles.

## Bulk ownership in the dispatch predicate

- Two authenticated Workers sharing D1 blocked unsent registrar and
  market requests when a competing Worker recovered the expired claim.
  The recovered job retained its conservative unknown-outcome state.
- Market cancellation and linked credential rotation both stopped a
  pending send. The deadline test rejects a claim that expires during
  storage admission, even when the durable row still matches.
- Existing late-receipt fixtures pass for both registrar and market
  operations.
- A separate synthetic D1 Cloudflare DNS probe released its lease
  while connection admission was waiting. The previous owner sent
  the write after the release. Native DNS lease admission is next.
- Final serial Node 22 verification passed 1,581 tests across 82 files
  with one default skip. Engine `.130` provenance, architecture, lint,
  typecheck, D1 lineage, security, Relay, Demo, site and seven Worker
  dry-runs passed. All four Web assets match `.129`, both migration
  streams are unchanged and the graph has 717 sources, 3,098 edges
  and no runtime or type-inclusive cycles.

## Native DNS lease and connection admission

- Two real Lander job fixtures sent a DNS write in the baseline
  after either a lease release or a move to restore during connection
  admission. Both now stop before provider handoff. The restore
  state survives the previous worker, and the exact unsent intent
  can be cleared while that worker still owns the captured lease.
- The scoped Dynadot initialization rejects lock removal and an
  expired scope before submission. Workerd fixtures cover the same
  database binding across requests, rotation before handoff and
  preservation of confirmed responses.
- A separate Lander job probe edited the listing during the combined
  lease and connection check. The original approved plan still sent
  a DNS write. Pinning the draft and publication revision at this
  boundary is next.
- Final Node 22 verification covered 82 files with 1,586 passes and one
  default skip, including the final 99 native DNS tests. Engine
  `.131` provenance, architecture, lint, typecheck, D1 lineage,
  security, Relay, Demo, site and seven Worker dry-runs passed.
  All four Web assets match `.130`, both migration streams are
  unchanged and the dependency graph has 717 sources, 3,104 edges,
  and no runtime or type-inclusive cycles.

## Approved listing revision at DNS dispatch

- The real Lander fixture blocked a late draft edit, replacement
  publication and page pause. The step recorded a hold and cleared the
  unsent intent. Refreshing control evidence without
  changing the reviewed revisions was accepted.
- An existing publication can still precede the approved private draft.
  Automatic publication uses the resulting operational revision, and
  restore remains executable after subsequent private edits.
- An independent local fixture moved a Lander job to restore while its
  automatic Sales publication was preparing. DNS stayed unsent, but the
  old step still published the page. Publication transaction admission
  is the next batch.
- Final Node 22 verification covered 82 files with 1,591 passes and one
  default skip, including the final 104 native DNS tests. Engine `.132`
  provenance, architecture, lint, typecheck, D1 lineage, security,
  Relay, Demo, site and seven Worker dry-runs passed. All four Web
  assets match `.131`, both migration streams are unchanged, and
  the graph has 717 sources, 3,101 edges and no runtime or type-inclusive
  cycles.

## Active Lander approval in the publication transaction

- A D1 fixture paused automatic publication while the job was moved
  to restore. The previous implementation published anyway. Restore,
  cancellation and lease expiry now stop the publication and preserve
  the review, listing state and publication events.
- An active approved job can still use the matching Sales review
  after its original manual expiry. The job leaves that expiry intact,
  and a different reviewed publication cannot use its authorization.
- A separate local D1 probe held an ordinary publication in preparation
  until its review expired. The commit still used its early timestamp
  and published. Checking ordinary review expiry at commit is next.
- Final Node 22 verification covered 93 files with 1,759 passes and one
  default skip, including 109 native DNS tests and the expanded Sales
  and publication matrix. Engine `.133` provenance, architecture,
  lint, typecheck, D1 lineage, security, Relay, Demo, site and seven
  Worker dry-runs passed. All four Web assets match `.132`. Both
  migration streams are unchanged, and the graph has 717 sources,
  3,101 import edges and no runtime or type-inclusive cycles.

## Database-time publication deadlines

- Ordinary Sales reviews that expire during preparation or reservation
  cannot consume the review or publish the listing. The writer also
  rejects a verified control observation that expires during reservation.
- A shop review or member-control expiry stops the shop transaction.
  A parent change-set expiry rolls back both Sales and owner-site
  publication while leaving their receipts unused.
- A separate compound fixture expired the parent while its Sales child
  prepared. Both publications stayed uncommitted, but the still-valid
  child called route reservation. Carrying the parent check to that
  handoff is next.
- Final Node 22 verification covered 93 files with 1,763 passes and one
  default skip, including 109 native DNS tests. Engine `.134`
  provenance, architecture, lint, typecheck, D1 lineage, security,
  Relay, Demo, site and seven Worker dry-runs passed. All four Web
  assets match `.133`. Both migration streams are unchanged, and the
  graph has 718 sources, 3,106 import edges and no runtime or
  type-inclusive cycles.

## Parent approval at the Sales route handoff

- The local compound fixture expired the parent before child route
  reservation. The new guard stopped the reservation and both tenant
  publications. A second fixture changed a dependency inside the
  grouped read and was denied. A current parent reached the route
  handler once and committed.
- An ordinary sale with a changed draft cannot reserve its old
  revision. The Lander wait-before-commit fixture still verifies
  cancellation or lease expiry after a valid reservation.
- A separate local D1 probe let a Lander confirmation expire before
  approval SQL ran. The old check still moved the job to running.
  Evaluating its deadline in the transaction is next.
- The Node 22 matrix covered 93 files with 1,767 passes and one
  default skip. Restoring the existing public manifest reader
  resolved both initial failures. The affected publication suites
  then passed all 49 tests across four files. Engine `.135`
  provenance, architecture, lint, typecheck, D1 lineage, security,
  Relay, Demo, site and seven Worker dry-runs passed. All four Web
  assets match `.134`. Both migration streams are unchanged. The
  graph has 718 sources, 3,108 import edges and no runtime or
  type-inclusive cycles.

## Database-time Lander approval and checkpoints

- The local approval fixture let the deadline pass before executing
  the batch. The job remained awaiting review and its item remained
  ready. A live approval queued the item and retained its idempotent
  response after the original deadline.
- A real Lander step with a short synthetic lease previously stored
  an unsent DNS intent after expiry. The database-time checkpoint
  stops the intent and the provider call. Ready state and digest now
  persist together.
- A separate D1 probe held an older DNS discovery until a second
  step leased the newer snapshot. The older discovery still replaced
  that sealed evidence. Discovery ownership is next.
- Final targeted Node 22 verification passed all 308 tests across
  20 files, including 112 native DNS tests and the related hosting,
  publication and D1 suites. Engine `.136` provenance, architecture,
  lint, typecheck, D1 lineage, security, Relay, Demo, site and seven
  Worker dry-runs passed. All four Web assets match `.135`, both
  migration streams are unchanged, and the graph has 718 sources,
  3,108 edges and no runtime or type-inclusive cycles.

## Leased Lander discovery and work hints

- Active discovery now prevents a second read or execution from
  claiming the same item. Once the original lease expires, an older
  success or failure leaves the newer leased checkpoint and state
  intact.
- A cancelled job no longer returns a preparation hint after an
  asynchronous snapshot read. The response shape and later step
  reference remain unchanged.
- A separate hosted scheduler fixture issued a valid work hint and
  then cancelled the simulated tenant item. The workspace fence
  still admitted hosted preparation. Tenant revalidation at that
  handoff is next.
- Final targeted Node 22 verification passed all 340 tests across
  21 files, including 116 native DNS tests and the related hosted,
  publication and D1 suites. Engine `.137` provenance, architecture,
  lint, typecheck, D1 lineage, security, Relay, Demo, site and seven
  Worker dry-runs passed. All four Web assets match `.136`, both
  migration streams are unchanged, and the graph has 718 sources,
  3,108 import edges and no runtime or type-inclusive cycles.

## Tenant work authority at the hosted Lander boundary

- Work hints carry an opaque proof of the exact tenant checkpoint.
  A signed D1 authority read checks it before hosted preparation,
  verification or cleanup and at guarded writes. The tenant
  matches that checkpoint when it claims a step with the result.
- Regression fixtures cover cancelled work, a changed schedule,
  an active competing lease, and an older tenant without the new
  proof. They verify that denial after a hostname, route or
  certificate intent leaves the unsent intent retryable.
- A separate local detach probe returned a synthetic 503 at the
  tenant binding handoff. The recovery retry removed the provider
  resources and reported completion while the tenant revocation
  remained unacknowledged and the exact hostname claim stayed held.
- The full Node 22 CI unit command passed 3,981 tests in 347
  files, with two skips. Engine `.138` provenance, architecture,
  lint, typecheck, D1 lineage, security, Relay, Demo, site and all
  seven Worker dry-runs passed. All four Web assets match `.137`
  and both migration streams are unchanged. The graph has 719
  sources, 3,113 import edges and no runtime or type-inclusive cycles.

## Recoverable Sales hostname revocation

- A tenant 503 previously left the control row marked detached.
  Lander skipped revocation on retry and removed the provider
  resources while the exact hostname claim stayed held.
- Manual detach, scheduled maintenance and Lander restore now
  share a controller that retains the disabled epoch until the
  tenant acknowledges it. The claim stays held while pending.
  Retained legacy rows can replay the same epoch, and a stale retry
  cannot release a replacement claim. New pending rows have their
  activation challenge invalidated when the operation starts.
- The four-worker Node 22 unit command passed 3,970 tests and
  skipped two. One file hit a local Miniflare `EADDRNOTAVAIL`
  error and passed all 55 tests on a serial rerun. The final 63
  focused tests, gateway dry-run, architecture, lint, typecheck,
  D1 lineage, security, Relay and engine `.138` verification
  passed. The graph has 719 sources, 3,113 edges and no cycles.
- A separate signed gateway probe removed one selected domain in
  tenant D1. The control update detached both hostnames, even
  though tenant D1 still had the retained domain's enabled binding.
  The actual deletion result is the next authority to align.

## Tenant deletion results drive hosted detachment

- Domain history returns the exact canonical names removed.
  The tenant uses them for Sales and notification cleanup. The
  gateway applies its hosted update only to names acknowledged
  by the tenant and to the listing and hostname epochs it read
  before dispatch.
- Native mixed deletion covers a registrar-held name and a
  removable name with both root and www bindings. The retained
  bindings keep their active state. D1 regressions also cover a
  missing or malformed receipt and an epoch replaced during
  dispatch. The negotiated header stays internal and the event
  history body remains streamed.
- All 347 Node 22 test files passed with 3,986 passes and two
  skips. Architecture, lint, typecheck, D1 lineage, security,
  Relay, engine `.139`, Demo, site and seven Worker dry-runs
  passed. All four Web assets match `.138`, both migration
  streams are unchanged and the graph has 721 sources, 3,118
  import edges and no cycles.
- A separate native probe confirmed the exact Sales claim stays
  held even after its removed hostname is marked detached. Claim
  recovery now has a verified handoff to address.

## Atomic Sales hostname and claim detachment

- Tenant-confirmed deletion and manual detach finish through
  one D1 transaction. The same exact control row authorizes
  both the binding change and release of the previous claim.
  Explicit retries repair older detached rows and preserve
  other listings and newer epochs.
- Claim acquisition now requires the live Sales registry
  generation in the D1 write. A paused activation leaves a
  revoked epoch unclaimed when it resumes after detachment.
- An injected write failure leaves the binding and claim
  intact. The 1,001-row fixture also proves rollback of earlier
  segments when a later segment fails.
- The Node 22 unit matrix passed 3,987 tests in 347 files, with
  two skips, before the final statement segmentation. The final
  six affected suites passed all 121 tests. Architecture, lint,
  typecheck, D1 lineage, security, Relay, engine `.139` provenance
  and the hosted gateway and Lander Worker dry-runs passed.
  The graph has 721 sources, 3,119 import edges and no cycles.
- A separate paused provider lookup proved that activation can
  still submit a provider create after its acquired claim is
  released by detach. Provider admission at request time is
  the next boundary.

## Sales hostname authority at dispatch

- Claim acquisition and dispatch now share the exact open
  workspace and current Sales generation rules. The controller
  checks the held claim before provider creation, certificate
  refresh and tenant enablement. Lander retains its existing
  tenant work check at the same handoff.
- Workerd fixtures cover a detach, release or workspace disable
  during provider discovery. They also cover a stale tenant
  enable and loss of the claim after a certificate attempt was
  reserved. The latter clears only the unsent marker. Normal
  creation and uncertain certificate responses retain their
  existing behavior.
- All 125 focused tests passed. The parallel Node 22 matrix
  passed 3,981 tests and skipped two. Three files reported 11
  failures during localhost `EADDRNOTAVAIL` errors. All 123
  tests in those files passed on a serial rerun. Architecture,
  lint, typecheck, D1 lineage, security, Relay, engine `.139`
  provenance and the gateway and Lander Worker dry-runs passed.
  The graph has 721 sources, 3,119 edges and no cycles.
- A separate synthetic probe let both activations of the same
  live generation complete empty discovery. Both sent a create.
  A retained creation intent is the next boundary.

## One Sales hostname create per binding epoch

- Concurrent activations that both saw an empty provider lookup
  now share one durable creation slot. The winning caller must
  still hold its exact intent and binding at dispatch. A Lander
  binding retains its separate qualified preparation ownership.
- Rejected dispatch clears the exact unsent intent. A lost create
  response keeps its marker during empty discovery, and a later
  matching readback stores the provider ID before activation
  continues. Owner plan exports keep the marker private.
- All 129 tests in the six affected hosted suites passed on the
  final source. Architecture, lint, typecheck, D1 lineage,
  security, Relay, engine `.139` provenance and the gateway and
  Lander Worker dry-runs passed. The graph has 721 sources,
  3,119 import edges and no cycles.
- A separate probe retained an unresolved create within the
  original epoch, then replaced the plan. The new epoch sent a
  second create while the first result was still unavailable.
  Retaining unresolved evidence across that replacement is next.

## Retained Sales creation through plan replacement

- Empty provider readback preserves the old epoch and intent.
  Matching readback by the original listing owner supplies the
  provider ID to the replacement plan. A plan composed before
  a concurrent create cannot overwrite the newer intent.
- Detach keeps unresolved evidence visible to Sales, Lander
  and Portfolio admission. A fixture also advances the epoch
  before dispatch and proves that clearing the exact unsent
  marker permits a later create.
- All 133 tests in the six affected hosted suites passed.
  Architecture, lint, typecheck, D1 lineage, security, Relay,
  engine `.139` provenance, and gateway and Lander Worker
  dry-runs passed. The graph has 721 sources, 3,119 edges and
  no cycles.
- A detached readback probe simulated a missing tenant listing
  and later exposed the matching provider hostname. The owner
  plan route and scheduled maintenance left the result pending.
  Recovery for that detached row is next.

## Detached Sales creation readback after listing deletion

- Sales maintenance now uses the retained detached binding to
  look up unresolved provider creates. It maintains the bounded
  queue and retry schedule for empty or ambiguous readback.
- A matching resource fills the provider ID only for the same
  open workspace, listing, epoch, state and creation intent.
  The fixture proves that the row stays detached, that the old
  listing is unnecessary and that an owner can retain the
  provider receipt on a later plan. A successful binding can
  still be detached and receive a fresh plan through its
  established path.
- All 137 tests in the six affected hosted suites passed.
  Architecture, lint, typecheck, D1 lineage, security, Relay,
  engine `.139` provenance, and gateway and Lander Worker
  dry-runs passed. The graph has 721 sources, 3,119 edges and
  no cycles.
- A separate diagnostic confirmed that activation stays pending
  when the provider ID inherited from detached readback later
  returns 404. The next batch will establish the correct
  evidence boundary for that response.

## Retained Sales provider recovery

- Documented Cloudflare 404 with code 1436 triggers exact
  hostname discovery. A unique replacement or a consistent
  empty result advances the current binding through its existing
  receipt or create path. Ambiguous replies preserve the old ID.
- Workerd fixtures prove that delayed provider and DNS reads
  cannot overwrite or revoke a recovered provider identity.
  The provider ID guards certificate refresh, claim receipts
  and tenant enablement.
- All 147 tests in the six affected hosted suites passed.
  Architecture, lint, typecheck, D1 lineage, security, Relay,
  engine `.139` provenance, and gateway and Lander Worker
  dry-runs passed. The graph has 721 sources, 3,120 edges and
  no cycles.
- A separate probe recorded a structured provider quota
  rejection and then restored quota. The same binding stayed
  held during empty readback. Definite rejection handling is
  the next boundary.

## Definitive custom hostname creation rejection

- Sales, Lander and Portfolio now classify Cloudflare custom
  hostname failures through one bounded reader. Documented
  input, authentication and entitlement rejection releases the
  caller's exact creation intent or operation.
- Workerd fixtures cover normal retry after quota, auth and
  input refusal. Duplicate, malformed, conflicting, mismatched
  status and uncertain upstream responses retain their
  original readback or review path.
- All 160 tests in the six affected hosted suites passed.
  Architecture, lint, typecheck, D1 lineage, security, Relay,
  engine `.139` provenance, and gateway and Lander Worker
  dry-runs passed. The graph has 722 sources, 3,123 edges and
  no cycles.
- A separate Portfolio route probe received an unstructured
  403, then verified that the controller sent a second route
  create while the first outcome was unconfirmed. The route
  endpoint contract is the next boundary.

## Exact Worker route receipts and uncertain operation retention

- Portfolio and Lander use a bounded reader for the documented
  Worker route create response. Unqualified HTTP errors,
  partial success and conflicting receipts preserve their
  existing operation. A later route listing alone leaves
  attribution pending.
- Portfolio checks its current route operation, binding,
  certificate and open workspace after discovery. Workerd
  fixtures prove that detach before dispatch prevents the
  send. Detach during a submitted request still permits its
  exact receipt so cleanup can remove the retained route.
- All 169 tests in the six affected hosted suites passed.
  Architecture, lint, typecheck, D1 lineage, security, Relay,
  engine `.139` provenance, and gateway and Lander Worker
  dry-runs passed. The graph has 723 sources, 3,126 edges and
  no cycles.
- A separate certificate probe paused capacity discovery,
  detached the Portfolio binding and then observed one
  certificate create after revocation. That dispatch handoff
  is the next boundary.

## Portfolio certificate dispatch revalidates its operation

- Certificate and route creation share the same D1 authority
  check. Certificate creation runs it after the capacity
  read, immediately before handing off the provider request.
- Workerd fixtures cover detach and workspace disable during
  capacity discovery. A known certificate receipt from a
  submitted request can still be retained on its exact
  detaching operation so maintenance can remove it.
- All 172 tests in the six affected hosted suites passed on
  the final source. Architecture, lint, typecheck, D1 lineage,
  security, Relay, engine `.139` provenance, and gateway and
  Lander Worker dry-runs passed. The graph has 723 sources,
  3,126 edges and no cycles.
- A separate cleanup probe returned an unstructured certificate
  lookup 404. Portfolio marked the row detached and released
  the claim while the fixture's certificate remained present.
  Provider evidence for certificate removal is next.

## Exact certificate removal evidence

- Portfolio and Lander share a bounded deletion reader that
  accepts the exact provider ID or documented absence. An
  ID-less success requires exact by-ID absence readback.
  Conflicting IDs and ambiguous errors leave cleanup pending.
- Workerd fixtures verify that Portfolio retains the
  detaching row and its hostname claim on ambiguous results.
  Lander preparation keeps its positive list fallback, while
  Lander restore requires exact cleanup confirmation.
- All 184 tests in the six affected hosted suites passed.
  Architecture, lint, typecheck, D1 lineage, security, Relay,
  engine `.139` provenance, and gateway and Lander Worker
  dry-runs passed. The graph has 723 sources, 3,126 edges and
  no cycles.
- A separate restore probe confirmed that Lander rejects
  ambiguous provider cleanup after its earlier tenant detach
  released the global claim. Retaining that ownership through
  provider cleanup is next.

## Lander claim retention through provider cleanup

- Tenant routing can be revoked while a Lander binding retains
  its exact hostname claim. Manual Sales revocation, maintenance
  and tenant deletion acknowledgements preserve that boundary.
- Workerd fixtures cover ambiguous provider replies and clean
  retries, ordinary and legacy cleanup, and a foreign claim.
  Cleanup validates the retained claim before every provider
  delete. The shared D1 completion clears the retained IDs and
  releases the prior claim.
- All 188 tests in the six affected hosted suites passed.
  Architecture, lint, typecheck, D1 lineage, security, Relay,
  engine `.139` provenance, and gateway and Lander Worker
  dry-runs passed. The graph has 723 sources, 3,126 edges and
  no cycles.
- A separate route deletion probe returned a synthetic HTTP 206
  success envelope while preserving the route. The provider
  adapter accepted it under the existing route deletion rules.
  Exact Worker route deletion evidence is the next boundary.

## Exact Worker route deletion evidence

- Portfolio and Lander share a complete route-list reader and
  exact deletion receipt handling. A response with the retained
  route ID or a complete list proving its absence can complete
  cleanup. An ID-less success requires follow-up readback.
- Workerd fixtures keep the binding, route ID and hostname
  claim while partial, contradictory and unstructured replies
  leave the outcome unconfirmed. A later confirmed reply or
  list completes the retained operation.
- All 199 tests in the six affected hosted suites passed.
  Architecture, lint, typecheck, D1 lineage, security, Relay,
  engine `.139` provenance, and gateway and Lander Worker
  dry-runs passed. The graph has 723 sources, 3,126 edges and
  no cycles.
- A separate tenant restore probe deleted the Sales listing
  after a submitted DNS write. Restore held on the missing
  listing and kept the domain lock and submitted change.
  Exact recovery authority for that lifecycle is next.

## Lander restore after an acknowledged listing deletion

- Migration `0015_lander_listing_retirements.sql` records the
  exact job item and listing retirement in the Sales delete
  transaction. A failed delete rolls that receipt back.
- The restore holds on missing proof, a successor listing,
  a pending sale, changed DNS authority or an unobserved
  submission. A valid receipt can restore submitted DNS and
  resume hosted cleanup. Both live and retired restore paths
  recheck their current listing authority at dispatch.
- The initial full matrix passed 4,059 tests, skipped two and
  exposed 18 failures across three maintenance-related files.
  Classifying the receipt as Lander infrastructure resolved
  the regression. The final engine passed all 188 tests in
  the six affected suites, including all three earlier files.
- Architecture, lint, typecheck, D1 lineage, security, Relay,
  engine `.140` provenance, seven Worker dry-runs, Demo and
  site builds passed. All four Web assets match `.139`. The
  graph has 723 sources, 3,128 edges and no cycles.
- A separate preparing-job probe deleted its Sales listing
  and still obtained the old hosted work authority. The
  forward hosting handoff is next.

## Forward Lander hosting authority after listing removal

- The tenant uses the same listing predicate at scheduling,
  hosted token validation and lease claim. Missing, mismatched
  and retired listings cannot admit forward work. The scheduler
  moves stale due items to a retained hold.
- Exact listing deletion also records retirement for the
  domain's unbound frozen work. Discovery creates a draft
  transactionally against its current item and retirement state.
  Workerd fixtures cover deletion before discovery, deletion
  during discovery, listing ID reuse and deletion during
  token validation. Retained cleanup remains available.
- The full Node 22 matrix passed 4,084 tests in 347 files with
  two skips. Architecture, lint, typecheck, D1 lineage,
  security, Relay, engine `.141` provenance, all seven Worker
  dry-runs, Demo and site passed. All four Web assets match
  `.140`. The graph has 723 sources, 3,128 edges and no cycles.
- A separate reviewed-manifest probe accepted an old approval
  after deletion, then held the queued item before forward
  work. Approval-time listing authority is next.

## Lander approval checks ready listing authority

- The tenant reuses its current listing predicate in the D1
  transaction that approves a manifest. A missing, retired,
  mismatched or unbound ready item leaves the review unqueued.
- Workerd tests cover deletion during the approval transaction,
  listing ID reuse and valid approval with an existing held
  item. Accepted retry and deadline behavior remain covered.
- The 78 Lander tests and 51 packaged tenant, gateway and
  runtime tests passed. Architecture, lint, typecheck, D1
  lineage, security, Relay, engine `.142` provenance and all
  seven Worker dry-runs passed. All four Web assets match
  `.141` and the graph has 723 sources, 3,128 edges and no
  cycles.
- A separate draft revision probe kept the listing identity
  and edited the draft. Its old manifest still received both
  approval and hosted authority before the DNS step held it.
  Exact revision checks earlier in that handoff are next.

## Lander approval and hosting use the reviewed Sales revisions

- Migration `0016_lander_reviewed_listings.sql` indexes the
  revisions in each sealed plan against its item generation
  and digest. Ready state and certificate-plan replacement
  write the lookup transactionally. Existing ready and
  running items recover it from the authenticated plan.
- Approval rechecks every ready item in its queue transaction.
  Scheduling, authority validation and step claims recheck
  the same draft and publication versions. Restore remains
  available when terms change or the lookup table is absent.
- The 106 targeted tests passed, including edits and
  republication around approval, stale hosted authority,
  withdrawal, existing plan recovery and migration readiness.
  Architecture, lint, typecheck, D1 lineage, security, Relay,
  engine `.143` provenance, seven Worker dry-runs, Demo and
  site passed. All four Web assets match `.142`. The graph has
  723 sources, 3,128 edges and no cycles.
- The full local Node 22 matrix passed 4,099 tests in 347
  files with two skips. A separate pause fixture preserved
  both reviewed revisions and still received hosted authority
  before the DNS step held. Public availability at that handoff
  remains the next candidate.

## Lander forward work follows Sales publication eligibility

- Published pages must still be available at approval and at
  each approved-work boundary. DNS dispatch uses the same
  page predicate and keeps its per-write operational revision
  check. Recovery retains its independent authority.
- First publication requires the operational revision from
  the exact Sales review. Migration `0017` adds the derived
  lookup value. Existing plans recover it through the shared
  Sales review matcher. The approval recovery loop reads
  private reviews in bounded pages.
- The 177 targeted tests passed, including seller pauses,
  operational changes on private drafts, old-schema recovery
  and normal first publication. Architecture, lint, typecheck,
  D1 lineage, security, Relay, engine `.144` provenance,
  seven Worker dry-runs, Demo and site passed. The four Web
  assets match `.143`. The graph has 723 sources, 3,128 edges
  and no cycles. The full local Node 22 matrix passed 4,106
  tests in 347 files with two skips.
- Two separate Workerd fixtures reproduced stale Sales
  reconciliation writes after a replacement publication and
  after a newer control renewal. Both follow the same runtime
  reconciliation owner and are in the work queue.

## Sales reconciliation compares the state it observed

- The D1 update matches the approved source, availability,
  operational revision and control expiry captured before the
  provider observation. A legacy row without an approved
  source also matches its draft revision. A stale observation
  leaves the newer state intact.
- All 68 Sales tests passed. They cover replacement publication,
  delayed renewal, private editing with a separate approved
  source, and private editing with a legacy draft fallback.
  Architecture, lint, typecheck, D1 lineage, security, Relay,
  engine `.145` provenance, seven Worker dry-runs, Demo and
  site passed. The four packaged Web assets match `.144`.
  The graph has 723 sources, 3,128 edges and no cycles. The
  full Node 22 matrix passed 4,110 tests in 347 files with
  two skips.
- Two signed tenant fixtures accepted a control renewal and a
  revocation for a stale-price page. The public page retained
  the preceding expiry in both cases, including after revocation.
  The work queue records that separate control-state issue.

## DNS control and eligible Sales pages share the same transition

- One tenant lease store owns the DNS receipt and its effects.
  Renewal extends eligible pages, including those with stale
  prices, without changing their published terms. Accepted
  loss removes eligibility for the reader and directory.
- Another local fixture confirmed that a prepared first
  publication could commit after DNS revocation. A new
  loss now advances the private draft's operational revision
  in the receipt transaction. Repeated observations of the
  same loss preserve that revision. Fresh review can publish
  after DNS control returns.
- The new behavior applies when the tenant accepts a control
  observation. Exact replays acknowledge their existing receipt.
  The changes add no migration.
- D1 lineage identifies the new lease store as the sole reader
  and writer of the lease table. Architecture, typecheck, lint,
  security, Relay, engine `.146` provenance and all seven
  Worker dry-runs passed. The four Web assets match `.145`.
  The graph has 724 sources, 3,134 edges and no cycles.
- The full Node 22 matrix passed 4,113 tests in 347 files
  with two skips. High local load caused five default
  five-second timeouts in the focused run. All five passed
  in isolation. The full run used local 20-second test and
  30-second hook limits, with no configuration change.
- Separate Workerd intake fixtures persisted a new inquiry
  after the publication control deadline and an offer after
  its price source expired. The public reader had already
  applied both deadlines. The work queue records the
  write-time cutoff as the next issue.

## Public inquiry writes honor the database deadline

- New inquiries check active domain control in the write
  transaction. Offers also check the price-source deadline.
  An expired request adds no lead, token or mail. An exact
  retry returns a previously committed receipt.
- The 70 Sales tests passed. On the installed `.147` package,
  the public-route and publication-backup suites passed 31
  tests with one skip. Architecture, typecheck, lint, D1
  lineage, engine verification and seven Worker dry-runs
  passed. All four packaged Web assets match `.146`. This
  change adds no migration.
- Separate Workerd fixtures delayed ordinary outbox claims
  and acknowledgements until after their delivery lease
  expired. Both still wrote. The work queue records the
  same write-time cutoff for delivery mutations.

## Sales outbox lease mutations use the database clock

- Issuance, claim, acknowledgement and retry scheduling use
  SQLite time. Leasing and maintenance share the expiry
  statement, which keeps expired attempts in the existing
  unknown state. Reply-address claims verify the grant
  deadline in the same transaction that saves the claim.
- The Sales and hosted notification suites passed 112 tests.
  The exact `.148` source passed all four targeted deadline
  cases, including the maintenance sweep. Architecture,
  typecheck, lint, D1 lineage, engine verification and
  seven Worker dry-runs passed. The four packaged Web
  assets match `.147`. This change adds no migration.
- Separate portfolio notification fixtures proved a late
  send claim and an accepted outbox acknowledgement whose
  event remained pending after retry. The work queue records
  those two boundaries and the existing recovery contract.

## Portfolio notification claims and events follow durable delivery state

- D1 time governs lease creation, expiry and send admission.
  Rejected content changes require the same live lease as a
  claim. Unclaimed work can be leased again. A claimed attempt
  can still be reconciled by its late provider receipt.
- The acknowledgement batch persists both outbox outcome and
  associated events. A fault in event storage rolls both back.
  An exact recorded receipt repairs historical pending events.
- The notification store, hosted preferences and publication
  backup suites passed 26 tests. Architecture, typecheck, lint,
  D1 lineage, engine `.149` verification and all seven
  Worker dry-runs passed. The four packaged Web assets match
  `.148`. This change adds no migration.
- Hosted fixtures reproduced two remaining recovery gaps.
  An accepted attempt stayed unreconciled after opt-out, and
  a stored retryable outcome was ignored with reminders
  enabled. Both fixtures made zero provider sends.

## Hosted notification receipts recover with sending disabled

- Control migration `0030` keeps provider outcomes and
  acknowledgement progress separate. It queues legacy accepted,
  retryable and failed outcomes. Old unknown and suppressed
  records keep their original ambiguity.
- The gateway processes up to five due receipts each cycle,
  independently of reminder preferences and the mail gate.
  A transport failure backs off while other receipts continue.
  Exact tenant rejection stays in the ledger.
- The local delivery fixture recorded one provider acceptance,
  failed the tenant acknowledgement, then recovered after
  disabling mail. Both acknowledgement requests carried the
  same outcome. Recovery made no additional send.
- The 28 focused tests passed. SQLite confirmed the due query
  uses the partial index and checked the backfill against
  all seven legacy ledger states. Architecture, typecheck,
  lint, D1 lineage and seven Worker dry-runs passed.
  The existing `.149` tenant engine verified unchanged.
  The final hosted matrix passed 802 tests in 71 files with
  one skip.
- A separate local fixture changed preferences during the tenant
  claim and still reached the provider stub. The work queue
  records the remaining send admission check.

## Hosted portfolio notification admission reaches the provider boundary

- One control query checks the current owner, verified recipient,
  preference revision and open workspace. The gateway reuses
  it at selection, reservation and after tenant claim and
  unsubscribe link preparation. The final check includes the
  exact attempt.
- Opt-out, closure, address change, lost verification and a
  preference update during preparation all suppress delivery.
  The gateway records the suppression and acknowledges it
  in the tenant. The weekly acceptance checkpoint remains unset.
- The 33 notification tests passed. Architecture, typecheck,
  lint, D1 lineage and the gateway Worker dry-run passed.
  The `.149` tenant engine verified unchanged. This adds
  no migration.
- Two separate Sales mail fixtures still reached the provider
  stub after closure and after recipient verification was
  removed during claim. Those cases are in the work queue.

## Sales email rechecks authority at provider dispatch

- Sales shares the open workspace and verified owner query
  with portfolio notification dispatch. The final Sales read
  rechecks the exact sending attempt after tenant claim.
- Closure, changed owner address, lost verification and seller
  opt-out suppress the affected email. Seller opt-out leaves
  buyer verification and conversation replies available.
  Known suppression is saved and acknowledged.
- The Sales and portfolio notification suites passed 67 tests,
  including six send admission races. Architecture, typecheck,
  lint, D1 lineage and gateway dry-run passed. The `.149`
  tenant engine verified unchanged. This adds no migration.
- A separate gateway and tenant Workerd fixture lost an
  acknowledgement after a provider acceptance. The gateway
  retained the receipt while lease expiry left the tenant
  outbox unknown. The fixture reached the provider stub once.

## Sales acceptance recovery uses the original claimed lease

- The Sales outbox retains the claimed lease when a send
  expires or becomes accepted. A signed acceptance replay
  requires that exact claim. A second replay matches the
  same saved receipt. Legacy rows with cleared tokens remain
  unresolved.
- Control migration `0031` adds a due index and acknowledgement
  state. The gateway reconciles saved acceptances while sending
  is disabled. Old tenant versions back off until the recovery
  endpoint is available.
- The local gateway and tenant sent once to a provider stub.
  The initial acknowledgement failed, the tenant lease expired,
  and an old tenant rejected the recovery route. The upgraded
  tenant restored the acceptance while both send gates were off.
- The 121 Sales tests passed, and the exact receipt replay was
  rerun on the final gateway source. The installed `.150`
  engine passed 31 public-route and backup tests with one skip.
  Architecture, typecheck, lint, D1 lineage, engine verification
  and seven Worker dry-runs passed. The four Web assets match
  `.149`. No tenant migration is introduced.
- A distinct explicit rate-limit failure stayed unknown in the
  tenant after acknowledgement loss. The known rejection
  remains in the gateway ledger for the next recovery change.

## Sales rate-limit recovery honors the exact claim and current link

- Accepted receipts and explicit rate-limit rejections share
  the bounded gateway sweep. The tenant matches the original
  claim and the known refusal. A retry keeps its one-hour
  delay and five-attempt cap. An exact replay preserves due time.
- Recovery and claims use the same lead, suppression and
  access-link conditions. A replaced or too-short link results
  in suppression. A link that expires while waiting also
  blocks the eventual send claim.
- The 127 Sales tests passed, including both gateway-to-tenant
  receipt outcomes across acknowledgement loss and expiry.
  The installed `.151` engine passed 31 public-route and
  backup tests with one skip. Architecture, typecheck, lint,
  D1 lineage, engine verification and seven Worker dry-runs
  passed. The four Web assets match `.150`.
  SQLite verified that both gateway queries use the updated
  index in control migration `0032`. There is no tenant migration.
- Two separate fixtures found that explicit provider
  suppression and validation rejection still left the tenant
  unknown after acknowledgement loss. These are the next
  terminal outcomes to reconcile.

## Sales terminal receipts settle the original claim

- A shared contract classifies provider errors and validates
  recovery evidence. Acceptance, retry and terminal routes
  use one tenant transition. Definitive suppression or
  validation rejection stays terminal on exact replay.
- The 131 Sales tests passed, including gateway-to-tenant
  recovery for both terminal outcomes and late and already
  applied exact receipt replay. SQLite verified that all
  three gateway query versions use the due index from
  control migration `0033`.
- The installed `.152` engine passed 31 public-route and
  backup tests with one skip. Architecture, typecheck, lint,
  D1 lineage, engine verification and seven Worker dry-runs
  passed. The four Web assets match `.151`. This adds no
  tenant migration.
- A separate fixture lost a suppression acknowledgement
  after an opt-out blocked provider dispatch. That known
  unsent attempt remained unknown in the tenant. Recovery
  needs a distinct persisted admission decision.

## Sales known-unsent suppression carries gateway evidence

- The gateway records the pre-send suppression decision in its
  own column. Its provider receipt stays empty. Immediate and
  delayed recovery use the same exact terminal replay, which
  requires the original claimed lease.
- The end-to-end fixture opted out after claim, dropped the
  acknowledgement, expired the lease, and recovered with mail
  disabled. The provider was never called. A legacy suppressed
  row with an empty receipt stayed outside the replay queue.
- The 133 Sales tests passed. SQLite verified that all four
  gateway query generations use the index from control
  migration `0034`. The new column rejects combinations of
  gateway evidence with a provider receipt or non-suppressed
  state.
- The installed `.153` engine passed 31 public-route and
  backup tests with one skip. Architecture, typecheck, lint,
  D1 lineage and seven Worker dry-runs passed. The four
  Web assets match `.152`. There is no tenant migration.
- A separate pre-claim opt-out fixture made no provider call
  and never received a claim. After the acknowledgement was
  lost, expiry still produced unknown. That case is in the
  work queue.

## Sales reclaims expired reservations before the send claim

- The only hosted Sales provider dispatch follows successful
  tenant claim. Expiry now returns an unclaimed reservation
  to retryable, releases its unused attempt and invalidates
  the old lease. Claimed expiries keep their unknown state
  and original claim identity.
- A local opt-out fixture lost a pre-claim acknowledgement,
  recovered the reservation under a new lease, and applied
  current suppression. The provider was never called.
  Historical unknown rows remain untouched.
- The 135 Sales tests passed, including the delayed claim,
  stale acknowledgement and cleanup paths. The installed
  `.154` engine passed 31 public-route and backup tests
  with one skip. Architecture, typecheck, lint, D1 lineage
  and seven Worker dry-runs passed. The four Web assets
  match `.153`. This adds no migration.
- A separate fixture confirmed that five quota deferrals
  can mark a message failed without a claim or any provider
  call. The work queue records the remaining attempt issue.

## Sales counts attempts on the successful send claim

- Both claim paths increment attempts in the same D1 write.
  New leases and pre-claim deferrals preserve the count.
  A fifth claimed provider retry reaches the existing cap.
- Tenant migration `0018` binds claim-time accounting to the
  exact lease. A pre-upgrade reservation is charged once.
  A deferral or expiry returns its unused reservation.
- The 140 Sales tests passed. A gateway fixture deferred six
  times under quota without a claim, then sent once after
  quota became available. Its final attempt count was one.
- The `.155` migration and integration suites passed 82 tests
  with one skip. The historical migration fixture now applies
  migrations chronologically and verifies an in-flight lease
  retains its old charge across `0018`. Architecture,
  typecheck, lint, D1 lineage and seven Worker dry-runs passed.
  The four packaged Web assets match `.154`.
- Two local quota fixtures exercised a workspace-cap denial
  and a shared-campaign denial. Each denied delivery while
  incrementing the Sales global bucket. The work queue
  records the remaining reservation issue.

## Hosted email quotas reserve the full bucket set together

- Sales, authentication and portfolio mail reserve their own
  limits and the shared campaign in one D1 transaction.
  Denials leave every ledger unchanged. Admitted provider
  attempts still count when the provider fails.
- The 141 focused tests covered workspace and campaign
  denials, concurrent reservations, auth mail quota handling
  and portfolio headroom. The 18 platform and on-demand
  integration tests also passed. Architecture, typecheck,
  lint, D1 lineage and gateway dry-run passed. The `.155`
  tenant engine verified unchanged. This adds no migration.
- An isolated run of the hourly gateway scheduler removed
  expired shared counters while retaining expired Sales
  counters. Active counters and the shared lifetime bucket
  remained intact. The work queue records the retention gap.

## Hourly retention covers both email budget ledgers

- The shared budget owner supplies both expiry statements to
  the existing hourly gateway batch. It uses one cutoff and
  protects campaign lifetime keys, including older finite
  expiry values.
- The real scheduled handler preserved both ledgers on the
  two-minute tick, then deleted expired counters from both
  on the hourly tick. Active rows and the campaign lifetime
  count stayed intact.
- The 26 related tests passed. Architecture, typecheck, lint,
  D1 lineage and the gateway dry-run passed. Engine `.155`
  verified unchanged and this adds no migration.
- The lineage report includes the shared owner's possible
  writes to both ledgers. It omits the quota checks that
  read both finite table names in a composed fragment. The
  work queue records that audit gap.

## D1 lineage traces finite table reads inside composed fragments

- The analyzer follows const aliases and supported synchronous
  array fragments into prepared SQL. Real lineage adds 29
  possible reads across quota, renewal lease and maintenance
  code. Existing literal references, migrations, trigger
  ownership and all 78 computed holds remain the same.
- Regression fixtures cover a readonly array with finite table
  names, custom methods, async callbacks and unused templates.
  The fixtures are modules so their declarations stay isolated.
  All seven lineage and architecture tests passed. The
  architecture check and pinned engine verification passed.
- SQLite executed a separate literal and comment fixture without
  writes. The report recorded both strings as writers. That
  lexical boundary is in the work queue.

## D1 lineage distinguishes table operands from SQL examples

- Replaced the reference matcher with shared SQLite token scanning
  for source SQL, computed table slots and trigger bodies. Kept
  identifier quoting and accepted comments between statement tokens.
- Fixture coverage includes escaped string delimiters, line and
  block comments, a trigger with no body writes, quoted table
  operands and computed interpolation inside a string literal.
- All seven lineage and architecture tests passed. The real report
  matched the previous report byte for byte, including trigger
  lineage and the 78 computed sites.

## Provisioning and recovery share bounded byte counting

- Replaced the private artifact read loop's byte counter with the
  existing bounded chunk consumer. Setup and recovery retain the
  same reader entry point, cancellation and error contract.
- The new stalled-body fixture rejects on the deadline while the
  source's cancellation promise is still pending. Native Worker
  RPC tests cover stalled headers and body, cleanup and prevention
  of late resource writes. All 27 related tests passed.
- Reviewed the isolated Park.io CDP reader. The caller supplies the
  shared export limit, and the browser owns the authenticated fetch
  and strict decoding. The browser realm boundary is recorded.

## Concatenated SQL exposes the fixed QA retirement writes

- Unified SQL decomposition for literal and bounded-reference
  analysis. Tests cover mixed template and concatenated fragments,
  quoted operands, adjacent computed suffixes and fragments inside
  quoted data.
- The real report adds exactly seven possible writes for QA
  retirement. Other table references and all 78 computed sites
  match the previous report. The typed tuple and widened lookup set
  compile to identical QA runtime JavaScript.
- The lineage, architecture and native alarm suites passed. One
  Worker QA test exceeded the 5-second limit during concurrent
  checks. Running the complete QA suite alone passed all 27 tests
  with the existing timeout. Typecheck, lint and the pinned engine
  verification passed.

## Public, account, email and MCP renderers share HTML encoding

- Migrated the five equivalent entity mappings to one portable
  encoder. The owner-site renderer now uses the leaf directly.
- Byte comparisons matched account, portfolio, owner-site, Sales
  and email output for the same input with all five HTML delimiters,
  an existing entity and Unicode. Sales coercion for null, undefined,
  numbers and booleans matched the baseline.
- Built and installed engine `.156`. Preserved unrelated dependency
  metadata when the local npm version rewrote the lockfile. The
  pinned engine archive and source boundary verified together.
- Typecheck, lint, architecture validation, 58 focused tests,
  four security regressions and four loopback relay checks passed.
  The web, demo and six affected Worker bundles built locally.
- The full `.156` suite passed 4,167 tests across 348 files, with
  two opt-in skips. The `.155` baseline passed 4,166 across 347 files.

## Design token ownership follows the published surface scopes

- Mapped the authored palette, typography and layout across six
  surfaces. The approved landing, managed shell, public publication
  pages and upstream site each have an explicit source owner.
- The versioned Archivo asset remains shared. A common visual role
  across surfaces requires a reviewed visual contract. This round
  updates the architecture inventory and work queue.

## Publication preparation no longer appears as computed SQL

- The report drops four calls to the Sales store's array-based
  `prepare` method in Lander, publication review and Sales routes.
  Databases and every table reference match the previous report.
  The remaining 74 computed SQL sites are visible for review.
- Fixtures cover a literal array, a readonly array variable and
  a tuple. All seven lineage and architecture tests passed. The
  architecture check and engine `.156` verification passed.

## Sales backup and restore expose finite D1 targets

- The Sales export reader and restore insert writer share the
  column map's table type. Fixed probe and cleanup arrays retain
  their literal element types through feature-gated branches.
- All seven lineage and architecture tests passed. The repository
  report adds 21 possible reads and 10 possible writes. It retains
  74 computed sites, with only source line numbers moving.
- Transpiled JavaScript for both Sales runtime files is byte-identical
  under the same settings. The `.157` engine package and pin verify.
- Typecheck, lint, four security regressions, four relay checks and
  all three affected Worker dry runs passed. The full `.157` run
  reported 4,165 passes, two skips and two 5-second Workerd timeouts.
  Both affected files passed all 83 tests in a serial run with the
  existing timeout and test code.

## The D1 inventory follows the binding's one-argument contract

- Removed five independently reviewed non-SQL prepare calls from
  the computed inventory. All table and migration data matched the
  previous report, and 69 computed sites remain visible.
- The fixture exercises a two-argument business operation and a
  spread SQL tuple. All seven lineage and architecture tests passed.
  The architecture and `.157` engine checks passed.

## Runtime policy boundaries are recorded by owner

- Reviewed hosted and tenant authentication, marketplace transport
  retries, signed observations, durable Sales delivery and sync
  diagnostics against their actual request and state boundaries.
- The work queue preserves the design approval boundary, browser
  execution boundary and runtime-derived D1 evidence. Each has a
  concrete condition for reviewing a future change.
