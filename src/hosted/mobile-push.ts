import {
  available,
  appleToken,
  googleToken,
  directDelivery,
  textFor,
} from './mobile-delivery';
import { z } from 'zod';
import {
  localDay,
  localParts,
  notificationPreferencesSchema,
} from '../shared/notification-policy';
import { tokenHash } from './crypto';
import { portfolioReader, type Owner } from './mobile-portfolio';

const choices = z
  .object({
    renewals: z.boolean(),
    buyers: z.boolean(),
    quiet: z.boolean(),
    zone: notificationPreferencesSchema.shape.timeZone,
  })
  .strict();
export const pushSchema = z
  .object({
    action: z.literal('push'),
    localOnly: z.literal(true).optional(),
    token: z
      .union([
        z.string().regex(/^(Expo|Exponent)PushToken\[[a-zA-Z0-9_-]{10,200}\]$/),
        z.string().regex(appleToken),
        z.string().regex(googleToken),
      ])
      .nullable(),
    preferences: choices,
  })
  .strict();
type Settings = z.infer<typeof choices>;
type Device = Owner & {
  device: string;
  push_token: string;
  preferences: string;
  enrolled: number;
};
type Reader = NonNullable<Awaited<ReturnType<typeof portfolioReader>>>;
type Reminder = Awaited<ReturnType<Reader['reminders']>>['items'][number];

export async function savePush(
  env: HostedEnv,
  device: string,
  input: z.infer<typeof pushSchema>,
) {
  if (input.localOnly && (input.token || input.preferences.buyers))
    return Response.json(
      { error: 'Buyer activity needs remote push.' },
      { status: 400 },
    );
  const enabled =
    !input.localOnly &&
    (input.preferences.buyers || input.preferences.renewals);
  if (enabled && !available(env, input.token))
    return Response.json(
      {
        error:
          'Remote push is not configured. Update Domains for on-device renewal reminders.',
      },
      { status: 503 },
    );
  const db = env.CONTROL_DB;
  const token = enabled ? input.token : null;
  const prefs = JSON.stringify(input.preferences);
  await db.batch([
    db
      .prepare(
        'UPDATE mobile_devices SET push_token=NULL,preferences=NULL WHERE push_token=? AND id<>?',
      )
      .bind(token, device),
    db
      .prepare(
        'UPDATE mobile_devices SET push_token=?,preferences=?,enrolled=CASE WHEN push_token IS NULL THEN ? ELSE enrolled END,next_check=0 WHERE id=?',
      )
      .bind(token, prefs, Date.now(), device),
  ]);
  return Response.json({ ok: true });
}

export function renewalStage(item: Reminder, now: number, zone: string) {
  if (item.decision || item.stale) return null;
  if (item.stage === 'failure' || item.stage === 'past-expiry') return item.key;
  if (item.autoRenew === true) return null;
  const remaining =
    (Date.parse(item.date) - Date.parse(localDay(now, zone))) / 86400000;
  if (remaining < 0 || remaining > 30) return null;
  return item.cycle + '|' + (remaining <= 2 ? 'final' : item.stage);
}
class PushLimited extends Error {}
async function expo(
  env: HostedEnv,
  path: 'send' | 'getReceipts',
  body: unknown,
) {
  const response = await fetch('https://exp.host/--/api/v2/push/' + path, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: 'Bearer ' + env.MOBILE_EXPO_ACCESS_TOKEN,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 429) throw new PushLimited();
    throw Error('Push service unavailable');
  }
  return (await response.json<{ data: unknown }>()).data;
}
const receipt = z.object({
  status: z.enum(['ok', 'error']),
  id: z.string().optional(),
  details: z.object({ error: z.string().optional() }).optional(),
});
async function finish(
  env: HostedEnv,
  id: string,
  event: string,
  token: string,
  result: z.infer<typeof receipt>,
  sent: boolean,
) {
  const state =
    result.status === 'error' ? 'failed' : sent ? 'ticket' : 'accepted';
  await env.CONTROL_DB.prepare(
    'UPDATE mobile_deliveries SET state=?,ticket=?,updated=? WHERE device=? AND event=?',
  )
    .bind(state, result.id ?? null, Date.now(), id, event)
    .run();
  if (result.details?.error === 'DeviceNotRegistered')
    await env.CONTROL_DB.prepare(
      'UPDATE mobile_devices SET push_token=NULL,preferences=NULL WHERE id=? AND push_token=?',
    )
      .bind(id, token)
      .run();
}
// A manual delivery test can target only the requesting phone's saved registration.
export async function testPush(env: HostedEnv, device: string) {
  const row = await env.CONTROL_DB.prepare(
    `SELECT d.push_token FROM mobile_devices d JOIN sessions s ON s.token_hash=d.session_hash
 JOIN users u ON u.id=s.user_id JOIN workspaces w ON w.id=u.workspace_id
 WHERE d.id=? AND d.expires>? AND s.expires_at>? AND w.enabled=1 AND d.push_token IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM closure_requests WHERE workspace_id=w.id)`,
  )
    .bind(device, Date.now(), Date.now())
    .first<{ push_token: string }>();
  const token = row?.push_token;
  if (!token || !available(env, token) || !isNative(token))
    return Response.json(
      { error: 'Save alerts on this phone first.' },
      { status: 409 },
    );
  const outcome = await directDelivery(env, token, 'test').catch(
    () => 'unknown',
  );
  if (outcome === 'accepted') return Response.json({ accepted: true });
  if (outcome === 'invalid') {
    await env.CONTROL_DB.prepare(
      'UPDATE mobile_devices SET push_token=NULL WHERE id=? AND push_token=?',
    )
      .bind(device, token)
      .run();
    return Response.json(
      { error: 'Registration expired. Save alerts again.' },
      { status: 409 },
    );
  }
  return Response.json(
    {
      error: 'The notification service could not confirm the test. Try later.',
    },
    { status: 503 },
  );
}
const isNative = (token: string) =>
  appleToken.test(token) || googleToken.test(token);
