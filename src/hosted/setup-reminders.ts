import { renderEmail } from '../shared/email-layout';
import { adminSnapshotSchema } from './admin-metrics';
import { onDemandReady } from './on-demand';
import {
  notificationSender,
  reserveNotificationEmail,
} from './notification-dispatch';
import {
  addOneDomainPath,
  importCsvPath,
  setupReminderPath,
  setupReminderSchemaReady,
} from './setup-reminder-store';
import {
  recipientEmailHash,
  verifiedWorkspaceRecipient,
} from './verified-recipient';
import { readWorkspace } from './workspace-observation';

const retryDelay = 60 * 60 * 1000;
const leaseDuration = 60 * 1000;
const batchSize = 5;

interface Candidate {
  user_id: string;
  workspace_id: string;
  email: string;
  email_hash: string;
}

const eligibleRecipient = `SELECT u.email ${verifiedWorkspaceRecipient}
  AND u.id=? AND u.email=? AND r.email_hash=?
  AND NOT EXISTS(SELECT 1 FROM production_import_qa_runs q WHERE q.user_id=u.id)`;

export async function setupInventoryState(env: HostedEnv, workspace: string) {
  const waiting = await env.CONTROL_DB.prepare(
    `SELECT n.workspace_id FROM pending_workspaces n
     WHERE n.workspace_id=?1 AND n.requested_at IS NULL AND n.activated_at IS NULL
       AND NOT EXISTS(SELECT 1 FROM platform_workspaces p WHERE p.workspace_id=n.workspace_id)`,
  )
    .bind(workspace)
    .first();
  if (waiting) return onDemandReady(env) ? 'unallocated' : 'unknown';
  try {
    const { value } = await readWorkspace(
      env,
      workspace,
      'admin-snapshot',
      (data) => adminSnapshotSchema.parse(data),
      { timeoutMs: 5_000 },
    );
    if (
      value.owned ||
      value.imported ||
      value.archived ||
      value.accounts.some((a) => a.domains)
    )
      return 'has-domains';
    // A failed or never-completed sync is not evidence that a connected
    // registrar has an empty inventory.
    return value.accounts.some(
      (a) => a.state !== 'ok' || a.lastSyncedAt === null,
    )
      ? 'unknown'
      : 'empty';
  } catch {
    return 'unknown';
  }
}

function setupEmail(origin: string) {
  return renderEmail({
    subject: 'Add your first domain to domains.domains',
    preheader: 'Add one domain or import a CSV.',
    heading: 'Start your domain portfolio',
    intro:
      'Add a domain you own or import your list. Your portfolio is private until you choose to publish.',
    action: {
      label: 'Add one domain',
      url: new URL(addOneDomainPath, origin).href,
    },
    actionBeforeRecords: true,
    recordGroups: [
      {
        records: [
          {
            title: 'Have a domain list?',
            status: 'CSV import',
            facts: [],
            nextStep: 'Preview the domains and details before saving.',
            link: {
              label: 'Import a CSV',
              url: new URL(importCsvPath, origin).href,
            },
            notes: [],
          },
        ],
      },
    ],
    reason:
      'You asked for one reminder if your portfolio was still empty after 48 hours.',
    preferencesUrl: new URL(setupReminderPath, origin).href,
  });
}

