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
    guard: () =>
      // A stale or absent owner produces NULL and fails the batch's first
      // statement. In the live-owner case the update keeps its deadline.
      db
        .prepare(
          `INSERT INTO renewal_pricing_lease(slot, token, expires_at)
        VALUES (1, (SELECT token FROM renewal_pricing_lease
          WHERE slot = 1 AND token = ?1 AND expires_at > ${now}), 0)
        ON CONFLICT(slot) DO UPDATE SET token = excluded.token`,
        )
        .bind(token),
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
