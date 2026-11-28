# Portable storage ownership

This source inventory covers all 40 production declarations of the core
`Namespace` class. The current scan resolves names through TypeScript
symbols and read flags from the actual constructor. Each name had one
declaration. The modules linked below own the values and their contracts.
Migration code and backup readers may refer to the same durable names.
Run `node scripts/check-architecture.mjs --storage` to read the current
owners and flags from source.

A cache flag makes a namespace eligible for the application's cache clear.
A local flag keeps it out of the ordinary namespace export and leaves it
alone during a restore. The backup codec applies its own validation and
sanitization after the namespace layer. There are 11 cache and five local
namespaces, including two with both flags.

| Persistent name                  | Declaring owner                                                                            | Cache | Local |
| -------------------------------- | ------------------------------------------------------------------------------------------ | ----- | ----- |
| `bulk-jobs`                      | [core/services/bulk-jobs.ts](../../src/core/services/bulk-jobs.ts#L131)                    | —     | —     |
| `domain-events`                  | [core/services/domain-events.ts](../../src/core/services/domain-events.ts#L27)             | —     | —     |
| `domain-folders`                 | [core/services/folders.ts](../../src/core/services/folders.ts#L22)                         | —     | —     |
| `domain-list-prices`             | [core/services/list-prices.ts](../../src/core/services/list-prices.ts#L17)                 | —     | —     |
| `domain-notes`                   | [core/services/domain-events.ts](../../src/core/services/domain-events.ts#L28)             | —     | —     |
| `domain-prices`                  | [core/services/pricing.ts](../../src/core/services/pricing.ts#L104)                        | —     | —     |
| `dynadot-pricing-capabilities`   | [core/services/dynadot-transport.ts](../../src/core/services/dynadot-transport.ts#L21)     | —     | Yes   |
| `exchange-rates`                 | [core/services/exchange-rates.ts](../../src/core/services/exchange-rates.ts#L29)           | Yes   | —     |
| `folders`                        | [core/services/folders.ts](../../src/core/services/folders.ts#L21)                         | —     | —     |
| `hosted-legacy-events`           | [core/storage/legacy-records.ts](../../src/core/storage/legacy-records.ts#L4)              | —     | —     |
| `hosted-legacy-folders`          | [core/storage/legacy-records.ts](../../src/core/storage/legacy-records.ts#L5)              | —     | —     |
| `imported-domains`               | [core/services/imported-domains.ts](../../src/core/services/imported-domains.ts#L30)       | —     | —     |
| `market-accounts`                | [core/services/markets/accounts.ts](../../src/core/services/markets/accounts.ts#L60)       | —     | —     |
| `market-credentials`             | [core/services/markets/accounts.ts](../../src/core/services/markets/accounts.ts#L61)       | —     | —     |
| `market-domain-stats`            | [core/services/markets/traffic.ts](../../src/core/services/markets/traffic.ts#L51)         | —     | —     |
| `market-last-sync`               | [core/services/markets/accounts.ts](../../src/core/services/markets/accounts.ts#L62)       | —     | —     |
| `market-listings`                | [core/services/markets/sync.ts](../../src/core/services/markets/sync.ts#L52)               | Yes   | —     |
| `market-sales`                   | [core/services/markets/sync.ts](../../src/core/services/markets/sync.ts#L55)               | —     | —     |
| `market-search-snapshots`        | [core/services/markets/traffic.ts](../../src/core/services/markets/traffic.ts#L52)         | —     | —     |
| `market-stats`                   | [core/services/markets/sync.ts](../../src/core/services/markets/sync.ts#L57)               | —     | —     |
| `mcp`                            | [core/mcp/oauth.ts](../../src/core/mcp/oauth.ts#L74)                                       | —     | —     |
| `meta`                           | [core/revision.ts](../../src/core/revision.ts#L17)                                         | —     | Yes   |
| `notification-preference-drafts` | [core/services/renewal-decisions.ts](../../src/core/services/renewal-decisions.ts#L42)     | —     | —     |
| `rdap-authorities`               | [core/services/rdap-authority.ts](../../src/core/services/rdap-authority.ts#L3)            | Yes   | —     |
| `rdap-creation-retries`          | [core/services/registry-creation.ts](../../src/core/services/registry-creation.ts#L9)      | Yes   | —     |
| `rdap-lookups`                   | [core/services/registration-lookup.ts](../../src/core/services/registration-lookup.ts#L15) | Yes   | —     |
| `registrar-accounts`             | [core/services/accounts.ts](../../src/core/services/accounts.ts#L43)                       | —     | —     |
| `registrar-credentials`          | [core/services/credentials.ts](../../src/core/services/credentials.ts#L32)                 | —     | —     |
| `registrar-details`              | [core/services/cache.ts](../../src/core/services/cache.ts#L34)                             | Yes   | —     |
| `registrar-domains`              | [core/services/cache.ts](../../src/core/services/cache.ts#L33)                             | Yes   | —     |
| `registrar-last-sync`            | [core/services/domain-history.ts](../../src/core/services/domain-history.ts#L75)           | —     | —     |
| `registrar-portal-quotes`        | [core/services/pricing.ts](../../src/core/services/pricing.ts#L113)                        | Yes   | Yes   |
| `registrar-proxies`              | [core/services/proxy-profiles.ts](../../src/core/services/proxy-profiles.ts#L12)                         | —     | —     |
| `registrar-tld-rates`            | [core/services/pricing.ts](../../src/core/services/pricing.ts#L139)                        | Yes   | —     |
| `registrars`                     | [core/services/registrar-state.ts](../../src/core/services/registrar-state.ts#L10)         | —     | —     |
| `registry-creation-dates`        | [core/services/registration-lookup.ts](../../src/core/services/registration-lookup.ts#L18) | Yes   | —     |
| `renewal-decisions`              | [core/services/renewal-decisions.ts](../../src/core/services/renewal-decisions.ts#L12)     | —     | —     |
| `renewal-pricing-jobs`           | [core/services/registrars.ts](../../src/core/services/registrars.ts#L343)                  | Yes   | Yes   |
| `settings`                       | [core/services/settings.ts](../../src/core/services/settings.ts#L28)                       | —     | —     |
| `sync-monitor`                   | [core/services/sync-diagnostics.ts](../../src/core/services/sync-diagnostics.ts#L13)       | —     | Yes   |

## Runtime boundaries

- The namespace façade owns hydration and serialized writes. Desktop backs
  it with JSON files and seals the three credential or proxy namespaces
  through safeStorage when available under the current storage policy.
  See [namespace runtime](../../src/core/storage/namespace.ts) and
  [desktop wiring](../../src/electron/storage/index.ts).
- The tenant Worker backs the façade with D1 and seals the namespace store
  using its derived root-key cipher. The preflight uses the same D1 and
  encryption format for its direct authentication reads. See
  [Worker bootstrap](../../src/worker/index.ts) and
  [MCP preflight](../../src/worker/mcp-preflight.ts).
- Direct D1 tables belong to their own feature stores and migrations.
  They include hosted control-plane state and tenant Sales, publication
  and related workflows. This inventory describes the portable namespace
  façade. The direct table owners need a separate lineage audit.
  See [architecture map](README.md) and [storage model](../storage-model.md).
- The runtime registers namespace objects in a set. The current source
  has unique names, and the export uses the name as its output key. A
  second live object with the same name could overwrite the first object's
  export. The CI check rejects duplicate names and names it cannot
  resolve statically. Its fixture covers an imported alias, a second
  constructor reference, and a dynamically constructed name.

## Direct D1 baseline

Applying the two repository migration streams to separate empty in-memory
SQLite databases produced 41 tenant tables from 14 migrations and 61
control-plane tables from 28 migrations, including five FTS shadow
tables. The [direct D1 lineage report](d1-lineage.md) identifies the
definitions, static SQL references and trigger writers.
