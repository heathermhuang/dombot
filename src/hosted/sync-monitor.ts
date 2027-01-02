import { dispatchOpsSafely } from './ops-telegram';
import { renderEmail } from '../shared/email-layout';
import {
  observeRegistrarSchedule,
  registrarScheduleScope,
} from './registrar-schedule-watch';
import { onDemandSchemaReady } from './on-demand';
import {
  readWorkspace,
  ObservationFailure,
  type ProbeReport,
} from './workspace-observation';
import {
  inventoryHealth,
  type InventoryHealth,
} from '../shared/inventory-health';
import { z } from 'zod';
import {
  syncDiagnosticsSchema,
  syncEventSchema,
  SYNC_RETENTION_MS,
  type SyncEvent,
} from '../shared/sync-monitor';

const MAX_USERS = 25;
const responseSchema = z.union([
  z.object({
    unchanged: z.literal(true),
    inventory: inventoryHealth.optional(),
  }),
  z.object({
    diagnostics: syncDiagnosticsSchema.nullable(),
    inventory: inventoryHealth.optional(),
  }),
]);
type Check = {
  probe_json: string | null;
  workspace_id: string;
  revision: string | null;
  seq: number;
  errors: number;
  error_since: number | null;
  error_alerted: number;
};
type Account = {
  seq: number;
  fingerprint: string | null;
  incident_id: string | null;
  failures: number;
};
export type SyncAlert = {
  id: string;
  workspace_id: string | null;
  at: number;
  kind: string;
  diagnostic: string;
  status: string;
  message_id: string | null;
  sent_at: number | null;
};
const diagnostic = (event: SyncEvent) => JSON.stringify(event);
const insertAlert = (
  env: HostedEnv,
  id: string,
  workspace: string,
  kind: string,
  value: unknown,
  at: number,
) =>
  env.CONTROL_DB.prepare(
    'INSERT OR IGNORE INTO sync_monitor_alerts(id,workspace_id,at,kind,diagnostic) VALUES(?,?,?,?,?)',
  ).bind(id, workspace, at, kind, JSON.stringify(value));

export async function ingestSyncEvent(
  env: HostedEnv,
  workspace: string,
  event: SyncEvent,
): Promise<void> {
  const current = await env.CONTROL_DB.prepare(
    'SELECT seq,fingerprint,incident_id,failures FROM sync_monitor_accounts WHERE workspace_id=? AND account_id=?',
  )
    .bind(workspace, event.accountId)
    .first<Account>();
  if (current && current.seq >= event.seq) return;
  const fingerprint = event.ok
    ? null
    : [event.code, event.httpStatus, event.route].join(':');
  // Older collectors appended build identity. Keep that evidence on the
  // event, but compare only the failure cause so deployments do not reopen it.
  const previousFingerprint = current?.fingerprint
    ?.split(':')
    .slice(0, 3)
    .join(':');
  const failure =
    !event.ok && (!previousFingerprint || previousFingerprint !== fingerprint);
  const recovery = event.ok && Boolean(current?.fingerprint);
  const statements = [
    env.CONTROL_DB.prepare(
      'INSERT OR IGNORE INTO sync_monitor_events(id,workspace_id,account_id,seq,at,ok,diagnostic) VALUES(?,?,?,?,?,?,?)',
    ).bind(
      event.id,
      workspace,
      event.accountId,
      event.seq,
      event.at,
      event.ok ? 1 : 0,
      diagnostic(event),
    ),
    env.CONTROL_DB.prepare(
      'INSERT INTO sync_monitor_accounts(workspace_id,account_id,seq,fingerprint,incident_id,failures,last_good_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(workspace_id,account_id) DO UPDATE SET seq=excluded.seq,fingerprint=excluded.fingerprint,incident_id=excluded.incident_id,failures=excluded.failures,last_good_at=excluded.last_good_at',
    ).bind(
      workspace,
      event.accountId,
      event.seq,
      fingerprint,
      event.ok ? null : failure ? event.id : (current?.incident_id ?? event.id),
      event.ok ? 0 : (current?.failures ?? 0) + 1,
      event.lastGoodAt,
    ),
  ];
  if (failure || recovery)
    statements.push(
      insertAlert(
        env,
        event.id + (failure ? ':failure' : ':recovery'),
        workspace,
        failure ? 'failure' : 'recovery',
        {
          ...event,
          incidentId: failure ? event.id : current?.incident_id,
          failures: event.ok ? current?.failures : (current?.failures ?? 0) + 1,
        },
        event.at,
      ),
    );
  await env.CONTROL_DB.batch(statements);
  if (failure || recovery) await dispatchOpsSafely(env);
}

