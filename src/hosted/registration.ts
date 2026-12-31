import { signupAlert } from './ops-telegram-signup';
import { enrollSetupReminder } from './setup-reminder-store';
import { recipientEmailHash } from './verified-recipient';
import { renderEmail } from '../shared/email-layout';
import { Accounts, AccountError, type VerifiedUser } from './accounts';
import { ON_DEMAND, onDemandReady } from './on-demand';
import { opaqueToken, passwordHash, tokenHash } from './crypto';
import { legalReady, legalVersion } from './legal';
import { workspaceSchema } from './workspaces';
import { authLimit, AuthEmailUnavailable } from './auth-policy';
import {
  configuredCampaignEmailBuckets,
  reserveEmailBudgets,
  type EmailBudgetBucket,
} from './email-campaign';

export function registrationIds(env: HostedEnv): string[] {
  if (
    env.ON_DEMAND_ENABLED !== 'true' &&
    /^[a-f0-9]{64}$/.test(env.ON_DEMAND_TEMPLATE_SHA256 ?? '')
  )
    return [];
  if (env.ON_DEMAND_ENABLED === 'true')
    return onDemandReady(env) ? [ON_DEMAND] : [];
  const configured = workspaceSchema.parse(JSON.parse(env.WORKSPACES));
  const ids = (env.PUBLIC_SIGNUP_IDS ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  if (
    ids.length > 10 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !configured.some((w) => w.id === id))
  )
    return [];
  return env.PLATFORM_ENABLED === 'true' && env.DISPATCHER
    ? [...ids, PLATFORM_POOL]
    : ids;
}
export const PLATFORM_POOL = '@qualified-platform-pool';
export function registrationPool(ids: string[], parameter: number) {
  return `(w.id IN (SELECT value FROM json_each(?${parameter}))${ids.includes(PLATFORM_POOL) ? ' OR EXISTS(SELECT 1 FROM platform_workspaces p WHERE p.workspace_id=w.id AND p.qualified_at>0 AND p.signup_enabled=1)' : ''})`;
}
export function registrationPoolIds(ids: string[]) {
  return JSON.stringify(ids.filter((id) => id !== PLATFORM_POOL));
}
export function emailReady(env: HostedEnv): boolean {
  const origin = env.CANONICAL_ORIGIN ?? '';
  const isolatedStaging =
    env.PUBLIC_REGISTRATION_ENABLED === 'false' &&
    origin === env.AUTH_EMAIL_STAGING_ORIGIN &&
    /^https:\/\/domains-[a-z0-9-]+-qa-[a-f0-9]{8}[.][a-z0-9-]+[.]workers[.]dev$/.test(
      origin,
    );
  return Boolean(
    env.EMAIL &&
    env.EMAIL_FROM === 'accounts@mail.domains.domains' &&
    env.EMAIL_DELIVERY_VERIFIED === 'true' &&
    (origin === 'https://domains.domains' || isolatedStaging),
  );
}
export function registrationReady(env: HostedEnv): boolean {
  return (
    env.PUBLIC_REGISTRATION_ENABLED === 'true' &&
    emailReady(env) &&
    legalReady(env) &&
    registrationIds(env).length > 0
  );
}
const eligible = `w.enabled=1 AND NOT EXISTS(SELECT 1 FROM users u WHERE u.workspace_id=w.id) AND NOT EXISTS(SELECT 1 FROM invitations i WHERE i.workspace_id=w.id) AND NOT EXISTS(SELECT 1 FROM closure_requests r WHERE r.workspace_id=w.id)`;
export class Registration {
  constructor(
    private readonly db: D1Database,
    private readonly pepper: string,
    private readonly ids: string[],
    private readonly limit = 500,
  ) {}
  async hasCapacity(): Promise<boolean> {
    if (!this.ids.length) return false;
    if (this.ids.includes(ON_DEMAND))
      return Boolean(
        await this.db
          .prepare('SELECT 1 WHERE (SELECT count(*) FROM users)<?')
          .bind(this.limit)
          .first(),
      );
    return Boolean(
      await this.db
        .prepare(
          `SELECT w.id FROM workspaces w WHERE ${registrationPool(this.ids, 1)} AND ${eligible} LIMIT 1`,
        )
        .bind(registrationPoolIds(this.ids))
        .first(),
    );
  }
  async issue(email: string): Promise<string | null> {
    if (!(await this.hasCapacity())) return null;
    if (
      await this.db
        .prepare('SELECT id FROM users WHERE email=?1')
        .bind(email)
        .first()
    )
      return null;
    const code = opaqueToken();
    const row = await this.db
      .prepare(
        'INSERT INTO signup_proofs(token_hash,email,expires_at) SELECT ?1,?2,?3 WHERE (SELECT count(*) FROM signup_proofs)<500 ON CONFLICT(email) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at,consumed_at=NULL RETURNING email',
      )
      .bind(await tokenHash(code), email, Date.now() + 20 * 60_000)
      .first();
    return row ? code : null;
  }
  async emailFor(code: string): Promise<string | null> {
    if (!/^[a-f0-9]{64}$/.test(code)) return null;
    const row = await this.db
      .prepare(
        'SELECT email FROM signup_proofs WHERE token_hash=?1 AND consumed_at IS NULL AND expires_at>?2',
      )
      .bind(await tokenHash(code), Date.now())
      .first<{ email: string }>();
    return row?.email ?? null;
  }
  async claim(
    code: string,
    password: string,
    remindWhenEmpty = false,
    country?: string,
  ): Promise<VerifiedUser> {
    const email = this.ids.length ? await this.emailFor(code) : null;
    if (!email)
      throw new AccountError(
        'This verification link is invalid, expired, or already used.',
      );
    const workspaceId = crypto.randomUUID();
    const lazy = this.ids.includes(ON_DEMAND);
    const id = crypto.randomUUID(),
      encoded = await passwordHash(password, this.pepper),
      hash = await tokenHash(code),
      now = Date.now();
    try {
      // D1 batch is transactional. Unique email and account constraints serialize
      // simultaneous claims. A consumed proof can never allocate a second slot.
      const results = await this.db.batch([
        ...(lazy
          ? [
              this.db
                .prepare(
                  "INSERT INTO workspaces(id,label) SELECT ?,'Private portfolio' FROM signup_proofs WHERE token_hash=? AND consumed_at IS NULL AND expires_at>? AND (SELECT count(*) FROM users)<?",
                )
                .bind(workspaceId, hash, now, this.limit),
              this.db
                .prepare(
                  'INSERT INTO pending_workspaces(workspace_id,created_at) SELECT id,? FROM workspaces WHERE id=?',
                )
                .bind(now, workspaceId),
            ]
          : []),
        this.db
          .prepare(
            `INSERT INTO users(id,email,workspace_id,password_hash,created_at) SELECT ?1,p.email,w.id,?2,?3 FROM signup_proofs p CROSS JOIN workspaces w WHERE p.token_hash=?4 AND p.consumed_at IS NULL AND p.expires_at>?3 AND ${lazy ? 'w.id=?5' : registrationPool(this.ids, 5)} AND ${eligible} ORDER BY w.id LIMIT 1 RETURNING id`,
          )
          .bind(
            id,
            encoded,
            now,
            hash,
            lazy ? workspaceId : registrationPoolIds(this.ids),
          ),
        this.db
          .prepare(
            'UPDATE signup_proofs SET consumed_at=?1 WHERE token_hash=?2 AND EXISTS(SELECT 1 FROM users WHERE id=?3)',
          )
          .bind(now, hash, id),
        this.db
          .prepare(
            'INSERT INTO legal_acceptances(user_id,terms_version,privacy_version,accepted_at) SELECT id,?2,?2,?3 FROM users WHERE id=?1',
          )
          .bind(id, legalVersion, now),
        ...signupAlert(this.db, id, country),
        ...(remindWhenEmpty
          ? [
              enrollSetupReminder(
                this.db,
                id,
                recipientEmailHash({ AUTH_PEPPER: this.pepper }, email),
                now,
              ),
            ]
          : []),
      ]);
      if (!results[lazy ? 2 : 0].results.length)
        throw new AccountError(
          'No account was created. The link may have expired or capacity may be full.',
        );
    } catch {
      throw new AccountError(
        'No account was created. The link may have been used or capacity may be full.',
      );
    }
    const user = await new Accounts(this.db, this.pepper).user(id);
    if (!user) throw new AccountError('Account is unavailable.');
    return { ...user, credentialHash: encoded };
  }
}

