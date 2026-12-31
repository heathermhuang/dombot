import { quoteMessage } from './quote-alerts';
import { readWorkspace } from './workspace-observation';
import { adminSnapshotSchema } from './admin-metrics';

type EventRow = {
  id: string;
  kind: string;
  detail: string | null;
  user_id: string | null;
  at: number;
  attempts: number;
};
type Notice = { id: string };

export async function dispatchOps(env: HostedEnv) {
  if (!env.OPS_TELEGRAM_QUEUE) return;
  const { results } = await env.CONTROL_DB.prepare(
    "SELECT e.id FROM ops_telegram_events e WHERE e.delivered IS NULL AND e.due<=? AND (e.kind NOT IN ('claim','domains') OR NOT EXISTS(SELECT 1 FROM ops_telegram_events signup WHERE signup.id='signup:'||e.user_id AND signup.delivered IS NULL)) ORDER BY e.at,e.id LIMIT 20",
  )
    .bind(Date.now())
    .all<Notice>();
  if (results.length)
    await env.OPS_TELEGRAM_QUEUE.sendBatch(results.map((body) => ({ body })));
}

// A failed queue wake must not be counted as a registrar outage. The durable
// event remains pending for the gateway's existing two-minute repair schedule.
export async function dispatchOpsSafely(env: HostedEnv) {
  try {
    await dispatchOps(env);
  } catch {
    console.warn('Telegram incident wake pending retry');
  }
}

export function wakeOps(
  env: HostedEnv,
  ctx: Pick<ExecutionContext, 'waitUntil'>,
  workspace?: string,
) {
  if (!env.OPS_TELEGRAM_QUEUE) return;
  ctx.waitUntil(
    (async () => {
      if (workspace) await observeFirstDomain(env, workspace);
      await dispatchOps(env);
    })().catch(() => console.warn('Telegram alert wake pending retry')),
  );
}

async function observeFirstDomain(env: HostedEnv, workspace: string) {
  const db = env.CONTROL_DB;
  const user = await db
    .prepare(
      'SELECT u.id FROM users u JOIN ops_telegram_domain_watch w ON w.user_id=u.id WHERE u.workspace_id=? AND NOT EXISTS (SELECT 1 FROM pending_workspaces p WHERE p.workspace_id=u.workspace_id AND p.activated_at IS NULL)',
    )
    .bind(workspace)
    .first<{ id: string }>();
  if (!user) return;
  // A failed observation remains eligible for scheduled repair. No provider API is called.
  await db
    .prepare(
      'UPDATE ops_telegram_domain_watch SET next_check=? WHERE user_id=?',
    )
    .bind(Date.now() + 300000, user.id)
    .run();
  const { value } = await readWorkspace(
    env,
    workspace,
    'admin-snapshot',
    (raw) => adminSnapshotSchema.parse(raw),
    { attempts: 1, timeoutMs: 6000 },
  );
  if (!value.owned && !value.archived) return;
  await db.batch([
    db
      .prepare(
        "INSERT OR IGNORE INTO ops_telegram_events(id,kind,user_id,detail,at) SELECT 'domains:'||id,'domains',id,?,? FROM users WHERE id=?",
      )
      .bind(String(value.owned), Date.now(), user.id),
    db
      .prepare('DELETE FROM ops_telegram_domain_watch WHERE user_id=?')
      .bind(user.id),
  ]);
}

export async function repairOps(env: HostedEnv, maintenanceFailed: boolean) {
  if (!env.OPS_TELEGRAM_QUEUE) return;
  await env.CONTROL_DB.prepare(
    'UPDATE ops_telegram_settings SET unhealthy=? WHERE id=1 AND unhealthy<>?',
  )
    .bind(Number(maintenanceFailed), Number(maintenanceFailed))
    .run();
  await dispatchOps(env);
  const { results } = await env.CONTROL_DB.prepare(
    'SELECT u.workspace_id FROM ops_telegram_domain_watch w JOIN users u ON u.id=w.user_id WHERE w.next_check<=? AND NOT EXISTS(SELECT 1 FROM pending_workspaces p WHERE p.workspace_id=u.workspace_id AND p.activated_at IS NULL) ORDER BY w.next_check LIMIT 4',
  )
    .bind(Date.now())
    .all<{ workspace_id: string }>();
  for (const row of results) {
    try {
      await observeFirstDomain(env, row.workspace_id);
    } catch {
      console.warn('Telegram domain observation deferred');
    }
  }
  if (results.length) await dispatchOps(env);
}

