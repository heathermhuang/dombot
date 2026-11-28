import {
  recipientEmailHash,
  verifiedWorkspaceRecipient,
} from './verified-recipient';
import { z } from 'zod';
import {
  SALES_RATE_LIMIT_RETRY_MS,
  salesRateLimitCodeSchema,
} from '../shared/sales-delivery-outcome';
import { reserveCampaignEmail } from './email-campaign';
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
      ...(path === 'reconcile-accepted' || path === 'reconcile-retryable'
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
  state: 'accepted' | 'retryable';
  provider_receipt: string;
};

function recoverableSalesOutcome(
  state: string,
  receipt: string | null,
): state is RecoverableSalesReceipt['state'] {
  return state === 'accepted'
    ? z.string().min(1).max(200).safeParse(receipt).success
    : state === 'retryable' &&
        salesRateLimitCodeSchema.safeParse(receipt).success;
}

async function recordSalesAcknowledgement(
  env: HostedEnv,
  receipt: RecoverableSalesReceipt,
  state: 'pending' | 'acknowledged' | 'rejected',
) {
  await env.CONTROL_DB.prepare(
    `UPDATE sales_delivery_receipts SET ack_state=?,ack_due_at=?
     WHERE attempt_key=? AND workspace_id=? AND outbox_id=? AND state=?
       AND provider_receipt=? AND (ack_state='pending' OR ack_state IS NULL)`,
  )
    .bind(
      state,
      state === 'pending' ? Date.now() + 300_000 : null,
      receipt.attempt_key,
      receipt.workspace_id,
      receipt.outbox_id,
      receipt.state,
      receipt.provider_receipt,
    )
    .run();
}