function inventoryIncident(health: InventoryHealth) {
  const { warning, critical, expiring, failing } = health;
  const details: string[] = [];
  const accounts = (n: number) => `${n} registrar account${n === 1 ? '' : 's'}`;
  if (health.paused)
    details.push(
      'Reconnect required on ' +
        accounts(health.paused) +
        '. Automatic sync paused',
    );
  if (critical) details.push(`Critical sync delay on ${accounts(critical)}`);
  if (expiring)
    details.push(
      `${accounts(expiring)} overdue for sync with cached domain expiry within 7 days or already past`,
    );
  if (failing) details.push(`Repeated sync failures on ${accounts(failing)}`);
  // Leave ordinary delays in the dashboard while a higher-priority alert is open.
  if (!details.length && warning)
    details.push(`Sync behind schedule on ${accounts(warning)}`);
  return details.length ? details.join('. ') : null;
}

async function observe(
  env: HostedEnv,
  row: Check,
  watchSchedule: boolean,
): Promise<void> {
  const now = Date.now();
  let probe: ProbeReport | undefined;
  const stored = row.probe_json ? JSON.parse(row.probe_json) : null;
  const previous = inventoryHealth.safeParse(stored?.inventory).data;
  try {
    const observed = await readWorkspace(
      env,
      row.workspace_id,
      'sync-monitor',
      (value) => responseSchema.parse(value),
      { revision: row.revision ?? undefined },
    );
    probe = observed.probe;
    const result = observed.value;
    let seq = row.seq,
      revision = row.revision;
    if ('diagnostics' in result && result.diagnostics) {
      const snapshot = result.diagnostics;
      if (snapshot.seq < seq) throw Error('Diagnostic sequence reset');
      if (snapshot.prunedThrough > seq) {
        await insertAlert(
          env,
          `${row.workspace_id}:gap:${snapshot.prunedThrough}`,
          row.workspace_id,
          'gap',
          { from: seq + 1, through: snapshot.prunedThrough },
          now,
        ).run();
        await dispatchOpsSafely(env);
        seq = snapshot.prunedThrough;
      }
      const fresh = snapshot.events.filter((e) => e.seq > seq).slice(0, 50);
      for (const event of fresh) {
        await ingestSyncEvent(env, row.workspace_id, event);
        seq = event.seq;
      }
      revision = seq === snapshot.seq ? snapshot.revision : null;
    } else if ('diagnostics' in result && !result.diagnostics && seq > 0)
      throw Error('Diagnostics missing');
    const inventory = result.inventory ?? previous;
    const schedule =
      watchSchedule && inventory?.enabled
        ? await observeRegistrarSchedule(
            env,
            row.workspace_id,
            stored?.schedule,
            now,
          )
        : undefined;
    const updates = [
      env.CONTROL_DB.prepare(
        'INSERT INTO sync_monitor_checks(workspace_id,revision,seq,checked_at,probe_json,last_failure_json) VALUES(?,?,?,?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET revision=excluded.revision,seq=excluded.seq,checked_at=excluded.checked_at,errors=0,error_since=NULL,error_alerted=0,probe_json=excluded.probe_json,last_failure_json=COALESCE(excluded.last_failure_json,sync_monitor_checks.last_failure_json)',
      ).bind(
        row.workspace_id,
        revision,
        seq,
        Date.now(),
        JSON.stringify({ ...probe, inventory, schedule: schedule?.snapshot }),
        probe.failure ? JSON.stringify(probe.failure) : null,
      ),
    ];
    // Commit the owner notice with the new observation. Coalesce accounts
    // paused on the same scan, and never requeue an unchanged episode.
    const incident = result.inventory?.reconnect?.find(
      (id) => !previous?.reconnect?.includes(id),
    );
    if (incident)
      updates.push(
        env.CONTROL_DB.prepare(
          "INSERT OR IGNORE INTO notification_security_outbox(id,user_id,kind,created_at,due_at) SELECT ?,id,'registrar-paused',?,? FROM users WHERE workspace_id=? AND NOT EXISTS(SELECT 1 FROM production_import_qa_runs WHERE workspace_id=?)",
        ).bind(
          'registrar:' + row.workspace_id + ':' + incident,
          now,
          now,
          row.workspace_id,
          row.workspace_id,
        ),
      );
    const prior = previous ? inventoryIncident(previous) : null;
    const current = result.inventory
      ? inventoryIncident(result.inventory)
      : prior;
    const changed = env.OPS_TELEGRAM_QUEUE && prior !== current;
    if (changed) {
      updates.push(
        env.CONTROL_DB.prepare(
          "INSERT OR IGNORE INTO ops_telegram_events(id,kind,detail,at) VALUES(?,'inventory',?,?)",
        ).bind(
          'inventory:' + row.workspace_id + ':' + now,
          'Portfolio ' +
            row.workspace_id.slice(0, 8) +
            ' · ' +
            (current ?? 'Inventory alert cleared'),
          now,
        ),
      );
    }
    if (schedule?.detail)
      updates.push(
        env.CONTROL_DB.prepare(
          "INSERT OR IGNORE INTO ops_telegram_events(id,kind,detail,at) VALUES(?,'registrar-schedule',?,?)",
        ).bind(
          `registrar-schedule:${row.workspace_id}:${now}`,
          schedule.detail,
          now,
        ),
      );
    if (row.error_alerted)
      updates.push(
        insertAlert(
          env,
          `${row.workspace_id}:available:${row.error_since}`,
          row.workspace_id,
          'available',
          { checkedAt: now },
          now,
        ),
      );
    await env.CONTROL_DB.batch(updates);
    if (row.error_alerted || changed || schedule?.detail)
      await dispatchOpsSafely(env);
  } catch (error) {
    const errors = row.errors + 1,
      since = row.error_since ?? now;
    const failedProbe =
      error instanceof ObservationFailure
        ? error.probe
        : {
            at: now,
            durationMs: Date.now() - now,
            attempts: probe?.attempts ?? 0,
            backend: probe?.backend ?? 'unknown',
            readMs: probe?.readMs ?? null,
            failure: {
              observedAt: now,
              durationMs: Date.now() - now,
              attempt: probe?.attempts ?? 0,
              phase: 'persistence',
              code: 'diagnostic_persistence',
              httpStatus: null,
            },
          };
    const detail = { ...failedProbe.failure, since, probe: failedProbe };
    const updates = [
      env.CONTROL_DB.prepare(
        'INSERT INTO sync_monitor_checks(workspace_id,checked_at,errors,error_since,error_alerted,probe_json,last_failure_json) VALUES(?,?,?,?,?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET checked_at=excluded.checked_at,errors=excluded.errors,error_since=excluded.error_since,error_alerted=excluded.error_alerted,probe_json=excluded.probe_json,last_failure_json=excluded.last_failure_json',
      ).bind(
        row.workspace_id,
        Date.now(),
        errors,
        since,
        errors >= 2 ? 1 : 0,
        JSON.stringify({
          ...failedProbe,
          inventory: previous,
          schedule: stored?.schedule,
        }),
        JSON.stringify(failedProbe.failure),
      ),
    ];
    if (errors >= 2)
      updates.push(
        insertAlert(
          env,
          `${row.workspace_id}:unavailable:${since}`,
          row.workspace_id,
          'unavailable',
          detail,
          now,
        ),
      );
    await env.CONTROL_DB.batch(updates);
    if (errors === 2) await dispatchOpsSafely(env);
    if (errors > 2)
      await env.CONTROL_DB.prepare(
        "UPDATE sync_monitor_alerts SET diagnostic=? WHERE id=? AND kind='unavailable'",
      )
        .bind(
          JSON.stringify(detail),
          `${row.workspace_id}:unavailable:${since}`,
        )
        .run();
  }
}