async function notify(
  env: HostedEnv,
  device: Device,
  category: 'renewals' | 'buyers',
  keys: string[],
) {
  if (!keys.length || !available(env, device.push_token)) return;
  const db = env.CONTROL_DB;
  const events = await Promise.all(
    keys.map((key) => tokenHash(category + ':' + key)),
  );
  // Reserve each stage once, including across overlapping wake and cron runs.
  const claimed = await db
    .prepare(
      `INSERT OR IGNORE INTO mobile_deliveries(device,event,category,state,updated)
    SELECT d.id,j.value,?,'sending',? FROM mobile_devices d JOIN sessions s ON s.token_hash=d.session_hash
    JOIN users u ON u.id=s.user_id JOIN workspaces w ON w.id=u.workspace_id, json_each(?) j
    WHERE d.id=? AND d.push_token=? AND d.preferences=? AND d.expires>? AND w.enabled=1
    AND NOT EXISTS(SELECT 1 FROM closure_requests WHERE workspace_id=w.id) RETURNING event`,
    )
    .bind(
      category,
      Date.now(),
      JSON.stringify(events),
      device.device,
      device.push_token,
      device.preferences,
      Date.now(),
    )
    .all<{ event: string }>();
  if (!claimed.results.length) return;
  const message = textFor(category);
  const native = isNative(device.push_token);
  let data: unknown;
  try {
    if (native) {
      const outcome = await directDelivery(env, device.push_token, category);
      if (outcome === 'limited' || outcome === 'failed')
        throw new PushLimited();
      data =
        outcome === 'accepted'
          ? { status: 'ok' }
          : { status: 'error', details: { error: 'DeviceNotRegistered' } };
    } else
      data = await expo(env, 'send', {
        to: device.push_token,
        title: 'Domains',
        body: message,
        data: { category },
        ttl: 3600,
        channelId: 'domains',
        sound: 'default',
      });
  } catch (error) {
    // Only a definitive refusal can safely release claims for the next check.
    const ids = JSON.stringify(claimed.results.map((row) => row.event));
    const sql =
      error instanceof PushLimited
        ? 'DELETE FROM mobile_deliveries'
        : "UPDATE mobile_deliveries SET state='unknown'";
    await db
      .prepare(
        sql +
          " WHERE device=? AND event IN (SELECT value FROM json_each(?)) AND state='sending'",
      )
      .bind(device.device, ids)
      .run();
    throw error;
  }
  const result = receipt.parse(Array.isArray(data) ? data[0] : data);
  // A single grouped request has one receipt for all of its events.
  const first = claimed.results[0];
  await finish(
    env,
    device.device,
    first.event,
    device.push_token,
    result,
    !native,
  );
  if (claimed.results.length > 1)
    await db
      .prepare(
        "UPDATE mobile_deliveries SET state='grouped' WHERE device=? AND event IN (SELECT value FROM json_each(?)) AND state='sending'",
      )
      .bind(
        device.device,
        JSON.stringify(claimed.results.slice(1).map((row) => row.event)),
      )
      .run();
}
async function checkDevice(
  env: HostedEnv,
  device: Device,
  now: number,
  buyersOnly = false,
) {
  const prefs: Settings = choices.parse(JSON.parse(device.preferences));
  const { hour } = localParts(now, prefs.zone);
  if (prefs.quiet && (hour >= 22 || hour < 8)) return;
  const reader = await portfolioReader(env, device);
  if (!reader) return;
  if (prefs.renewals && !buyersOnly) {
    const review = await reader.reminders(prefs.zone);
    const stages = review.items
      .map((i) => renewalStage(i, now, prefs.zone))
      .filter((key): key is string => !!key);
    await notify(env, device, 'renewals', stages);
  }
  if (prefs.buyers) {
    const inbox = await reader.inquiries();
    const keys: string[] = [];
    for (const lead of inbox.items
      .filter(
        (i) => i.updatedAt >= device.enrolled && i.updatedAt > now - 86400000,
      )
      .slice(0, 10)) {
      const thread = await reader.thread(lead.id);
      if (thread.verification !== 'verified' || thread.status === 'spam')
        continue;
      if ((thread.receivedAt ?? 0) >= device.enrolled) keys.push(lead.id);
      for (const message of thread.messages)
        if (
          message.direction === 'buyer' &&
          message.createdAt >= device.enrolled
        )
          keys.push(message.id);
    }
    await notify(env, device, 'buyers', keys);
  }
}
export async function wakeMobileBuyers(env: HostedEnv, workspace: string) {
  if (env.MOBILE_ENABLED !== 'true' || !hasSender(env)) return;
  const now = Date.now();
  const targets = await env.CONTROL_DB.prepare(
    `SELECT u.id,u.workspace_id,d.id device,d.push_token,d.preferences,d.enrolled FROM mobile_devices d JOIN sessions s ON s.token_hash=d.session_hash JOIN users u ON u.id=s.user_id JOIN workspaces w ON w.id=u.workspace_id
    WHERE w.id=? AND w.enabled=1 AND d.expires>? AND s.expires_at>? AND d.push_token IS NOT NULL AND json_extract(d.preferences,'$.buyers')=1 LIMIT 10`,
  )
    .bind(workspace, now, now)
    .all<Device>();
  await Promise.all(
    targets.results.map((device) => checkDevice(env, device, now, true)),
  );
}
const hasSender = (env: HostedEnv) =>
  !!(env.MOBILE_EXPO_ACCESS_TOKEN || env.MOBILE_APNS || env.MOBILE_FCM);
