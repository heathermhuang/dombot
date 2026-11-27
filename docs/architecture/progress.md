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
  original source. The core cycle remains tracked in the work queue.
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