// Health probes, retention gaps and recovery stay visible in the dashboard.
// Email is reserved for actual Dynadot sync failures and explicit test sends.
export function isEmailAlert(kind: string): boolean {
  return kind === 'failure' || kind === 'test';
}
const EMAIL_COOLDOWN_MS = 30 * 60_000;

const syncEmailFailureSchema = syncEventSchema.pick({ code: true });
function syncAlertFailureLabel(diagnostic: string) {
  try {
    const event = syncEmailFailureSchema.safeParse(JSON.parse(diagnostic));
    if (event.success && event.data.code !== 'none') {
      const label = event.data.code.replaceAll('_', ' ');
      return label[0].toUpperCase() + label.slice(1);
    }
  } catch {
    // Older rows may have missing or malformed diagnostics.
  }
  return 'Unclassified failure';
}

export async function deliverSyncAlerts(env: HostedEnv): Promise<void> {
  const now = Date.now();
  await env.CONTROL_DB.prepare(
    "UPDATE sync_monitor_alerts SET status='uncertain' WHERE kind IN ('failure','test') AND status='sending' AND attempted_at<?",
  )
    .bind(now - EMAIL_COOLDOWN_MS)
    .run();
  const rows = (
    await env.CONTROL_DB.prepare(
      "SELECT * FROM sync_monitor_alerts WHERE kind IN ('failure','test') AND (status='pending' OR (status='uncertain' AND attempts<3 AND attempted_at<?)) ORDER BY at,id LIMIT 50",
    )
      .bind(now - EMAIL_COOLDOWN_MS)
      .all<SyncAlert>()
  ).results;
  if (!rows.length) return;
  if (
    !env.EMAIL ||
    env.EMAIL_DELIVERY_VERIFIED !== 'true' ||
    env.EMAIL_FROM !== 'accounts@mail.domains.domains'
  )
    throw Error('Sync alert email unavailable');
  const admins: unknown = JSON.parse(env.ADMIN_USER_IDS ?? '[]');
  if (
    !Array.isArray(admins) ||
    !admins.length ||
    !admins.every((id) => typeof id === 'string')
  )
    throw Error('Sync administrator unavailable');
  const recipient =
    env.SYNC_ALERT_ADMIN_ID ?? (admins.length === 1 ? admins[0] : undefined);
  if (!recipient || !admins.includes(recipient))
    throw Error('Select an enabled administrator for sync alerts');
  const allowed = await env.CONTROL_DB.prepare(
    'SELECT u.email FROM users u JOIN workspaces w ON w.id=u.workspace_id WHERE u.id=? AND w.enabled=1',
  )
    .bind(recipient)
    .first<{ email: string }>();
  if (!allowed?.email)
    throw Error('Sync alert recipient is not the enabled administrator');

  // One atomic fleet-wide reservation, including concurrent collectors and
  // ambiguous sends. A burst across many portfolios still sends one message.
  const batchId = 'email-batch:' + crypto.randomUUID();
  const slot = await env.CONTROL_DB.prepare(
    "INSERT INTO sync_monitor_deliveries(alert_id,attempt,at) SELECT ?,1,? WHERE NOT EXISTS(SELECT 1 FROM sync_monitor_deliveries WHERE alert_id LIKE 'email-batch:%' AND at>?) RETURNING alert_id",
  )
    .bind(batchId, now, now - EMAIL_COOLDOWN_MS)
    .first();
  if (!slot) return;
  const claimed: SyncAlert[] = [];
  for (const alert of rows) {
    const claim = await env.CONTROL_DB.prepare(
      "UPDATE sync_monitor_alerts SET status='sending',attempted_at=?,attempts=attempts+1 WHERE id=? AND kind IN ('failure','test') AND (status='pending' OR (status='uncertain' AND attempts<3 AND attempted_at<?)) RETURNING attempts",
    )
      .bind(now, alert.id, now - EMAIL_COOLDOWN_MS)
      .first<{ attempts: number }>();
    if (!claim) continue;
    await env.CONTROL_DB.prepare(
      'INSERT INTO sync_monitor_deliveries(alert_id,attempt,at) VALUES(?,?,?)',
    )
      .bind(alert.id, claim.attempts, now)
      .run();
    claimed.push(alert);
  }
  if (!claimed.length) return;
  const failures = claimed.filter((alert) => alert.kind === 'failure');
  const title = failures.length
    ? `Dynadot sync failures (${failures.length})`
    : 'Dynadot monitoring test';
  const counts = new Map<string, number>();
  for (const alert of failures) {
    const label = syncAlertFailureLabel(alert.diagnostic);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const details: [string, string][] = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([label, count]) => [label, String(count)]);
  if (failures.length) {
    const latest = new Date(failures[failures.length - 1].at);
    details.unshift([
      'Latest failure',
      latest.toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
    ]);
  }
  let result: EmailSendResult;
  try {
    result = await env.EMAIL.send({
      from: { email: env.EMAIL_FROM, name: 'domains.domains system alerts' },
      to: allowed.email,
      ...renderEmail({
        subject: '[domains.domains] ' + title,
        preheader: 'Recorded sync incidents need operator review.',
        heading: title,
        intro: failures.length
          ? undefined
          : 'Test of the Dynadot sync alert email.',
        details,
        note: failures.length
          ? 'At most one alert email every 30 minutes.'
          : undefined,
        action: {
          label: 'Review sync incidents',
          url: 'https://domains.domains/admin/sync-monitor',
        },
        reason: 'You receive platform incident alerts.',
      }),
      headers: { 'X-DomBot-Alert-ID': batchId },
    });
  } catch {
    await env.CONTROL_DB.batch(
      claimed.map((alert) =>
        env.CONTROL_DB.prepare(
          "UPDATE sync_monitor_alerts SET status='uncertain' WHERE id=? AND status='sending'",
        ).bind(alert.id),
      ),
    );
    return;
  }
  // Persist the shared provider receipt atomically for the whole digest.
  await env.CONTROL_DB.batch(
    claimed.map((alert) =>
      env.CONTROL_DB.prepare(
        "UPDATE sync_monitor_alerts SET status='sent',sent_at=?,message_id=? WHERE id=? AND status='sending'",
      ).bind(Date.now(), result.messageId, alert.id),
    ),
  );
}

