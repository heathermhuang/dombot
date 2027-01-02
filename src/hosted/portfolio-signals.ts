import { noIndexListingDomains } from './listing-discovery-policy';
// One bounded comparison per completed UTC week. Small samples and raw
// catalog requests alone are insufficient evidence of a demand incident.
const day = 86400000;
export function declines(
  rows: {
    week: number;
    signups: number;
    activated: number;
    publishers: number;
  }[],
) {
  const current = rows.find((r) => r.week === 0),
    prior = rows.find((r) => r.week === 1);
  if (!prior) return [];
  const alerts: string[] = [];
  if (prior.signups >= 10 && (current?.signups ?? 0) * 2 <= prior.signups)
    alerts.push('Signups fell by at least half');
  if (
    prior.signups >= 10 &&
    current &&
    current.signups >= 10 &&
    prior.activated >= 4 &&
    current.activated * prior.signups * 2 <= prior.activated * current.signups
  )
    alerts.push(
      'First-domain conversion within 48 hours fell by at least half',
    );
  if (
    prior.publishers >= 4 &&
    (current?.publishers ?? 0) * 2 <= prior.publishers
  )
    alerts.push(
      'Publishers with recorded buyer handoffs fell by at least half',
    );
  return alerts;
}
export async function checkPortfolioSignals(env: HostedEnv, now: number) {
  if (
    !env.OPS_TELEGRAM_QUEUE ||
    new Date(now).getUTCDay() !== 1 ||
    new Date(now).getUTCHours() !== 0
  )
    return;
  // Give both signup cohorts two days to complete the same observation period.
  const end = Math.floor(now / day) * day - 2 * day;
  const db = env.CONTROL_DB;
  const { results } = await db
    .prepare(
      `WITH eligible AS (
 SELECT u.id,u.workspace_id,u.created_at FROM users u JOIN workspaces w ON w.id=u.workspace_id
 WHERE w.enabled=1 AND u.id NOT IN (SELECT value FROM json_each(?1))
 AND NOT EXISTS(SELECT 1 FROM production_import_qa_runs q WHERE q.workspace_id=w.id)
 ), periods(week,lo,hi) AS (VALUES(0,?2-604800000,?2),(1,?2-1209600000,?2-604800000))
 SELECT week,count(u.id) signups,
 count(*) FILTER(WHERE EXISTS(SELECT 1 FROM ops_telegram_events d WHERE d.user_id=u.id AND d.kind='domains' AND d.at<u.created_at+172800000)) activated,
 (SELECT count(distinct a.workspace_id) FROM agent_catalog_events a JOIN eligible s ON s.workspace_id=a.workspace_id WHERE a.event IN ('offer','broker','provider') AND a.occurred_at>=lo AND a.occurred_at<hi AND a.domain NOT IN (SELECT value FROM json_each(?3))) publishers
 FROM periods LEFT JOIN eligible u ON u.created_at>=lo AND u.created_at<hi GROUP BY week,lo,hi`,
    )
    .bind(
      env.ADMIN_USER_IDS ?? '[]',
      end,
      JSON.stringify(noIndexListingDomains(env.PUBLIC_LISTING_NOINDEX_DOMAINS)),
    )
    .all<{
      week: number;
      signups: number;
      activated: number;
      publishers: number;
    }>();
  const messages = declines(results);
  if (messages.length)
    await db
      .prepare(
        `INSERT OR IGNORE INTO ops_telegram_events(id,kind,detail,at)
 SELECT ?,'adoption',?,? WHERE EXISTS(SELECT 1 FROM ops_telegram_settings WHERE id=1)`,
      )
      .bind(
        'adoption:' + end,
        messages.join('. ') +
          '. Compare the two weeks ending ' +
          new Date(end - 1).toISOString().slice(0, 10) +
          ' UTC.',
        now,
      )
      .run();
}
