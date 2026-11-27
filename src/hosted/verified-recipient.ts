import { createHmac } from 'node:crypto';

// Keep the v1 hash namespace: existing verification rows and notification preferences use it.
export const recipientEmailHash = (env: HostedEnv, email: string) =>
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