/** Fixed sender/content, shared durable quota; no input is used as an email header. */
export async function sendAccountEmail(
  env: HostedEnv,
  email: string,
  code: string,
  kind: 'signup' | 'recovery',
): Promise<boolean> {
  const url = new URL(
    kind === 'signup' ? '/signup/verify' : '/recover',
    env.CANONICAL_ORIGIN,
  );
  url.searchParams.set('code', code);
  return sendAuthEmail(
    env,
    email,
    renderEmail({
      subject:
        kind === 'signup'
          ? 'Verify your email for domains.domains'
          : 'Reset your domains.domains password',
      preheader:
        kind === 'signup'
          ? 'Verify your email to create your account.'
          : 'A single-use link to reset your password.',
      heading: kind === 'signup' ? 'Verify your email' : 'Reset your password',
      action: {
        label: kind === 'signup' ? 'Verify email address' : 'Reset password',
        url: url.href,
      },
      showActionUrl: true,
      note: `Single-use link. Expires in ${kind === 'signup' ? 20 : 15} minutes. Keep it private.`,
      reason: 'If you didn’t request this email, you can ignore it.',
    }),
  );
}

/** Reserve before identity lookup in email-first auth, including unknown accounts. */
export async function reserveAuthEmail(env: HostedEnv): Promise<void> {
  if (!emailReady(env)) throw new AuthEmailUnavailable(300);
  const now = new Date();
  const campaign = configuredCampaignEmailBuckets(env, now);
  if (!campaign) throw new AuthEmailUnavailable(0);
  const buckets = [
    {
      ledger: 'email_budgets',
      key: `day:${now.toISOString().slice(0, 10)}`,
      limit: authLimit(env.AUTH_EMAIL_DAILY_LIMIT, 30, 10_000),
      retryAt: Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + 1,
      ),
      expires: now.getTime() + 2 * 86400_000,
    },
    {
      ledger: 'email_budgets',
      key: `month:${now.toISOString().slice(0, 7)}`,
      limit: authLimit(env.AUTH_EMAIL_MONTHLY_LIMIT, 300, 100_000),
      retryAt: Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
      expires: now.getTime() + 32 * 86400_000,
    },
  ] satisfies (EmailBudgetBucket & { retryAt: number })[];
  const all = [...buckets, ...campaign];
  // Provider failures remain charged. A denied reservation charges nothing.
  if (await reserveEmailBudgets(env.CONTROL_DB, all)) return;
  const counts = await env.CONTROL_DB.batch<{ count: number }>(
    all.map(({ key }) =>
      env.CONTROL_DB.prepare(
        'SELECT count FROM email_budgets WHERE bucket=?',
      ).bind(key),
    ),
  );
  const blocked = all.filter(({ limit }, i) => {
    const count = counts[i].results[0]?.count ?? 0;
    return !Number.isSafeInteger(count) || count < 0 || count + 1 > limit;
  });
  const own = buckets.filter((bucket) => blocked.includes(bucket));
  const retrySeconds = (retryAt: number) =>
    Math.max(1, Math.ceil((retryAt - Date.now()) / 1000));
  if (own.length)
    throw new AuthEmailUnavailable(
      Math.max(...own.map(({ retryAt }) => retrySeconds(retryAt))),
    );
  const campaignRetry = blocked[0]?.retryAt;
  throw new AuthEmailUnavailable(
    campaignRetry ? retrySeconds(campaignRetry) : 0,
  );
}

/** A reserved send is internal to EmailAuth.issue, never selected by a client. */
export async function sendAuthEmail(
  env: HostedEnv,
  email: string,
  content: { subject: string; text: string; html?: string },
  reserved = false,
): Promise<boolean> {
  try {
    if (!reserved) await reserveAuthEmail(env);
    await env.EMAIL!.send({
      from: { email: env.EMAIL_FROM!, name: 'domains.domains' },
      to: email,
      ...content,
    });
    return true;
  } catch {
    return false;
  }
}

export async function issueRecovery(
  db: D1Database,
  email: string,
): Promise<string | null> {
  const code = opaqueToken();
  const row = await db
    .prepare(
      "INSERT INTO password_resets(token_hash,user_id,expires_at,operator_case) SELECT ?1,u.id,?2,'self-service-email-proof' FROM users u JOIN workspaces w ON w.id=u.workspace_id WHERE u.email=?3 AND w.enabled=1 ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at,consumed_at=NULL,consumption_id=NULL,operator_case=excluded.operator_case RETURNING user_id",
    )
    .bind(await tokenHash(code), Date.now() + 15 * 60_000, email)
    .first();
  return row ? code : null;
}