async function render(env: HostedEnv, event: EventRow) {
  const time =
    new Date(event.at + 8 * 3600000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ') + ' SGT';
  if (event.kind === 'quote-health' || event.kind === 'quote-change')
    return (await quoteMessage(env, event)) + '\n' + time;
  if (event.kind === 'evidence-review')
    return 'Domains.Domains renewal evidence\n' + event.detail + '\n' + time;
  if (event.kind === 'adoption')
    return 'Domains.Domains weekly review\n' + event.detail + '\n' + time;
  if (event.kind === 'portfolio')
    return 'Domains.Domains import recovery\n' + event.detail + '\n' + time;
  if (event.kind === 'canary')
    return 'Domains Ops production delivery test\n' + time;
  if (event.kind === 'registrar-schedule')
    return 'Domains.Domains registrar schedule\n' + event.detail + '\n' + time;
  if (event.kind === 'inventory' || event.kind === 'watchdog')
    return 'Domains.Domains inventory\n' + event.detail + '\n' + time;
  if (event.kind === 'ops') {
    if (event.detail === 'unavailable' || event.detail === 'available') {
      const portfolio =
        /^ops:([a-f0-9]{8})-[a-f0-9-]{27}:(?:unavailable|available):\d+$/.exec(
          event.id,
        )?.[1];
      const status =
        event.detail === 'unavailable' ? 'unavailable' : 'restored';
      return [
        `Domains.Domains registrar monitoring ${status}`,
        portfolio ? `Portfolio ${portfolio}` : null,
        time,
      ]
        .filter(Boolean)
        .join('\n');
    }
    return 'Domains.Domains registrar sync: ' + event.detail + '\n' + time;
  }
  if (event.kind === 'health')
    return (
      'Domains.Domains scheduled maintenance: ' + event.detail + '\n' + time
    );
  const user = await env.CONTROL_DB.prepare(
    "SELECT u.email,s.source,EXISTS(SELECT 1 FROM ops_telegram_events d WHERE d.id='domains:'||u.id) has_domains,EXISTS(SELECT 1 FROM pending_workspaces p WHERE p.workspace_id=u.workspace_id AND p.activated_at IS NULL) not_started FROM users u LEFT JOIN summit_lifetime_access s ON s.user_id=u.id WHERE u.id=?",
  )
    .bind(event.user_id)
    .first<{
      email: string;
      source: string | null;
      has_domains: number;
      not_started: number;
    }>();
  if (!user) return null;
  if (event.kind === 'claim')
    return (
      'Domains.Domains Summit offer claimed\n' +
      user.email +
      '\nSource: ' +
      event.detail +
      '\n' +
      time
    );
  if (event.kind === 'domains')
    return (
      'First domains observed on Domains.Domains\n' +
      user.email +
      '\nCurrent owned domains: ' +
      event.detail +
      '\n' +
      time
    );
  if (event.kind !== 'signup') throw Error('Unknown alert kind');
  return [
    'New Domains.Domains signup',
    user.email,
    time,
    'Country: ' + event.detail,
    'Summit offer: ' +
      (user.source ? 'Claimed (' + user.source + ')' : 'Unclaimed'),
    'Domains: ' +
      (user.has_domains
        ? 'Added'
        : user.not_started
          ? 'None yet'
          : 'Not yet confirmed'),
  ].join('\n');
}

export async function consumeOps(batch: MessageBatch<unknown>, env: HostedEnv) {
  if (
    !env.OPS_TELEGRAM_TOKEN ||
    !/^[1-9]\d*$/.test(env.OPS_TELEGRAM_CHAT ?? '')
  )
    throw Error('Private Telegram destination unavailable');
  const db = env.CONTROL_DB;
  for (const msg of batch.messages) {
    const id = (msg.body as Partial<Notice> | null)?.id;
    if (typeof id !== 'string' || !id || id.length > 512) {
      msg.ack();
      continue;
    }
    const lease = crypto.randomUUID(),
      now = Date.now();
    const row = await db
      .prepare(
        'UPDATE ops_telegram_events SET lease=?,due=?,attempts=attempts+1 WHERE id=? AND delivered IS NULL AND due<=? RETURNING id,kind,detail,user_id,at,attempts',
      )
      .bind(lease, now + 60000, id, now)
      .first<EventRow>();
    if (!row) {
      msg.ack();
      continue;
    }
    let delay = Math.min(600, 2 ** Math.min(row.attempts, 9));
    try {
      const message = await render(env, row);
      let receipt: number | null = null;
      if (message) {
        const response = await fetch(
          'https://api.telegram.org/bot' +
            env.OPS_TELEGRAM_TOKEN +
            '/sendMessage',
          {
            method: 'POST',
            redirect: 'manual',
            signal: AbortSignal.timeout(10000),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: env.OPS_TELEGRAM_CHAT,
              text: message,
              protect_content: true,
              link_preview_options: { is_disabled: true },
            }),
          },
        );
        if (response.status >= 300 && response.status < 400)
          throw Error('Telegram redirect rejected');
        const data = (await response.json()) as {
          ok?: boolean;
          result?: {
            message_id?: number;
            chat?: { id?: number; type?: string };
          };
          parameters?: { retry_after?: number };
        };
        if (data.parameters?.retry_after)
          delay = Math.max(delay, Math.min(43200, data.parameters.retry_after));
        if (
          !response.ok ||
          !data.ok ||
          data.result?.chat?.type !== 'private' ||
          String(data.result.chat.id) !== env.OPS_TELEGRAM_CHAT ||
          !data.result.message_id
        )
          throw Error('No private delivery receipt');
        receipt = data.result.message_id;
      }
      await db
        .prepare(
          'UPDATE ops_telegram_events SET delivered=?,receipt=?,lease=NULL WHERE id=? AND lease=?',
        )
        .bind(Date.now(), receipt, id, lease)
        .run();
      msg.ack();
      // Release any follow-up that arrived while signup delivery was pending.
      if (row.kind === 'signup') await dispatchOpsSafely(env);
    } catch {
      await db
        .prepare(
          'UPDATE ops_telegram_events SET due=?,lease=NULL WHERE id=? AND lease=?',
        )
        .bind(Date.now() + delay * 1000, id, lease)
        .run();
      msg.retry({ delaySeconds: delay + 1 });
    }
  }
}
