import {
  recipientEmailHash,
  verifiedWorkspaceRecipient,
} from './verified-recipient';
import { z } from 'zod';
import {
  SALES_RATE_LIMIT_RETRY_MS,
  SALES_SUPPRESSED_BEFORE_SEND,
  salesGatewaySuppressionSchema,
  salesRecoverableOutcomeSchema,
  salesProviderFailure,
  type SalesClaimOutcome,
} from '../shared/sales-delivery-outcome';
import {
  configuredCampaignEmailBuckets,
  reserveEmailBudgets,
  type EmailBudgetBucket,
} from './email-campaign';
import { onDemandSchemaReady } from './on-demand';
import { createHash } from 'node:crypto';
import { newReplyAddress, relayDisplayName } from './sales-relay-address';
import { PROOF_HEADER, signGatewayRequest } from '../shared/gateway-proof';
import {
  workspaceFor,
  workspaceSchema,
  workspaceService,
  workspaceKey,
} from './workspaces';
import {
  renderSalesEmail,
  salesEmailContextSchema,
} from '../shared/sales-email';
import { notificationPreferencesSchema } from '../shared/notification-policy';

async function salesSendAdmission(
  env: HostedEnv,
  workspace: string,
  owner: { email: string; email_hash: string },
  sellerAlert: boolean,
  attempt?: { key: string; outbox: string },
) {
  const preferences =
    sellerAlert && env.NOTIFICATION_POLICY_ENABLED === 'true'
      ? '(SELECT preferences FROM notification_preferences WHERE workspace_id=w.id)'
      : 'NULL';
  const current = await env.CONTROL_DB.prepare(
    `SELECT ${preferences} AS preferences ${verifiedWorkspaceRecipient}
     AND u.email=? AND r.email_hash=?
     ${
       attempt
         ? `AND EXISTS(SELECT 1 FROM sales_delivery_receipts d WHERE d.attempt_key=?
       AND d.workspace_id=w.id AND d.outbox_id=? AND d.state='sending')`
         : ''
     }`,
  )
    .bind(
      workspace,
      owner.email,
      owner.email_hash,
      ...(attempt ? [attempt.key, attempt.outbox] : []),
    )
    .first<{ preferences: string | null }>();
  if (!current) return null;
  return (
    current.preferences === null ||
    notificationPreferencesSchema.parse(JSON.parse(current.preferences))
      .inquiryEmails
  );
}

const leasedSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            kind: z.enum(['verification', 'seller-alert', 'buyer-reply']),
            leadId: z.string().uuid(),
            lease: z.string().uuid(),
            attempts: z.number(),
            mail: z
              .object({
                recipient: z.string().email().nullable(),
                subject: z.string().max(200),
                url: z.string().url(),
                reference: z.string().uuid(),
                context: salesEmailContextSchema.optional(),
              })
              .strict(),
          })
          .strict(),
      )
      .max(10),
  })
  .strict();
