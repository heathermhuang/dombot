import { sha256 } from '../shared/sha256';
import { encodeHex } from '../shared/hex';
import {
  FOLDERS_NAMESPACE,
  MCP_NAMESPACE,
  RENEWAL_DECISIONS_NAMESPACE,
  SETTINGS_NAMESPACE,
  SYNC_MONITOR_NAMESPACE,
} from '../core/storage/names';
import { NOTIFICATION_PREFERENCE_DRAFTS_NAMESPACE } from '../shared/notification-policy';
import { SQLITE_TABLE_NAMES_QUERY } from '../shared/sqlite-schema';
import { flushWrites } from '../core/storage/namespace';
import { SCHEMA_VERSION } from '../core/storage/migrations';
import { parseRootSecret, tenantDataCipher } from './keys';
import { withRequestLock } from './lock';
import { withRootLease } from './root-retirement';
import type { DomBotMaintenanceState } from './engine-contract';

// Presence in any of these tables conservatively preserves the old cadence,
// including publication drafts and records still subject to retention.
export const MAINTENANCE_TABLES = [
  'parkio_sources',
  'parkio_credentials',
  'parkio_chunks',
  'publication_change_sets',
  'portfolio_drafts',
  'published_portfolios',
  'sale_drafts',
  'sale_public_sources',
  'sale_destinations',
  'published_sales',
  'sales_reviews',
  'sales_review_items',
  'sales_shop',
  'sales_shop_reviews',
  'sales_jobs',
  'sales_job_items',
  'sales_events',
  'sales_cas_guard',
  'sales_host_bindings',
  'sales_leads',
  'sales_messages',
  'sales_tokens',
  'sales_outbox',
  'sales_abuse',
  'sales_suppression',
  'sales_control_leases',
] as const;
const infrastructure = new Set([
  // The gateway's deterministic connection drain owns these records. They
  // must not wake registrar polling or make an otherwise empty tenant unknown.
  'lander_jobs',
  'lander_items',
  'lander_domain_locks',
  'lander_listing_retirements',
  'lander_reviewed_listings',
  'lander_recovery_archive',
  // Gateway notification dispatch owns these records; they must not wake registrar polling.
  'notification_outbox',
  'notification_events',
  // Historical aggregate counters do not schedule background work.
  'sales_journey_daily',
  'sales_journey_receipts',
  // Sellers reconcile sale DNS on demand. The retained attempts do not schedule work.
  'sale_dns_attempts',
  'publication_dependencies',
  'publication_authority',
  'docs',
  'd1_migrations',
  'login_attempts',
  'session_revocations',
  'retired_roots',
  'root_request_leases',
  'renewal_pricing_lease',
]);
const noMaintenance: readonly string[] = [
  'mcp-generation',
  'single-renewals',
  'renewal-evidence',
  'renewal-evidence-options',
  'renewal-comparisons',
  'renewal-tianhu',
  'renewal-rate-history',
  SETTINGS_NAMESPACE,
  FOLDERS_NAMESPACE,
  MCP_NAMESPACE,
  SYNC_MONITOR_NAMESPACE,
  RENEWAL_DECISIONS_NAMESPACE,
  NOTIFICATION_PREFERENCE_DRAFTS_NAMESPACE,
];
const nonWorkParameters = noMaintenance.map(() => '?').join(',');
const workNamespaces = new Set([
  'market-accounts',
  'market-credentials',
  'market-listings',
  'market-last-sync',
  'market-sales',
  'market-stats',
  'market-domain-stats',
  'market-search-snapshots',
  'hosted-legacy-events',
  'hosted-legacy-folders',
  'registrar-credentials',
  'registrar-accounts',
  'registrar-proxies',
  'registrars',
  'registrar-domains',
  'registrar-details',
  'registrar-last-sync',
  'registrar-tld-rates',
  'renewal-pricing-jobs',
  'imported-domains',
  'manual-domains',
  'domain-events',
  'domain-notes',
  'domain-purchases',
  'domain-prices',
  'domain-list-prices',
  'domain-folders',
  'bulk-jobs',
  'rdap-lookups',
]);
export const unknownMaintenance = (): DomBotMaintenanceState => ({
  version: 1,
  state: 'unknown',
  reason: 'inspection-unavailable',
  revision: null,
});

