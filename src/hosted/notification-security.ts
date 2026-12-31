import { reserveAuthEmail } from './registration';
import { readWorkspace } from './workspace-observation';
import { inventoryHealth } from '../shared/inventory-health';
import {
  notificationFailure,
  notificationSender,
  reserveNotificationEmail,
} from './notification-dispatch';
import { renderEmail } from '../shared/email-layout';
import { recipientStatus } from './verified-recipient';

export const SECURITY_NOTICE_LABELS: Record<string, string> = {
  'password-changed': 'Your password was changed',
  'password-reset': 'Your password was reset',
  'passkey-added': 'A passkey was added to your account',
  'passkey-removed': 'A passkey was removed from your account',
};

/** Local committed intents only; ambiguous provider calls never return to this queue. */
export async function drainSecurityNotifications(env: HostedEnv) {
  if (
    env.NOTIFICATION_SECURITY_ENABLED !== 'true' ||
    env.EMAIL_DELIVERY_VERIFIED !== 'true' ||
    !env.EMAIL ||
    env.EMAIL_FROM !== 'accounts@mail.domains.domains'
  )
    return;
  const now = Date.now();
  await env.CONTROL_DB.prepare(
    "UPDATE notification_security_outbox SET state='unknown' WHERE state='sending' AND updated_at<?",
  )
    .bind(now - 300_000)
    .run();
  const items = await env.CONTROL_DB.prepare(
    "UPDATE notification_security_outbox SET state='sending',attempts=attempts+1,updated_at=? WHERE id IN (SELECT id FROM notification_security_outbox WHERE state='queued' AND due_at<=? ORDER BY due_at,id LIMIT 5) AND state='queued' RETURNING id,user_id,kind,created_at,attempts",
  )
    .bind(now, now)
    .all<{
      id: string;
      user_id: string;
      kind: string;
      created_at: number;
      attempts: number;
    }>();
  for (const item of items.results) {
    const user = await env.CONTROL_DB.prepare(
      'SELECT u.email,u.workspace_id FROM users u JOIN workspaces w ON w.id=u.workspace_id WHERE u.id=? AND w.enabled=1 AND NOT EXISTS(SELECT 1 FROM closure_requests c WHERE c.workspace_id=w.id)',
    )
      .bind(item.user_id)
      .first<{ email: string; workspace_id: string }>();
    let state = 'suppressed',
      receipt: string | null = null;
    const reconnect = item.kind === 'registrar-paused';
    if (
      user &&
      (reconnect
        ? notificationSender(env)
        : SECURITY_NOTICE_LABELS[item.kind]) &&
      (await recipientStatus(env, user.workspace_id, user.email)).verified
    ) {
      try {
        if (reconnect) {
          // A reconnect, disable or removal between queue and send cancels the notice.
          const { value } = await readWorkspace(
            env,
            user.workspace_id,
            'sync-monitor',
            (raw) =>
              inventoryHealth.parse((raw as { inventory: unknown }).inventory),
          );
          if (
            !value.reconnect?.some(
              (incident) =>
                item.id === 'registrar:' + user.workspace_id + ':' + incident,
            )
          ) {
            await env.CONTROL_DB.prepare(
              "UPDATE notification_security_outbox SET state='suppressed' WHERE id=? AND state='sending'",
            )
              .bind(item.id)
              .run();
            continue;
          }
          if (!(await reserveNotificationEmail(env)))
            throw Error('No notification allowance');
        } else await reserveAuthEmail(env);
      } catch {
        await env.CONTROL_DB.prepare(
          "UPDATE notification_security_outbox SET state=?,due_at=? WHERE id=? AND state='sending'",
        )
          .bind(
            item.attempts >= 5 ? 'failed' : 'queued',
            now + 3600_000,
            item.id,
          )
          .run();
        continue;
      }
      try {
        const result = await env.EMAIL.send({
          from: { email: env.EMAIL_FROM, name: 'domains.domains' },
          to: user.email,
          ...renderEmail(
            reconnect
              ? {
                  subject: 'Reconnect your registrar in Domains.Domains',
                  preheader:
                    'Check expiry dates directly with your registrar and restore your connection.',
                  heading: 'Automatic sync paused',
                  intro:
                    'A registrar rejected your saved credentials twice. We paused automatic updates for the affected connection. Your saved domains remain visible, but their dates may be out of date.',
                  sections: [
                    {
                      label: 'Check renewals',
                      body: 'Sign in to the registrar directly to confirm expiry dates, auto-renewal and payments.',
                    },
                    {
                      label: 'Restore the connection',
                      body: 'Open Settings → Registrars. Update the affected connection and save. If access has already been restored, choose Sync now on that account.',
                    },
                  ],
                  action: {
                    label: 'Review connections',
                    url:
                      env.CANONICAL_ORIGIN +
                      '/w/' +
                      user.workspace_id +
                      '/#/settings?tab=registrars',
                  },
                  note: 'Never email your password, API key or token.',
                  reason:
                    'This service notice concerns an existing registrar connection.',
                }
              : {
                  subject:
                    SECURITY_NOTICE_LABELS[item.kind] + ' · domains.domains',
                  preheader: 'A security setting on your account changed.',
                  heading: SECURITY_NOTICE_LABELS[item.kind],
                  details: [
                    [
                      'Changed at',
                      new Date(item.created_at)
                        .toISOString()
                        .slice(0, 16)
                        .replace('T', ' ') + ' UTC',
                    ],
                  ],
                  action: {
                    label: 'Review account security',
                    url: `${env.CANONICAL_ORIGIN}/account`,
                  },
                  note: 'If this wasn’t you, contact support.',
                  reference: item.id,
                  reason:
                    'You received this because a security setting changed.',
                },
          ),
          headers: {
            'X-Notification-ID': reconnect
              ? item.id.split(':').at(-1)!
              : item.id,
            'X-Auto-Response-Suppress': 'All',
          },
        });
        state = 'accepted';
        receipt = result.messageId;
      } catch (error) {
        const outcome = notificationFailure(error);
        state =
          outcome === 'retryable' && item.attempts < 5 ? 'queued' : outcome;
      }
    }
    await env.CONTROL_DB.prepare(
      'UPDATE notification_security_outbox SET state=?,provider_receipt=?,due_at=? WHERE id=?',
    )
      .bind(state, receipt, now + 3600_000, item.id)
      .run();
  }
}
