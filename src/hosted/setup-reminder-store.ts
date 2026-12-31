import { hasSqliteTable } from '../shared/sqlite-schema';

export const registrarSetupPath = '/account/setup/registrar';
export const addOneDomainPath = '/account/setup/add-domain';
export const importCsvPath = '/account/setup/import';
export const portfolioSetupPath = '/account/setup';
export const guidedImportPath = importCsvPath + '?continue=setup';
export const setupReminderPath = '/account/setup-reminder';
export const setupReminderDelay = 48 * 60 * 60 * 1000;

export const setupReminderChoice =
  '<label class="check"><input type="checkbox" name="setupReminder" value="yes"><span>Email me once if my portfolio is still empty after 48 hours.</span></label>';

export const setupReminderSchemaReady = (env: HostedEnv) =>
  hasSqliteTable(env.CONTROL_DB, 'empty_portfolio_reminders').catch(
    () => false,
  );

export async function signupReminderAvailable(env: HostedEnv) {
  return (
    env.NOTIFICATION_POLICY_ENABLED === 'true' &&
    env.NOTIFICATION_MAIL_ENABLED === 'true' &&
    env.EMAIL_DELIVERY_VERIFIED === 'true' &&
    env.EMAIL_FROM === 'accounts@mail.domains.domains' &&
    Boolean(env.EMAIL) &&
    (await setupReminderSchemaReady(env))
  );
}

export function enrollSetupReminder(
  db: D1Database,
  userId: string,
  emailHash: string,
  now: number,
) {
  return db
    .prepare(
      `INSERT INTO empty_portfolio_reminders(user_id,email_hash,opted_in_at,next_check_at,state)
       SELECT id,?2,?3,?4,'pending' FROM users WHERE id=?1
       ON CONFLICT(user_id) DO UPDATE SET email_hash=excluded.email_hash,
         opted_in_at=excluded.opted_in_at,next_check_at=excluded.next_check_at,state='pending'
         WHERE empty_portfolio_reminders.state='opted-out'`,
    )
    .bind(userId, emailHash, now, now + setupReminderDelay);
}