/** Strict persisted inspection: never use the forgiving UI hydration loader.
 * D1 batch gives the document and SQL presence checks one consistent snapshot.
 * Bounded documents make active, large portfolios cheap to classify. */
export async function readMaintenanceState(
  env: Env,
): Promise<DomBotMaintenanceState> {
  try {
    await flushWrites();
    const tables = (
      await env.DB.prepare(SQLITE_TABLE_NAMES_QUERY).all<{ name: string }>()
    ).results.map((r) => r.name);
    if (
      MAINTENANCE_TABLES.some((name) => !tables.includes(name)) ||
      tables.some(
        (name) =>
          !infrastructure.has(name) &&
          !MAINTENANCE_TABLES.includes(
            name as (typeof MAINTENANCE_TABLES)[number],
          ),
      )
    )
      return unknownMaintenance();
    const result = await env.DB.batch([
      env.DB.prepare(
        `SELECT ns,key,value FROM docs WHERE ns NOT IN (${nonWorkParameters}) ORDER BY ns,key LIMIT 101`,
      ).bind(...noMaintenance),
      env.DB.prepare(
        'SELECT ' +
          MAINTENANCE_TABLES.map(
            (t) => `EXISTS(SELECT 1 FROM ${t} LIMIT 1) AS ${t}`,
          ).join(','),
      ),
    ]);
    const rows = result[0].results as {
      ns: string;
      key: string;
      value: string;
    }[];
    const present = result[1].results[0] as Record<string, number>;
    const state = (reason: string): DomBotMaintenanceState => ({
      version: 1,
      state: 'work',
      reason,
      revision: null,
    });
    if (Object.values(present).some(Boolean))
      return state('publication-or-task');
    if (rows.length > 100) return state('stored-work');
    const cipher = await tenantDataCipher(parseRootSecret(env.DOMBOT_SECRET));
    const digest: unknown[] = [];
    for (const row of rows) {
      let value: unknown = JSON.parse(row.value);
      if (value && typeof value === 'object' && '__sealed' in value) {
        const sealed = value as {
          __sealed: unknown;
          alg: unknown;
          ct: unknown;
        };
        if (
          sealed.__sealed !== 1 ||
          sealed.alg !== 'aes-gcm' ||
          typeof sealed.ct !== 'string'
        )
          return unknownMaintenance();
        value = JSON.parse(await cipher.open(sealed.ct));
      }
      digest.push([row.ns, row.key, value]);
      if (row.ns === 'meta') {
        if (row.key === 'schemaVersion') {
          if (value !== SCHEMA_VERSION) return unknownMaintenance();
        } else if (
          !/^rev:(portfolio|bulk|approvals)$/.test(row.key) ||
          typeof value !== 'number'
        )
          return unknownMaintenance();
      } else if (
        row.ns === 'registrar-credentials' &&
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.keys(value).length === 0
      ) {
        // Removing a connection may retain an empty credential object.
      } else if (
        row.ns === 'registrars' &&
        row.key === 'disabled' &&
        Array.isArray(value) &&
        value.length === 0
      ) {
        // Merely toggling an unconfigured registrar does not create work.
      } else if (workNamespaces.has(row.ns)) return state('stored-work');
      else if (!noMaintenance.includes(row.ns)) return unknownMaintenance();
    }
    const bytes = await sha256(JSON.stringify(digest));
    return {
      version: 1,
      state: 'empty',
      reason: 'no-maintenance-work',
      revision: encodeHex(bytes),
    };
  } catch {
    return unknownMaintenance();
  }
}

export async function maintenanceState(
  env: Env,
): Promise<DomBotMaintenanceState> {
  const response = await withRootLease(env, async () =>
    Response.json(await withRequestLock(() => readMaintenanceState(env))),
  );
  return response.ok ? response.json() : unknownMaintenance();
}
