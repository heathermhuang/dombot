import {
  REGISTRAR_DETAIL_NAMESPACE,
  REGISTRAR_PORTFOLIO_NAMESPACE,
  RENEWAL_PRICING_JOBS_NAMESPACE,
  registrarDetailAccountId,
} from '../core/storage/names';
import type { D1DocumentKey, D1DocumentVersion } from './storage/d1-doc-store';

// A step may perform a classic quote and one REST fallback.
const LEASE_MS = 5 * 60_000;
const now = "CAST(unixepoch('now') * 1000 AS INTEGER)";

export async function acquireRenewalPricingLease(db: D1Database) {
  const token = crypto.randomUUID();
  const acquired = await db
    .prepare(
      `INSERT INTO renewal_pricing_lease(slot, token, expires_at)
      VALUES (1, ?1, ${now} + ?2)
      ON CONFLICT(slot) DO UPDATE SET
        token = excluded.token, expires_at = excluded.expires_at
      WHERE renewal_pricing_lease.expires_at <= ${now}
      RETURNING token`,
    )
    .bind(token, LEASE_MS)
    .first();
  if (!acquired) return null;

  return {
    guard: {
      dependencies: ({ ns, key }: D1DocumentKey): readonly D1DocumentKey[] => {
        const accountId =
          ns === RENEWAL_PRICING_JOBS_NAMESPACE
            ? key
            : ns === REGISTRAR_DETAIL_NAMESPACE
              ? registrarDetailAccountId(key)
              : undefined;
        return accountId
          ? [{ ns: REGISTRAR_PORTFOLIO_NAMESPACE, key: accountId }]
          : [];
      },
      check: (versions: readonly D1DocumentVersion[]) => {
        const predicates = versions
          .map(
            () => 'AND (SELECT value FROM docs WHERE ns = ? AND key = ?) IS ?',
          )
          .join(' ');
        // SQLite rolls the whole write batch back if the lease or a loaded
        // document changed. IS also compares correctly when a row is absent.
        return db
          .prepare(
            `INSERT INTO renewal_pricing_lease(slot, token, expires_at)
          VALUES (1, (SELECT token FROM renewal_pricing_lease
            WHERE slot = 1 AND token = ? AND expires_at > ${now} ${predicates}), 0)
          ON CONFLICT(slot) DO UPDATE SET token = excluded.token`,
          )
          .bind(
            token,
            ...versions.flatMap(({ ns, key, value }) => [ns, key, value]),
          );
      },
    },
    release: async () => {
      await db
        .prepare(
          'DELETE FROM renewal_pricing_lease WHERE slot = 1 AND token = ?1',
        )
        .bind(token)
        .run();
    },
  };
}
