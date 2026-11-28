# Direct D1 table lineage

Run `node scripts/d1-lineage.mjs` from the repository to inspect every
table. The script applies the tenant and control-plane migrations to
separate empty SQLite databases. The resulting inventory records first and
latest changed schema definitions, table kinds, static production SQL references,
and trigger writers.

The tenant stream has 14 migrations and 41 tables. The control-plane
stream has 28 migrations and 56 logical tables, including the public
catalog FTS table. Its five FTS shadow tables are listed separately in the
output. These are repository schema counts.

## Tenant state

| Table family                            | Main application writers and compatibility paths                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Portable documents                      | [D1 document adapter](../../src/worker/storage/d1-doc-store.ts) owns the `docs` table. The [namespace inventory](storage-owners.md) maps the logical records inside it.                                                                                                                                                                                                                                                                                                                          |
| Login, session, and root retirement     | [login limits](../../src/worker/login-rate-limit.ts), [session auth](../../src/worker/auth.ts), and [root leases](../../src/worker/root-retirement.ts) own their separate tables.                                                                                                                                                                                                                                                                                                                |
| Publication snapshots and review fences | [publication store](../../src/worker/publication-store.ts) owns the drafts and public snapshots. [Change sets](../../src/worker/publication-change-sets.ts) use `publication_dependencies` as a compare-and-swap generation. Triggers from [migration 0008](../../migrations/0008_publication_change_sets.sql) advance it when dependent tables change.                                                                                                                                          |
| Sales state and inquiries               | [Sales store](../../src/worker/sales-store.ts), [inquiry store](../../src/worker/sales-inquiry-store.ts), [jobs](../../src/worker/sales-jobs.ts), and [reconciliation](../../src/worker/sales-reconciliation.ts) own distinct write paths. [Migration 0013](../../migrations/0013_unlisted_domain_inquiries.sql) rebuilt the inquiry tables under their existing names. [Sales restore batch](../../src/worker/sales-restore-batch.ts) is a separate transactional writer across these families. |
| Lander, notification and Park.io state  | [Lander jobs](../../src/worker/lander-jobs.ts), [notifications](../../src/worker/notification-store.ts), and [Park.io](../../src/worker/parkio-store.ts) own their state and recovery records. Publication and Sales backups coordinate feature restores.                                                                                                                                                                                                                                        |

## Hosted control state

| Table family                          | Main application writers and compatibility paths                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Accounts, sessions and sign-in        | [Accounts](../../src/hosted/accounts.ts), [email auth](../../src/hosted/email-auth.ts), [passkeys](../../src/hosted/passkeys.ts), and [lifecycle](../../src/hosted/lifecycle.ts) share explicit account transitions. The [gateway](../../src/hosted/gateway.ts) composes these with route-specific operations.                                                                                                     |
| Workspace allocation and retirement   | [On-demand setup](../../src/hosted/on-demand.ts) owns allocation. [QA control store](../../src/hosted/production-import-qa-control.ts) owns leased test workspace records and their retirement transactions.                                                                                                                                                                                                       |
| Hosted MCP and delivery control       | [Hosted MCP](../../src/hosted/shared-mcp.ts) owns grants with revocation through accounts. [Recipient verification](../../src/hosted/verified-recipient.ts), [Sales notifications](../../src/hosted/sales-notifications.ts), and [notification preferences](../../src/hosted/notification-preferences.ts) cover distinct delivery and policy records.                                                              |
| Public routing and hostnames          | [Public domain directory](../../src/hosted/public-domain-directory.ts), [portfolio addresses](../../src/hosted/portfolio-addresses.ts), and [hostname claims](../../src/hosted/hostname-claims.ts) own separate identities. [Portfolio](../../src/hosted/portfolio-domains.ts) and [Sales](../../src/hosted/sales-hostnames.ts) use those claims for their publication paths.                                      |
| Catalog, intelligence and observation | [Agent catalog](../../src/hosted/agent-catalog.ts), [referrals](../../src/hosted/agent-referrals.ts), [sync monitor](../../src/hosted/sync-monitor.ts), and [admin](../../src/hosted/admin.ts) own their projections and receipts. [Admin users](../../src/hosted/admin-users.ts) owns the ordered account projection and search used by admin routes. Their SQL references are listed with the appropriate table. |

The executable report is a source audit. Static references establish the
files containing SQL, while ownership depends on the transaction and its
callers. TypeScript resolution attributes local and imported constant SQL
to its prepare calls. Templates retain their known parts and leave a
location for any runtime fragment. The current report still has 40 such
locations. It reports finite candidate table names separately when a
whole template identifier has a bounded TypeScript type. The Sales restore
insert codec contributes possible writers for seven tenant tables. These
are static candidates and the original computed locations remain visible. The
report queries the schema after each ordered migration so replaced table
definitions and live trigger writers are visible.
