import { z } from 'zod';
import { timingSafeEqualStrings } from '../shared/sha256';

const day = 86_400_000;
const eventPrefix = 'proxy-expiry:managed-relay:';
const tokenFormat = /^[a-f0-9]{64}$/;
const report = z
  .object({ expiresAt: z.number().int().nonnegative().safe() })
  .strict();
const time = new Intl.DateTimeFormat('en-SG', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Singapore',
});

export async function receiveRelayCertificate(
  request: Request,
  env: HostedEnv,
): Promise<Response> {
  const respond = (value: object, status = 200) =>
    Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
  const expected = env.OPS_RELAY_CERTIFICATE_REPORT_TOKEN;
  const supplied = request.headers
    .get('Authorization')
    ?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (
    request.method !== 'POST' ||
    !env.OPS_TELEGRAM_QUEUE ||
    !expected ||
    !tokenFormat.test(expected) ||
    !supplied ||
    !(await timingSafeEqualStrings(supplied, expected))
  )
    return respond({ ok: false }, 404);

  const parsed = report.safeParse(await request.json().catch(() => null));
  const now = Date.now();
  const expiresAt = parsed.data?.expiresAt;
  if (!expiresAt || expiresAt <= now || expiresAt > now + 120 * day)
    return respond({ ok: false }, 400);

  const ids = [7, 1].map((lead) => `${eventPrefix}${expiresAt}:${lead}d`);
  const detail = `The managed registrar relay was verified with a TLS certificate expiring ${time.format(expiresAt)} SGT. Confirm the relay has renewed its certificate ahead of that deadline.`;
  const reminders = [7, 1].flatMap((lead, index) => {
    if (lead === 7 && expiresAt - now <= day) return [];
    const due = Math.max(now, expiresAt - lead * day);
    return [
      env.CONTROL_DB.prepare(
        "INSERT OR IGNORE INTO ops_telegram_events(id,kind,detail,at,due) VALUES(?,'ops',?,?,?)",
      ).bind(ids[index], detail, due, due),
    ];
  });
  // Keep prior delivery evidence and never discard a message the queue has leased.
  await env.CONTROL_DB.batch([
    env.CONTROL_DB.prepare(
      "DELETE FROM ops_telegram_events WHERE (id LIKE ? OR id GLOB 'proxy-expiry:????????:managed-relay:*') AND kind='ops' AND delivered IS NULL AND lease IS NULL AND id NOT IN (?,?)",
    ).bind(`${eventPrefix}%`, ...ids),
    ...reminders,
  ]);
  return respond({ ok: true, expiresAt });
}
