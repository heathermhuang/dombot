import { createHmac } from 'node:crypto';

export const verifiedWorkspaceRecipient = `FROM workspaces w
  JOIN users u ON u.workspace_id=w.id
  JOIN sales_verified_recipients r ON r.workspace_id=w.id
  WHERE w.id=? AND w.enabled=1
    AND NOT EXISTS(SELECT 1 FROM closure_requests c WHERE c.workspace_id=w.id)`;

// Keep the v1 hash namespace: existing verification rows and notification preferences use it.
export const recipientEmailHash = (
  env: Pick<HostedEnv, 'AUTH_PEPPER'>,
  email: string,
) =>
  createHmac('sha256', env.AUTH_PEPPER)
    .update(`sales-recipient:v1:${email.toLowerCase()}`)
    .digest('hex');
export async function recipientStatus(
  env: HostedEnv,
  workspace: string,
  email: string,
) {
  const verified = await env.CONTROL_DB.prepare(
    'SELECT verified_at FROM sales_verified_recipients WHERE workspace_id=? AND email_hash=?',
  )
    .bind(workspace, recipientEmailHash(env, email))
    .first();
  const [local, domain] = email.split('@');
  return { address: `${local.slice(0, 2)}…@${domain}`, verified: !!verified };
}
export async function recordVerifiedRecipient(
  env: HostedEnv,
  workspace: string,
  email: string,
  verifiedAt: number,
) {
  await env.CONTROL_DB.prepare(
    'INSERT INTO sales_verified_recipients(workspace_id,email_hash,verified_at) VALUES(?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET email_hash=excluded.email_hash,verified_at=excluded.verified_at',
  )
    .bind(workspace, recipientEmailHash(env, email), verifiedAt)
    .run();
}
