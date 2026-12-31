import { z } from 'zod';

const count = z.number().int().nonnegative().safe();
export const inventoryHealth = z.object({
  paused: count.optional(),
  // Random episode IDs only. No domains, labels or provider response text.
  reconnect: z.array(z.string().uuid()).max(1000).optional(),
  enabled: count,
  overdue: count,
  warning: count,
  critical: count,
  expiring: count,
  failing: count,
  oldest: count.nullable(),
});
export type InventoryHealth = z.infer<typeof inventoryHealth>;

export function summarizeInventory(
  accounts: {
    lastSyncedAt: number | null;
    failures: number;
    expiry: number | null;
  }[],
  interval: number,
  now: number,
): InventoryHealth {
  const result: InventoryHealth = {
    enabled: 0,
    overdue: 0,
    warning: 0,
    critical: 0,
    expiring: 0,
    failing: 0,
    oldest: null,
  };
  if (!interval) return result;
  const hour = 3600000;
  for (const { lastSyncedAt: at, failures, expiry } of accounts) {
    result.enabled++;
    if (at !== null) result.oldest = Math.min(result.oldest ?? at, at);
    if (failures >= 2) result.failing++;
    const age = at === null || at > now + 60000 ? Infinity : now - at;
    if (age < interval) continue;
    result.overdue++;
    if (expiry !== null && expiry <= now + 7 * 24 * hour) result.expiring++;
    if (age >= interval + 12 * hour) result.critical++;
    else if (age >= interval + 2 * hour) result.warning++;
  }
  return result;
}

export function inventoryIncident(health: InventoryHealth) {
  const { warning, critical, expiring, failing } = health;
  return warning || critical || expiring || failing
    ? 'Warning ' +
        warning +
        ', critical ' +
        critical +
        ', expiring within 7 days or past due ' +
        expiring +
        ', repeated failures ' +
        failing
    : null;
}
