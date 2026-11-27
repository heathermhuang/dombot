# Architecture map

The baseline is hosted main at `c1846066` (27 November 2026). This map records source ownership and runtime boundaries. Release receipts and live bindings govern deployment and provider qualification. See the [implementation inventory](inventory.md), [progress](progress.md), [decisions](decisions.md), and the [work queue](backlog.md).

## Entry points and dependency direction

```mermaid
flowchart TD
  desktop["Electron main + preload"] --> application["Portable API, services and MCP"]
  renderer["React renderer"] -->|"Desktop IPC / web HTTP / in-browser demo"| application
  worker["Self-hosted tenant Worker"] --> application
  gateway["Hosted gateway"] -->|"Signed forwarding"| tenant["Tenant coordinator"]
  gateway -->|"Service RPC"| provisioner["Private provisioner"]
  edge["Public lander edge"] -->|"Directory and published routes"| gateway
  tenant -->|"Pinned Worker + matched web assets"| engine["Engine package"]
  engine -->|"Built from repository source"| application
  audit["Agent readiness Worker"] --> contracts["Shared schemas and pure rules"]
  application --> contracts
  renderer --> contracts
  gateway --> contracts
  application -->|"DocStore"| storage["Electron FS / Worker D1 / demo memory"]
```

The diagram includes runtime calls and artifact relationships. Every local source-import edge covered by the scanner, including type-only references, can be reproduced with `node scripts/check-architecture.mjs --graph`. `npm run architecture:check` enforces portable-layer direction and rejects import cycles, including type-only dependencies, and checks portable namespace ownership. It also restricts direct Cloudflare API endpoint literals in hosted source to the zone and account transport owners. The graph covers Git-visible JS and TS sources, including tooling. It resolves relative and `@/` module specifiers, literal dynamic imports and re-exports. Test fixtures, generated files, assets, computed imports, platform bindings and package-internal edges are outside that scan. The CI engine check separately validates the hosted package boundary and pinned provenance.

| Module                          | Entry points and contracts                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web, desktop and demo UI        | `src/renderer/App.tsx`, renderer host clients under `src/renderer/api/`, `src/preload.ts`, and separate Vite entries. Desktop platform wiring lives in `src/electron/index.ts`; demo fixtures live under `src/core/demo/`.                                                                                                                                                                                       |
| Portable application            | `src/core/api/index.ts` maps method names, input schemas and implementations. `src/shared/ipc.ts` defines the renderer contract. `src/shared/ipc-requests.ts` supplies desktop channels and the browser request names. Domain records, imported inventory and credential field descriptors are owned by their shared domain modules. `src/core/mcp/routes.ts` and the MCP tool modules define protocol behavior. |
| Tenant runtime                  | `src/worker/index.ts` owns self-hosted authentication, request gates and cron; `src/worker/api.ts` adapts the portable API to HTTP. `src/hosted/tenant.ts` and the workspace coordinator wrap the pinned engine artifact for managed tenancy.                                                                                                                                                                    |
| Hosted control plane            | `src/hosted/gateway-worker.ts` and `gateway.ts` compose accounts, authentication, routing and account services. `src/hosted/provisioner.ts` owns the private setup worker and DO interface. Entrypoints and bindings come from `hosted/wrangler.*.jsonc`.                                                                                                                                                        |
| Public publishing               | Hosted directory and edge admissions live under `src/hosted/`. Publication and Sales adapters and storage live under `src/worker/`. Shared document schemas and rendering live under `src/shared/`; `public-portfolio/` contains the portfolio projection assets.                                                                                                                                                |
| Providers and relay             | Registrar SDK version and retained patches are in `vendor/`; portable registrar and market logic is in `src/core/services/` and `src/core/markets/`. Each runtime owns its transport adapter. `relay/server.mjs` is a separately run service with its own fixed-source tests.                                                                                                                                    |
| Public site and release tooling | `site/` is the static site; scripts and hosted changelog modules maintain the feed and archive. `scripts/dombot-engine.mjs` plus `hosted/dombot-engine.lock.json` define the engine artifact. CI orchestrates tests and dry-run builds.                                                                                                                                                                          |

## State ownership and compatibility

The [portable storage inventory](storage-owners.md) lists all core namespaces and their owners.

| State                                                         | Authority and access                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account identity, proofs, sessions, and verification          | Hosted control D1, `hosted/migrations/`, with `accounts.ts`, `email-auth.ts`, `passkeys.ts`, `account-session.ts`, and `verified-recipient.ts` as hosted owners. Self-hosted Worker authentication uses its own Worker configuration and storage.                                                           |
| Workspace mappings, provisioning, and global public addresses | Hosted control D1 and provisioning/coordinator Durable Objects. Account/workspace IDs are durable. DNS/edge routes and provisioning have separate proof, reconciliation and release gates. See [hosted operations](../hosted-operations.md) and [on-demand provisioning](../on-demand-provisioning.md).     |
| Inventory, manual records, settings, and credentials          | Portable typed namespaces in `src/core/storage/namespace.ts` and owning domain services. The `DocStore` seam is implemented by Electron FS, Worker D1, and demo memory. Encryption and backup format are explicit. See [storage model](../storage-model.md).                                                |
| Provider inventory and renewal prices                         | An individual provider observation and its provenance remain distinct from tenant overrides and UI estimates. Registrar accounts, portfolio cache and exact-name quote writes originate in core registrar services and provider adapters.                                                                   |
| Drafts, public snapshots, sales and inquiries                 | Tenant stores and `migrations/` own draft/published data, sales state and lease outcomes. The hosted routing directory owns eligibility and global route claims. See [public domain directory](../public-domain-directory.md) and [Sales contracts](../domain-sales-plan/02-architecture-and-contracts.md). |
| Delivery, checkpoints and transport authority                 | Tenant outbox rows own work to send; hosted control tables own admission, recipient identity, budgets and receipts; provider outcomes have separate reconciliation. See [notification policy](../notifications.md).                                                                                         |
| UI session and selection                                      | Renderer Zustand stores project application data, while page-local selection and request scope live with the owning view. A tenant or hosted store is authoritative for writes.                                                                                                                             |
| Historical release records                                    | Versioned archive files under `site/public/` own stable entry IDs and permalinks. A Git merge, provider result and observed deployment are recorded independently. See [changelog](../changelog.md).                                                                                                        |

The repository has separate root and hosted dependency locks, separate control
and tenant migrations, and a managed engine lock. These are runtime and data
boundaries with existing consumers. Preserve backup readers, durable keys,
external tools, routes, response shapes and route admission when changing
internal ownership.
