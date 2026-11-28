import { hasSqliteTable } from '../shared/sqlite-schema';

const emailBudgetLedgers = ['email_budgets', 'sales_email_budgets'] as const;
const campaignLifetimePrefix = 'campaign:';

export type EmailBudgetBucket = {
  ledger: (typeof emailBudgetLedgers)[number];
  key: string;
  limit: number;
  expires: number;
};

export function campaignEmailBuckets(
  now: Date,
  id: string,
  total: number,
  daily: number,
): (EmailBudgetBucket & { retryAt: number | null })[] {
  const midnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
  );
  return [
    // Hourly cleanup must never reset the approved lifetime allowance.
    {
      ledger: 'email_budgets',
      key: `${campaignLifetimePrefix}${id}`,
      limit: total,
      expires: 253402300799000,
      retryAt: null,
    },
    {
      ledger: 'email_budgets',
      key: `campaign-day:${id}:${now.toISOString().slice(0, 10)}`,
      limit: daily,
      expires: midnight + 86400_000,
      retryAt: midnight,
    },
  ];
}

/** Shared opt-in limits are configured by the operator. */
export function configuredCampaignEmailBuckets(env: HostedEnv, now: Date) {
  const {
    EMAIL_CAMPAIGN_ID: id,
    EMAIL_CAMPAIGN_LIMIT: total,
    EMAIL_CAMPAIGN_DAILY_LIMIT: daily,
  } = env;
  if (!id && !total && !daily) return [];
  const validLimit = (value: string | undefined, max: number) =>
    !!value && /^[1-9]\d*$/.test(value) && Number(value) <= max;
  if (
    !id ||
    !/^[a-z0-9-]{1,64}$/.test(id) ||
    !validLimit(total, 25_000) ||
    !validLimit(daily, 10_000)
  )
    return null;
  return campaignEmailBuckets(now, id, Number(total), Number(daily));
}

export async function reserveEmailBudgets(
  db: D1Database,
  buckets: readonly EmailBudgetBucket[],
): Promise<boolean> {
  const [first, ...rest] = buckets;
  if (!first) return true;
  const available = buckets
    .map(
      ({ ledger }) =>
        `COALESCE((SELECT CASE WHEN typeof(count)='integer' AND count>=0 THEN count+1 ELSE -1 END
      FROM ${ledger} WHERE bucket=?),1) BETWEEN 1 AND ?`,
    )
    .join(' AND ');
  // A denied first write trips the existing NOT NULL counter constraint.
  // D1 rolls the whole batch back, including counters in the other ledger.
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO ${first.ledger}(bucket,count,expires_at) VALUES(?,CASE WHEN ${available} THEN 1 ELSE NULL END,?)
         ON CONFLICT(bucket) DO UPDATE SET count=count+1`,
        )
        .bind(
          first.key,
          ...buckets.flatMap(({ key, limit }) => [key, limit]),
          first.expires,
        ),
      ...rest.map(({ ledger, key, expires }) =>
        db
          .prepare(
            `INSERT INTO ${ledger}(bucket,count,expires_at) VALUES(?,1,?)
           ON CONFLICT(bucket) DO UPDATE SET count=count+1`,
          )
          .bind(key, expires),
      ),
    ]);
    return true;
  } catch (error) {
    if (
      String(error).includes(
        `NOT NULL constraint failed: ${first.ledger}.count`,
      )
    )
      return false;
    throw error;
  }
}

export async function emailBudgetExpiryStatements(
  db: D1Database,
  now = Date.now(),
) {
  const hasSalesLedger = await hasSqliteTable(db, 'sales_email_budgets');
  return emailBudgetLedgers
    .filter((ledger) => ledger === 'email_budgets' || hasSalesLedger)
    .map((ledger) =>
      db
        .prepare(
          `DELETE FROM ${ledger} WHERE expires_at<? AND bucket NOT GLOB ?`,
        )
        .bind(now, campaignLifetimePrefix + '*'),
    );
}