export async function drainMobilePush(env: HostedEnv) {
  if (env.MOBILE_ENABLED !== 'true') return;
  const db = env.CONTROL_DB,
    now = Date.now();
  await db
    .prepare('DELETE FROM mobile_devices WHERE expires<=?')
    .bind(now)
    .run();
  if (!hasSender(env)) return;
  await db
    .prepare(
      "UPDATE mobile_deliveries SET state='unknown' WHERE (state='ticket' AND updated<?) OR (state='sending' AND updated<?)",
    )
    .bind(now - 86400000, now - 300000)
    .run();
  const due = await db
    .prepare(
      `SELECT u.id,u.workspace_id,d.id device,d.push_token,d.preferences,d.enrolled FROM mobile_devices d
    JOIN sessions s ON s.token_hash=d.session_hash JOIN users u ON u.id=s.user_id JOIN workspaces w ON w.id=u.workspace_id
    WHERE d.push_token IS NOT NULL AND w.enabled=1 AND d.next_check<=? AND s.expires_at>? ORDER BY d.next_check LIMIT 10`,
    )
    .bind(now, now)
    .all<Device>();
  for (const device of due.results) {
    const claim = await db
      .prepare(
        'UPDATE mobile_devices SET next_check=? WHERE id=? AND next_check<=? RETURNING id',
      )
      .bind(now + 120000, device.device, now)
      .first();
    if (claim)
      await checkDevice(env, device, now).catch(() =>
        console.warn('Mobile delivery needs review'),
      );
  }
  if (!env.MOBILE_EXPO_ACCESS_TOKEN) return;
  const tickets = await db
    .prepare(
      "SELECT m.device,m.event,m.ticket,d.push_token FROM mobile_deliveries m JOIN mobile_devices d ON d.id=m.device WHERE m.state='ticket' AND m.updated<? AND d.push_token IS NOT NULL ORDER BY m.updated LIMIT 100",
    )
    .bind(now - 900000)
    .all<{
      device: string;
      event: string;
      ticket: string;
      push_token: string;
    }>();
  if (!tickets.results.length) return;
  const receipts = z.record(z.string(), receipt).parse(
    await expo(env, 'getReceipts', {
      ids: tickets.results.map((t) => t.ticket),
    }),
  );
  for (const row of tickets.results) {
    if (receipts[row.ticket])
      await finish(
        env,
        row.device,
        row.event,
        row.push_token,
        receipts[row.ticket],
        false,
      );
  }
}