async function reconcileSalesReceipts(env: HostedEnv): Promise<boolean> {
  // Allow gateways with optional Sales disabled to run before the Sales migration.
  if (
    !(await env.CONTROL_DB.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='index' AND name='sales_delivery_receipts_ack_due'",
    ).first())
  )
    return false;
  const receipts = await env.CONTROL_DB.prepare(
    `SELECT a.attempt_key,a.workspace_id,a.outbox_id,a.state,a.provider_receipt
     FROM sales_delivery_receipts a INDEXED BY sales_delivery_receipts_ack_due
     JOIN workspaces w ON w.id=a.workspace_id
     WHERE (a.state='accepted' OR a.state='retryable') AND a.provider_receipt IS NOT NULL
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
    if (
      !row.attempt_key.startsWith(prefix) ||
      !lease.success ||
      !recoverableSalesOutcome(row.state, row.provider_receipt)
    ) {
      await recordSalesAcknowledgement(env, row, 'rejected');
      continue;
    }
    try {
      const response = await salesInternal(
        env,
        row.workspace_id,
        row.state === 'accepted' ? 'reconcile-accepted' : 'reconcile-retryable',
        {
          id: row.outbox_id,
          lease: lease.data,
          receipt: row.provider_receipt,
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
    } catch {
      await recordSalesAcknowledgement(env, row, 'pending');
      failed = true;
    }
  }
  return failed;
}

export function salesMailReady(env: HostedEnv): boolean {
  return (
    env.SALES_MAIL_ENABLED === 'true' &&
    env.SALES_MAIL_DELIVERY_VERIFIED === 'true' &&
    !!env.SALES_EMAIL &&
    env.SALES_EMAIL_FROM === 'sales@mail.domains.domains' &&
    Number(env.SALES_MAIL_DAILY_LIMIT) > 0 &&
    Number(env.SALES_MAIL_MONTHLY_LIMIT) > 0
  );
}
async function reserveBudget(
  env: HostedEnv,
  workspace: string,
): Promise<boolean> {
  const now = new Date().toISOString(),
    day = Number(env.SALES_MAIL_DAILY_LIMIT),
    month = Number(env.SALES_MAIL_MONTHLY_LIMIT);
  const buckets = [
    {
      id: `global:day:${now.slice(0, 10)}`,
      limit: day,
      expires: Date.now() + 2 * 86400_000,
    },
    {
      id: `global:month:${now.slice(0, 7)}`,
      limit: month,
      expires: Date.now() + 32 * 86400_000,
    },
    {
      id: `${workspace}:day:${now.slice(0, 10)}`,
      limit: Math.min(day, 30),
      expires: Date.now() + 2 * 86400_000,
    },
  ];
  const r = await env.CONTROL_DB.batch(
    buckets.map((b) =>
      env.CONTROL_DB.prepare(
        'INSERT INTO sales_email_budgets(bucket,count,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1 RETURNING count',
      ).bind(b.id, b.expires),
    ),
  );
  const available = r.every(
    (result, i) =>
      Number((result.results[0] as { count: number }).count) <=
      buckets[i].limit,
  );
  return available && (await reserveCampaignEmail(env)).allowed;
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
      receipt: string | null = null;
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
          const code =
            error && typeof error === 'object' && 'code' in error
              ? error.code
              : null;
          const rejected = [
            'E_VALIDATION_ERROR',
            'E_FIELD_MISSING',
            'E_TOO_MANY_RECIPIENTS',
            'E_TOO_MANY_ATTACHMENTS',
            'E_SENDER_NOT_VERIFIED',
            'E_RECIPIENT_NOT_ALLOWED',
            'E_SENDER_DOMAIN_NOT_AVAILABLE',
            'E_CONTENT_TOO_LARGE',
            'E_HEADER_NOT_ALLOWED',
            'E_HEADER_USE_API_FIELD',
            'E_HEADER_VALUE_INVALID',
            'E_HEADER_VALUE_TOO_LONG',
            'E_HEADER_NAME_INVALID',
            'E_HEADERS_TOO_LARGE',
            'E_HEADERS_TOO_MANY',
          ];
          if (salesRateLimitCodeSchema.safeParse(code).success) {
            state = 'retryable';
            receipt = String(code);
          } else if (code === 'E_RECIPIENT_SUPPRESSED') {
            state = 'suppressed';
            receipt = code;
          } else if (typeof code === 'string' && rejected.includes(code)) {
            state = 'failed';
            receipt = code;
          } else state = 'unknown';
        }
      }
      const now = Date.now();
      const pending = recoverableSalesOutcome(state, receipt);
      await env.CONTROL_DB.prepare(
        'UPDATE sales_delivery_receipts SET state=?,provider_receipt=?,updated_at=?,ack_state=?,ack_due_at=? WHERE attempt_key=?',
      )
        .bind(
          state,
          receipt,
          now,
          pending ? 'pending' : null,
          pending ? now : null,
          attempt,
        )
        .run();
    }
    const acknowledgement = await salesInternal(env, workspace, 'ack', {
      id: item.id,
      lease: item.lease,
      state,
      receipt,
      retryAfter: state === 'retryable' ? SALES_RATE_LIMIT_RETRY_MS : 60_000,
    });
    if (
      receipt &&
      recoverableSalesOutcome(state, receipt) &&
      acknowledgement.ok
    ) {
      const ok = z
        .object({ ok: z.boolean() })
        .safeParse(await acknowledgement.json());
      if (ok.success && ok.data.ok)
        await recordSalesAcknowledgement(
          env,
          {
            attempt_key: attempt,
            workspace_id: workspace,
            outbox_id: item.id,
            state,
            provider_receipt: receipt,
          },
          'acknowledged',
        );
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
            'SELECT w.id FROM workspaces w JOIN users u ON u.workspace_id=w.id LEFT JOIN sales_dispatch_checkpoints c ON c.workspace_id=w.id WHERE w.enabled=1 AND COALESCE(c.next_check_at,0)<=?1 ORDER BY COALESCE(c.next_check_at,0),w.id LIMIT 50',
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
