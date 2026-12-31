import type { Domain, RenewalPricing } from '../shared/ipc';
import { domainKey } from '../shared/account-key';
import { quoteReview } from '../shared/renewal-price-age';
import { z } from 'zod';
const count = z.number().int().nonnegative().safe();
export const summarySchema = z
  .object({ conflicts: count, older: count, expired: count, near: count })
  .strict();

// Only aggregate flags may cross the coordinator boundary.
export function summarizeRenewals(
  rows: Domain[],
  pricing: Record<string, RenewalPricing>,
  now = Date.now(),
) {
  const totals = { conflicts: 0, older: 0, expired: 0, near: 0 };
  for (const row of rows) {
    if (row.deleted || row.departed) continue;
    const p = pricing[domainKey(row)];
    if (!p) continue;
    if (p.conflict) totals.conflicts++;
    if (p.source !== 'portal' && p.source !== 'snapshot') continue;
    const age = now - (p.observedAt ?? 0);
    if (age >= 90 * 86400000) totals.expired++;
    else if (age >= 30 * 86400000) totals.older++;
    if (
      quoteReview({ ...p, conflict: false }, row.expirationDate, now) ===
      'Verify before renewal'
    )
      totals.near++;
  }
  return totals;
}
