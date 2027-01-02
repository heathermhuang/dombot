import type { Reminder, homeCounts } from './portfolio';

// One private summary per local day. Never plan past the device session.
export function localDates(
  reminders: Reminder[],
  expires: number,
  now = Date.now(),
) {
  const days = new Set<number>();
  for (const item of reminders) {
    if (
      item.decision ||
      item.stale ||
      item.autoRenew === true ||
      !/^\d{4}-\d{2}-\d{2}$/.test(item.date)
    )
      continue;
    const [year, month, day] = item.date.split('-').map(Number);
    const due = new Date(year, month - 1, day, 9).getTime();
    for (const offset of [30, 14, 7, 2, 1, 0]) {
      const at = new Date(year, month - 1, day - offset, 9).getTime();
      if (at > now && at < expires && at <= due) days.add(at);
    }
  }
  return Array.from(days)
    .sort((a, b) => a - b)
    .slice(0, 32);
}

// One generic warning, at 9am local time on the calendar day before expiry.
export function warningTime(expires: number | undefined, now = Date.now()) {
  if (!expires || !Number.isFinite(expires)) return null;
  const t = new Date(expires);
  t.setDate(t.getDate() - 1);
  t.setHours(9, 0, 0, 0);
  return +t > now && +t < expires ? +t : null;
}

export function savedSummary(
  raw: string | null,
  now = Date.now(),
): {
  at: number;
  expires: number;
  total: number;
  counts?: ReturnType<typeof homeCounts>;
} | null {
  try {
    const v = JSON.parse(raw ?? 'null');
    if (
      v &&
      Number.isSafeInteger(v.total) &&
      v.total >= 0 &&
      Number.isSafeInteger(v.at) &&
      v.at <= now &&
      now - v.at < 86400000 &&
      Number.isSafeInteger(v.expires) &&
      v.expires > now
    ) {
      const summary = { total: v.total, at: v.at, expires: v.expires };
      const { due, undated, listed } = v.counts ?? {};
      const valid = (n: number) =>
        Number.isSafeInteger(n) && n >= 0 && n <= v.total;
      return valid(due) &&
        valid(undated) &&
        due + undated <= v.total &&
        (listed === undefined || valid(listed))
        ? {
            ...summary,
            counts: { due, undated, ...(listed !== undefined && { listed }) },
          }
        : summary;
    }
  } catch {
    /* Invalid summaries never block a fresh read. */
  }
  return null;
}