async function deliver(
  env: HostedEnv,
  sender: NonNullable<HostedEnv['EMAIL']>,
  candidate: Candidate,
  now: number,
  mail: ReturnType<typeof setupEmail>,
) {
  const db = env.CONTROL_DB;
  const lease = crypto.randomUUID();
  const claimed = await db
    .prepare(
      `UPDATE empty_portfolio_reminders SET state='checking',lease=?2,lease_until=?3
     WHERE user_id=?1 AND next_check_at<=?4
       AND (state='pending' OR (state='checking' AND lease_until<=?4))
     RETURNING user_id`,
    )
    .bind(candidate.user_id, lease, now + leaseDuration, now)
    .first();
  if (!claimed) return;
  const finalize = (
    state: string,
    from = 'checking',
    receipt: string | null = null,
  ) =>
    db
      .prepare(
        `UPDATE empty_portfolio_reminders SET state=?3,lease=NULL,lease_until=NULL,next_check_at=?4,provider_receipt=?6
       WHERE user_id=?1 AND lease=?2 AND state=?5`,
      )
      .bind(candidate.user_id, lease, state, now + retryDelay, from, receipt)
      .run();

  if (recipientEmailHash(env, candidate.email) !== candidate.email_hash) {
    await finalize('complete');
    return;
  }
  const authority = [
    candidate.workspace_id,
    candidate.user_id,
    candidate.email,
    candidate.email_hash,
  ];
  if (
    !(await db
      .prepare(eligibleRecipient)
      .bind(...authority)
      .first())
  ) {
    await finalize('pending');
    return;
  }
  const inventory = await setupInventoryState(env, candidate.workspace_id);
  if (inventory === 'has-domains') {
    await finalize('complete');
    return;
  }
  if (inventory === 'unknown' || !(await reserveNotificationEmail(env))) {
    await finalize('pending');
    return;
  }

  // Recheck consent, recipient and allocation in one control-plane write.
  // Only the worker that obtains this transition may call the mail provider.
  const accepted = await db
    .prepare(
      `UPDATE empty_portfolio_reminders SET state='sending'
     WHERE user_id=?1 AND lease=?2 AND state='checking' AND lease_until>?3
       AND EXISTS(${eligibleRecipient})
       AND (?8=0 OR EXISTS(
         SELECT 1 FROM pending_workspaces n
         WHERE n.workspace_id=?4 AND n.requested_at IS NULL AND n.activated_at IS NULL
           AND NOT EXISTS(SELECT 1 FROM platform_workspaces p WHERE p.workspace_id=n.workspace_id)
       ))
     RETURNING user_id`,
    )
    .bind(
      candidate.user_id,
      lease,
      Date.now(),
      ...authority,
      inventory === 'unallocated' ? 1 : 0,
    )
    .first();
  if (!accepted) {
    await finalize('pending');
    return;
  }
  let receipt: string | null = null;
  try {
    const result = await sender.send({
      ...mail,
      to: candidate.email,
      from: { email: env.EMAIL_FROM!, name: 'domains.domains' },
    });
    receipt = result.messageId || null;
  } catch {
    // A lost response can still mean the provider accepted the message.
    await finalize('uncertain', 'sending');
    return;
  }
  await finalize(receipt ? 'sent' : 'uncertain', 'sending', receipt);
}

export async function drainSetupReminders(env: HostedEnv, now = Date.now()) {
  const sender = notificationSender(env);
  if (
    !sender ||
    !env.CANONICAL_ORIGIN ||
    !(await setupReminderSchemaReady(env))
  )
    return;
  const db = env.CONTROL_DB;
  await db
    .prepare(
      `UPDATE empty_portfolio_reminders SET state='uncertain',lease=NULL,lease_until=NULL
     WHERE state='sending' AND lease_until<=?1`,
    )
    .bind(now)
    .run();
  const rows = await db
    .prepare(
      `SELECT r.user_id,u.workspace_id,u.email,r.email_hash
     FROM empty_portfolio_reminders r
     JOIN users u ON u.id=r.user_id JOIN workspaces w ON w.id=u.workspace_id
     WHERE r.next_check_at<=?1
       AND (r.state='pending' OR (r.state='checking' AND r.lease_until<=?1))
       AND w.enabled=1
       AND NOT EXISTS(SELECT 1 FROM closure_requests c WHERE c.workspace_id=w.id)
       AND NOT EXISTS(SELECT 1 FROM production_import_qa_runs q WHERE q.user_id=u.id)
     ORDER BY r.next_check_at,r.user_id LIMIT ?2`,
    )
    .bind(now, batchSize)
    .all<Candidate>();
  if (!rows.results.length) return;
  const mail = setupEmail(env.CANONICAL_ORIGIN);
  const results = await Promise.allSettled(
    rows.results.map((row) => deliver(env, sender, row, now, mail)),
  );
  if (results.some((result) => result.status === 'rejected'))
    throw Error('Setup reminder delivery needs attention.');
}