export async function salesInternal(
  env: HostedEnv,
  workspace: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  const configured = await workspaceFor(env, workspace);
  if (!configured) throw new Error('Unknown sales workspace');
  const r = new Request(
    new URL(`/sales-internal/${path}`, env.CANONICAL_ORIGIN),
    {
      method: body === undefined ? 'GET' : 'POST',
      ...(path.startsWith('reconcile-')
        ? { signal: AbortSignal.timeout(10_000) }
        : {}),
      ...(body === undefined
        ? {}
        : {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
    },
  );
  r.headers.set(
    PROOF_HEADER,
    await signGatewayRequest(
      await workspaceKey(env, workspace),
      workspace,
      null,
      r,
      {
        purpose: 'sales-notifications',
      },
    ),
  );
  return workspaceService(env, configured.binding).fetch(r);
}
type RecoverableSalesReceipt = {
  attempt_key: string;
  workspace_id: string;
  outbox_id: string;
  state: string;
  provider_receipt: string | null;
  admission_decision: string | null;
};

async function recordSalesAcknowledgement(
  env: HostedEnv,
  receipt: RecoverableSalesReceipt,
  state: 'pending' | 'acknowledged' | 'rejected',
) {
  await env.CONTROL_DB.prepare(
    `UPDATE sales_delivery_receipts SET ack_state=?,ack_due_at=?
     WHERE attempt_key=? AND workspace_id=? AND outbox_id=? AND state=?
       AND provider_receipt IS ? AND admission_decision IS ?
       AND (ack_state='pending' OR ack_state IS NULL)`,
  )
    .bind(
      state,
      state === 'pending' ? Date.now() + 300_000 : null,
      receipt.attempt_key,
      receipt.workspace_id,
      receipt.outbox_id,
      receipt.state,
      receipt.provider_receipt,
      receipt.admission_decision,
    )
    .run();
}

async function replaySalesOutcome(
  env: HostedEnv,
  row: RecoverableSalesReceipt,
  lease: string,
  outcome: SalesClaimOutcome,
) {
  try {
    const terminal =
      outcome.state === 'failed' || outcome.state === 'suppressed';
    const response = await salesInternal(
      env,
      row.workspace_id,
      terminal ? 'reconcile-terminal' : `reconcile-${outcome.state}`,
      {
        id: row.outbox_id,
        lease,
        ...(terminal ? { outcome } : { receipt: outcome.receipt }),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw Error('Sales receipt reconciliation unavailable.');
    }
    const { ok } = z.object({ ok: z.boolean() }).parse(await response.json());
    await recordSalesAcknowledgement(
      env,
      row,
      ok ? 'acknowledged' : 'rejected',
    );
  } catch (error) {
    await recordSalesAcknowledgement(env, row, 'pending');
    throw error;
  }
}

async function reconcileSalesReceipts(env: HostedEnv): Promise<boolean> {
  // Allow gateways with optional Sales disabled to run before the Sales migration.
  if (
    !(await env.CONTROL_DB.prepare(
      "SELECT 1 FROM pragma_table_info('sales_delivery_receipts') WHERE name='admission_decision'",
    ).first())
  )
    return false;
  const receipts = await env.CONTROL_DB.prepare(
    `SELECT a.attempt_key,a.workspace_id,a.outbox_id,a.state,a.provider_receipt,a.admission_decision
     FROM sales_delivery_receipts a INDEXED BY sales_delivery_receipts_ack_due
     JOIN workspaces w ON w.id=a.workspace_id
     WHERE a.state IN ('accepted','retryable','failed','suppressed')
       AND (a.provider_receipt IS NOT NULL OR a.admission_decision IS NOT NULL)
       AND (a.ack_state='pending' OR a.ack_state IS NULL)
       AND COALESCE(a.ack_due_at,a.updated_at)<=? AND w.enabled=1
       AND NOT EXISTS(SELECT 1 FROM closure_requests c WHERE c.workspace_id=w.id)
     ORDER BY COALESCE(a.ack_due_at,a.updated_at),a.attempt_key LIMIT 5`,
  )
    .bind(Date.now())
    .all<RecoverableSalesReceipt>();
  let failed = false;
  for (const row of receipts.results) {
    const prefix = `${row.workspace_id}:${row.outbox_id}:`;
    const lease = z
      .string()
      .uuid()
      .safeParse(row.attempt_key.slice(prefix.length));
    const proof = { state: row.state, receipt: row.provider_receipt };
    const outcome =
      row.admission_decision === null
        ? salesRecoverableOutcomeSchema.safeParse(proof)
        : salesGatewaySuppressionSchema.safeParse({
            ...proof,
            admissionDecision: row.admission_decision,
          });
    if (
      !row.attempt_key.startsWith(prefix) ||
      !lease.success ||
      !outcome.success
    ) {
      await recordSalesAcknowledgement(env, row, 'rejected');
      continue;
    }
    try {
      await replaySalesOutcome(env, row, lease.data, outcome.data);
    } catch {
      failed = true;
    }
  }
  return failed;
}

export function salesMailReady(env: HostedEnv): boolean {
  const daily = Number(env.SALES_MAIL_DAILY_LIMIT);
  const monthly = Number(env.SALES_MAIL_MONTHLY_LIMIT);
  return (
    env.SALES_MAIL_ENABLED === 'true' &&
    env.SALES_MAIL_DELIVERY_VERIFIED === 'true' &&
    !!env.SALES_EMAIL &&
    env.SALES_EMAIL_FROM === 'sales@mail.domains.domains' &&
    Number.isFinite(daily) &&
    daily > 0 &&
    Number.isFinite(monthly) &&
    monthly > 0
  );
}
async function reserveBudget(
  env: HostedEnv,
  workspace: string,
): Promise<boolean> {
  const now = new Date();
  const campaign = configuredCampaignEmailBuckets(env, now);
  if (!campaign) return false;
  const date = now.toISOString();
  const day = Number(env.SALES_MAIL_DAILY_LIMIT);
  const month = Number(env.SALES_MAIL_MONTHLY_LIMIT);
  const buckets = [
    {
      ledger: 'sales_email_budgets',
      key: `global:day:${date.slice(0, 10)}`,
      limit: day,
      expires: now.getTime() + 2 * 86400_000,
    },
    {
      ledger: 'sales_email_budgets',
      key: `global:month:${date.slice(0, 7)}`,
      limit: month,
      expires: now.getTime() + 32 * 86400_000,
    },
    {
      ledger: 'sales_email_budgets',
      key: `${workspace}:day:${date.slice(0, 10)}`,
      limit: Math.min(day, 30),
      expires: now.getTime() + 2 * 86400_000,
    },
  ] satisfies EmailBudgetBucket[];
  return reserveEmailBudgets(env.CONTROL_DB, [...buckets, ...campaign]);
}
export async function drainSalesWorkspace(
  env: HostedEnv,
  workspace: string,
): Promise<void> {
  if (!salesMailReady(env)) return;
  const owner = await env.CONTROL_DB.prepare(
    `SELECT u.email,r.email_hash ${verifiedWorkspaceRecipient}`,
  )
    .bind(workspace)
    .first<{ email: string; email_hash: string }>();
  if (!owner || recipientEmailHash(env, owner.email) !== owner.email_hash)
    return;
  const due = await salesInternal(env, workspace, 'due');
  if (!due.ok) return;
  const dueAt = ((await due.json()) as { dueAt: number | null }).dueAt;
  if (dueAt === null || dueAt > Date.now()) return;
  const response = await salesInternal(env, workspace, 'lease', {});
  if (!response.ok) return;
  const batch = leasedSchema.parse(await response.json());
  for (const item of batch.items) {
    const sellerAlert = item.kind === 'seller-alert';
    const admitted = await salesSendAdmission(
      env,
      workspace,
      owner,
      sellerAlert,
    );
    if (admitted === null) return;
    if (!admitted) {
      await salesInternal(env, workspace, 'ack', {
        id: item.id,
        lease: item.lease,
        state: 'suppressed',
        receipt: null,
      });
      continue;
    }
    let state: 'accepted' | 'retryable' | 'unknown' | 'suppressed' | 'failed' =
        'unknown',
      receipt: string | null = null,
      admissionDecision: typeof SALES_SUPPRESSED_BEFORE_SEND | null = null;
    const attempt = `${workspace}:${item.id}:${item.lease}`;
    const base = `${env.CANONICAL_ORIGIN}/w/${workspace}/`;
    if (!item.mail.url.startsWith(base)) {
      state = 'suppressed';
    } else if (!(await reserveBudget(env, workspace))) {
      state = 'retryable';
    } else {
      let replyAddress: Awaited<ReturnType<typeof newReplyAddress>> = null;
      try {
        replyAddress =
          item.mail.context && item.kind !== 'verification'
            ? await newReplyAddress(env, workspace)
            : null;
      } catch {
        await salesInternal(env, workspace, 'ack', {
          id: item.id,
          lease: item.lease,
          state: 'retryable',
          receipt: null,
          retryAfter: 3600_000,
        });
        continue;
      }
      const grant = await env.CONTROL_DB.prepare(
        "INSERT INTO sales_delivery_receipts(attempt_key,workspace_id,outbox_id,state,created_at,updated_at) VALUES(?,?,?,'sending',?,?) ON CONFLICT DO NOTHING RETURNING attempt_key",
      )
        .bind(attempt, workspace, item.id, Date.now(), Date.now())
        .first();
      if (!grant) continue; // Preserve an ambiguous attempt for reconciliation.
      const claim = await salesInternal(env, workspace, 'claim', {
        id: item.id,
        lease: item.lease,
        ...(replyAddress
          ? {
              emailRelay: {
                tokenHash: createHash('sha256')
                  .update(replyAddress.raw)
                  .digest('base64url'),
                purpose:
                  item.kind === 'seller-alert' ? 'email-owner' : 'email-buyer',
                participant:
                  item.kind === 'seller-alert'
                    ? owner.email
                    : item.mail.context!.email,
                expiresAt: Date.now() + 7 * 86400_000,
              },
            }
          : {}),
      });
      if (!claim.ok || !((await claim.json()) as { ok: boolean }).ok) {
        await env.CONTROL_DB.prepare(
          "UPDATE sales_delivery_receipts SET state='suppressed',updated_at=? WHERE attempt_key=?",
        )
          .bind(Date.now(), attempt)
          .run();
        continue;
      }
      const current = await salesSendAdmission(
        env,
        workspace,
        owner,
        sellerAlert,
        { key: attempt, outbox: item.id },
      );
      if (!current || !salesMailReady(env)) {
        state = 'suppressed';
        admissionDecision = SALES_SUPPRESSED_BEFORE_SEND;
      } else {
        try {
          const content = renderSalesEmail(item.mail, item.kind, {
            replyByEmail: !!replyAddress,
          });
          const result = await env.SALES_EMAIL!.send({
            from: { email: env.SALES_EMAIL_FROM!, name: 'domains.domains' },
            to:
              item.kind === 'seller-alert' ? owner.email : item.mail.recipient!,
            ...(replyAddress
              ? {
                  replyTo: {
                    email: replyAddress.address,
                    name:
                      item.kind === 'seller-alert'
                        ? relayDisplayName(item.mail.context!.name)
                        : 'Domain conversation · domains.domains',
                  },
                  headers: { 'X-Auto-Response-Suppress': 'All' },
                }
              : item.mail.context && item.kind === 'seller-alert'
                ? {
                    replyTo: item.mail.context.email,
                  }
                : {}),
            ...content,
          });
          state = 'accepted';
          receipt = result.messageId;
        } catch (error) {
          ({ state, receipt } = salesProviderFailure(error));
        }
      }
      const now = Date.now();
      const pending =
        admissionDecision !== null ||
        salesRecoverableOutcomeSchema.safeParse({
          state,
          receipt,
        }).success;
      await env.CONTROL_DB.prepare(
        'UPDATE sales_delivery_receipts SET state=?,provider_receipt=?,admission_decision=?,updated_at=?,ack_state=?,ack_due_at=? WHERE attempt_key=?',
      )
        .bind(
          state,
          receipt,
          admissionDecision,
          now,
          pending ? 'pending' : null,
          pending ? now : null,
          attempt,
        )
        .run();
    }
    const persisted = {
      attempt_key: attempt,
      workspace_id: workspace,
      outbox_id: item.id,
      state,
      provider_receipt: receipt,
      admission_decision: admissionDecision,
    };
    if (admissionDecision) {
      await replaySalesOutcome(env, persisted, item.lease, {
        state: 'suppressed',
        receipt: null,
        admissionDecision,
      });
      continue;
    }
    const acknowledgement = await salesInternal(env, workspace, 'ack', {
      id: item.id,
      lease: item.lease,
      state,
      receipt,
      retryAfter: state === 'retryable' ? SALES_RATE_LIMIT_RETRY_MS : 60_000,
    });
    const known = salesRecoverableOutcomeSchema.safeParse({ state, receipt });
    if (known.success && acknowledgement.ok) {
      const ok = z
        .object({ ok: z.boolean() })
        .safeParse(await acknowledgement.json());
      if (ok.success && ok.data.ok)
        await recordSalesAcknowledgement(env, persisted, 'acknowledged');
    } else {
      await acknowledgement.body?.cancel();
    }
  }
}
/** Deterministic bounded scan: due checkpoints first; no model or full audit. */
export async function drainSales(env: HostedEnv): Promise<void> {
  let failed = await reconcileSalesReceipts(env);
  if (!salesMailReady(env)) {
    if (failed) throw Error('Some inquiry dispatchers need attention.');
    return;
  }
  const workspaces =
    env.PLATFORM_ENABLED === 'true'
      ? (
          await env.CONTROL_DB.prepare(
            `SELECT w.id FROM workspaces w JOIN users u ON u.workspace_id=w.id
             LEFT JOIN sales_dispatch_checkpoints c ON c.workspace_id=w.id
             WHERE w.enabled=1 AND COALESCE(c.next_check_at,0)<=?1
             ${onDemandSchemaReady(env) ? 'AND NOT EXISTS(SELECT 1 FROM pending_workspaces p WHERE p.workspace_id=w.id AND p.activated_at IS NULL)' : ''}
             ORDER BY COALESCE(c.next_check_at,0),w.id LIMIT 50`,
          )
            .bind(Date.now())
            .all<{ id: string }>()
        ).results
      : workspaceSchema.parse(JSON.parse(env.WORKSPACES));
  for (const w of workspaces.slice(0, 50)) {
    try {
      const checkpoint = await env.CONTROL_DB.prepare(
        'SELECT next_check_at FROM sales_dispatch_checkpoints WHERE workspace_id=?',
      )
        .bind(w.id)
        .first<{ next_check_at: number }>();
      if (checkpoint && checkpoint.next_check_at > Date.now()) continue;
      const lease = env.CONTROL_DB.prepare(
        'INSERT INTO sales_dispatch_checkpoints(workspace_id,next_check_at,updated_at) VALUES(?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET next_check_at=excluded.next_check_at,updated_at=excluded.updated_at',
      ).bind(
        w.id,
        Math.floor(Date.now() / 120_000) * 120_000 + 120_000,
        Date.now(),
      );
      // Lease before dispatch so repeatedly failing accounts cannot starve the
      // remaining portfolios in a large pool. Delivery receipts prevent repeats.
      if (env.PLATFORM_ENABLED === 'true') await lease.run();
      await drainSalesWorkspace(env, w.id);
      if (env.PLATFORM_ENABLED !== 'true') await lease.run();
    } catch {
      failed = true;
    }
  }
  if (failed) throw Error('Some inquiry dispatchers need attention.');
}
