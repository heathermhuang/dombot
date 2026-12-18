import { z } from 'zod';
import { sealPlatformKey, openPlatformKey } from './platform-keys';
import { sha256Hex } from '../shared/sha256';

import { watchSchema } from './quote-contract';
type Summary = z.infer<typeof watchSchema>;
const hour = 3600000;
export function watchDeadline(w: Summary, now: number) {
  const dates = [w.next, w.oldest + 24 * hour, w.oldest + 48 * hour].filter(
    (t) => t > now,
  );
  return Math.min(...dates, now + hour);
}

export async function recordQuoteAlerts(
  env: HostedEnv,
  workspace: string,
  w: Summary,
  now: number,
) {
  if (!env.OPS_TELEGRAM_QUEUE) return;
  const db = env.CONTROL_DB;
  const prefix = 'quote-health:' + (await sha256Hex(workspace)) + ':';
  const previous = await db
    .prepare(
      "SELECT detail FROM ops_telegram_events WHERE id GLOB ? AND kind='quote-health' ORDER BY at DESC LIMIT 1",
    )
    .bind(prefix + '*')
    .first<string>('detail');
  const age = now - w.oldest;
  const detail = !w.oldest
    ? 'Enrollment or inventory unavailable'
    : age >= 48 * hour
      ? 'Critical — saved renewal prices are at least 48 hours old'
      : age >= 24 * hour
        ? 'Warning — saved renewal prices are at least 24 hours old'
        : w.errors
          ? 'Automatic quote check failed'
          : w.unsupported
            ? 'The API does not support all enrolled extensions. Saved prices retained.'
            : w.checked === 7 && !w.due
              ? 'All seven API quotes current'
              : null;
  const add = (id: string, kind: string, value: string) =>
    db
      .prepare(
        'INSERT OR IGNORE INTO ops_telegram_events(id,kind,detail,at) VALUES(?,?,?,?)',
      )
      .bind(id, kind, value, now);
  const writes = [];
  if (
    detail &&
    detail !== previous &&
    (previous || detail !== 'All seven API quotes current')
  ) {
    writes.push(add(prefix + now, 'quote-health', detail));
  }
  for (const c of w.changes) {
    const id =
      'quote-change:' +
      (await sha256Hex(JSON.stringify([workspace, c.domain, c.at])));
    if (
      await db
        .prepare('SELECT 1 FROM ops_telegram_events WHERE id=?')
        .bind(id)
        .first()
    )
      continue;
    // Keep the name and the individual prices out of plaintext control records.
    const message =
      'Dynadot annual renewal ' +
      c.domain +
      ' · USD ' +
      (c.before / 100).toFixed(2) +
      ' → ' +
      (c.after / 100).toFixed(2);
    writes.push(
      add(
        id,
        'quote-change',
        await sealPlatformKey(env.AUTH_PEPPER, id, message),
      ),
    );
  }
  if (writes.length) await db.batch(writes);
}
export async function quoteMessage(
  env: HostedEnv,
  event: { id: string; kind: string; detail: string | null },
) {
  if (!event.detail) throw Error('Missing pricing alert');
  if (event.kind === 'quote-change')
    return openPlatformKey(env.AUTH_PEPPER, event.id, event.detail);
  return 'Dynadot renewal checks\n' + event.detail;
}