export async function monitorDynadotSync(env: HostedEnv): Promise<void> {
  if (env.SYNC_MONITOR_ENABLED !== 'true') return;
  const now = Date.now(),
    lease = crypto.randomUUID();
  const claim = await env.CONTROL_DB.prepare(
    'UPDATE sync_monitor_control SET lease=?,lease_until=? WHERE id=1 AND lease_until<? RETURNING id',
  )
    .bind(lease, now + 180_000, now)
    .first();
  if (!claim) return;
  try {
    const rows = (
      await env.CONTROL_DB.prepare(
        `SELECT u.workspace_id,c.probe_json,c.revision,COALESCE(c.seq,0) seq,COALESCE(c.errors,0) errors,c.error_since,COALESCE(c.error_alerted,0) error_alerted FROM users u JOIN workspaces w ON w.id=u.workspace_id LEFT JOIN sync_monitor_checks c ON c.workspace_id=u.workspace_id WHERE w.enabled=1 ${onDemandSchemaReady(env) ? 'AND NOT EXISTS(SELECT 1 FROM pending_workspaces p WHERE p.workspace_id=w.id AND p.activated_at IS NULL)' : ''} GROUP BY u.workspace_id ORDER BY COALESCE(c.checked_at,0),u.workspace_id LIMIT ?`,
      )
        .bind(MAX_USERS)
        .all<Check>()
    ).results;
    const scheduleScope = registrarScheduleScope(
      env.REGISTRAR_SCHEDULE_WATCH_WORKSPACES,
    );
    // Stop starting work before the next cron; leave older checkpoints first
    // in line next time. A slow fleet cannot create overlapping collectors.
    for (let i = 0; i < rows.length && Date.now() - now < 90_000; i += 4)
      await Promise.all(
        rows
          .slice(i, i + 4)
          .map((row) =>
            observe(
              env,
              row,
              (Boolean(env.OPS_TELEGRAM_QUEUE) && scheduleScope.has('*')) ||
                scheduleScope.has(row.workspace_id),
            ),
          ),
      );
    await deliverSyncAlerts(env);
    await env.CONTROL_DB.batch([
      env.CONTROL_DB.prepare(
        'DELETE FROM sync_monitor_deliveries WHERE at<?',
      ).bind(now - SYNC_RETENTION_MS),
      env.CONTROL_DB.prepare('DELETE FROM sync_monitor_events WHERE at<?').bind(
        now - SYNC_RETENTION_MS,
      ),
      env.CONTROL_DB.prepare(
        "DELETE FROM sync_monitor_alerts WHERE at<? AND (status='sent' OR kind NOT IN ('failure','test'))",
      ).bind(now - SYNC_RETENTION_MS),
      env.CONTROL_DB.prepare(
        'UPDATE sync_monitor_control SET completed_at=? WHERE id=1 AND lease=?',
      ).bind(Date.now(), lease),
    ]);
  } finally {
    await env.CONTROL_DB.prepare(
      'UPDATE sync_monitor_control SET lease=NULL,lease_until=0 WHERE id=1 AND lease=?',
    )
      .bind(lease)
      .run();
  }
}
