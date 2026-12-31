import type { Reminder } from './portfolio';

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
