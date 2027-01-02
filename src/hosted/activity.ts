import { noIndexListingDomains } from './listing-discovery-policy';
const dayMs = 86400000;
const methods = new Map([
  ['getAppInfo', 'open'],
  ['importDomains', 'import'],
  ['connectRegistrarAccount', 'registrar'],
  ['setPurchase', 'record'],
  ['setSale', 'record'],
  ['setNotes', 'record'],
]);
export function activityAction(method: string, status: number) {
  if (status >= 200 && status < 300) return methods.get(method);
  if (method === 'importDomains' && status >= 500) return 'import_error';
}

// Keep application operations independent of analytics availability. The
// same promise is awaited when there is no Worker execution context.
export function retainWork<T>(
  ctx: { readonly executionCtx: { waitUntil(task: Promise<unknown>): void } },
  task: Promise<T>,
) {
  try {
    ctx.executionCtx.waitUntil(
      task.then(
        () => undefined,
        () => undefined,
      ),
    );
  } catch {
    /* Local fixtures have no execution context. */
  }
  return task;
}
export async function observeActivity(
  ctx: {
    readonly executionCtx: { waitUntil(task: Promise<unknown>): void };
    env: HostedEnv;
  },
  userId: string,
  action: string,
) {
  const work = recordActivity(ctx.env, userId, action).catch(() =>
    console.warn('Activity observation unavailable'),
  );
  try {
    ctx.executionCtx.waitUntil(work);
  } catch {
    await work;
  }
}
export async function recordActivity(
  env: HostedEnv,
  userId: string,
  action: string,
  now = Date.now(),
) {
  const day = Math.floor(now / dayMs);
  const db = env.CONTROL_DB;
  const statements = [
    db
      .prepare(
        `INSERT INTO portfolio_activity(user_id,day,action)
    SELECT u.id,?,? FROM users u JOIN workspaces w ON w.id=u.workspace_id
    WHERE u.id=? AND w.enabled=1 AND u.id NOT IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM production_import_qa_runs q WHERE q.workspace_id=w.id)
    ON CONFLICT(user_id,day,action) DO UPDATE SET hits=hits+1`,
      )
      .bind(day, action, userId, env.ADMIN_USER_IDS ?? '[]'),
  ];
  if (
    env.OPS_TELEGRAM_QUEUE &&
    (action === 'setup_error' || action === 'import_error')
  ) {
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO ops_telegram_events(id,kind,user_id,detail,at)
      SELECT 'portfolio:'||action||':'||day||':'||user_id,'portfolio',user_id,?,?
      FROM portfolio_activity WHERE user_id=? AND day=? AND action=?
      AND EXISTS(SELECT 1 FROM ops_telegram_settings WHERE id=1)`,
        )
        .bind(
          action === 'setup_error'
            ? 'Portfolio setup returned a server error. Check import recovery.'
            : 'Import returned a server error. Check the saved rows before retrying.',
          now,
          userId,
          day,
          action,
        ),
    );
  }
  await db.batch(statements);
}

export async function activityReport(env: HostedEnv, now = Date.now()) {
  const today = Math.floor(now / dayMs);
  const db = env.CONTROL_DB;
  const enabled = `WITH eligible AS (
 SELECT u.id,u.workspace_id,CAST(u.created_at / 86400000 AS INTEGER) joined,
 p.workspace_id IS NOT NULL AND p.activated_at IS NULL waiting,
 EXISTS(SELECT 1 FROM ops_telegram_events e WHERE e.user_id=u.id AND e.kind='domains') observed
 FROM users u JOIN workspaces w ON w.id=u.workspace_id
 LEFT JOIN pending_workspaces p ON p.workspace_id=w.id
 WHERE w.enabled=1 AND u.id NOT IN (SELECT value FROM json_each(?1))
 AND NOT EXISTS(SELECT 1 FROM production_import_qa_runs q WHERE q.workspace_id=w.id)
 ), active AS (
 SELECT DISTINCT user_id,day FROM portfolio_activity WHERE day BETWEEN ?2-60 AND ?2 AND action IN ('open','import','registrar','record')
 )`;
  const read = (sql: string) =>
    db.prepare(enabled + sql).bind(env.ADMIN_USER_IDS ?? '[]', today);
  const [cohorts, retention, actions, ops, market, locations] = await db.batch<
    Record<string, number | string | null>
  >([
    read(`SELECT count(*) accounts, coalesce(sum(waiting),0) waiting,
 count(*) FILTER(WHERE joined>=?2-6) signups, count(*) FILTER(WHERE joined BETWEEN ?2-13 AND ?2-7) previous,
 count(*) FILTER(WHERE joined>=?2-6 AND NOT waiting) provisioned,
 count(*) FILTER(WHERE joined>=?2-6 AND observed) firsts,
 count(*) FILTER(WHERE id IN (SELECT user_id FROM ops_telegram_domain_watch) AND workspace_id IN (SELECT workspace_id FROM pending_workspaces WHERE reason='import' AND activated_at IS NOT NULL AND activated_at<unixepoch()*1000-3600000)) unconfirmed,
 count(*) FILTER(WHERE observed AND joined>=?2-6 AND id NOT IN(SELECT user_id FROM active WHERE day>=?2-6)) untracked,
 count(*) FILTER(WHERE id IN (SELECT user_id FROM active WHERE day=?2)) daily,
 count(*) FILTER(WHERE id IN (SELECT user_id FROM active WHERE day>=?2-6)) weekly,
 count(*) FILTER(WHERE id IN (SELECT user_id FROM active WHERE day>=?2-29)) monthly,
 count(*) FILTER(WHERE id IN (SELECT user_id FROM active WHERE day BETWEEN ?2-13 AND ?2-7)) prior,
 count(*) FILTER(WHERE id IN (SELECT user_id FROM active WHERE day BETWEEN ?2-13 AND ?2-7) AND id IN (SELECT user_id FROM active WHERE day>=?2-6)) returning_users
 FROM eligible`),
    read(`, ages(n) AS (VALUES(1),(7),(30)) SELECT n,count(id) eligible,count(a.user_id) returned FROM ages
 LEFT JOIN eligible e ON joined+n BETWEEN ?2-30 AND ?2-1 AND joined>=(SELECT CAST(started/86400000 AS INTEGER)+1 FROM activity_coverage)
 LEFT JOIN active a ON a.user_id=e.id AND a.day=joined+n GROUP BY n ORDER BY n`),
    read(
      `SELECT action,count(distinct user_id) users,sum(hits) hits FROM portfolio_activity JOIN eligible ON id=user_id WHERE day BETWEEN ?2-6 AND ?2 GROUP BY action ORDER BY action`,
    ),
    db.prepare(`SELECT (SELECT started FROM activity_coverage) started,
 count(*) fleet,count(*) FILTER(WHERE c.checked_at>unixepoch()*1000-600000 AND c.errors=0) healthy,
 count(*) FILTER(WHERE d.updated_at>unixepoch()*1000-360000) dispatch,
 sum(json_extract(c.probe_json,'$.inventory.enabled')) connections,
 sum(json_extract(c.probe_json,'$.inventory.overdue')) overdue,
 sum(json_extract(c.probe_json,'$.inventory.failing')) failing,
 (SELECT count(*) FROM renewal_pricing_checks WHERE outcome='unsupported') unsupported,
 (SELECT count(*) FROM renewal_pricing_checks WHERE failed>0) failed,
 (SELECT count(*) FROM ops_telegram_events WHERE delivered IS NULL AND due<unixepoch()*1000-600000) backlog,
 (SELECT total FROM managed_domain_total WHERE observed_at>unixepoch()*1000-3600000) domains,
 (SELECT count(*) FROM public_domain_routes WHERE state='active') listings,
 (SELECT count(*) FROM public_domain_routes r JOIN agent_catalog_index i USING(domain) WHERE r.state='active' AND r.revision=i.revision AND i.ready=1) AS indexed,
 (SELECT count(*) FROM sales_hostnames WHERE status='active' AND ssl_status='active') hosts,
 (SELECT count(*) FROM production_import_qa_runs WHERE state!='complete') qa,
 (SELECT count(*) FROM notification_attempts WHERE state IN ('unknown','sending') AND updated_at<unixepoch()*1000-600000) delayed
 FROM users u JOIN workspaces w ON w.id=u.workspace_id LEFT JOIN sync_monitor_checks c ON c.workspace_id=w.id
 LEFT JOIN sales_dispatch_checkpoints d ON d.workspace_id=w.id WHERE w.enabled=1 AND NOT EXISTS(SELECT 1 FROM pending_workspaces p WHERE p.workspace_id=w.id AND p.activated_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM production_import_qa_runs q WHERE q.workspace_id=w.id)`),
    db
      .prepare(
        `SELECT event, CASE WHEN source LIKE '%ReleaseQA%' OR source LIKE '%node%' OR source LIKE '%curl%' OR source LIKE '%python%' THEN 'Tooling'
 WHEN source LIKE '%Mozilla%' THEN 'Browser label' WHEN source LIKE '%OpenAI%' OR source LIKE '%ChatGPT%' THEN 'AI label' ELSE 'Other' END channel,
 count(distinct CASE WHEN substr(id,1,8)='receipt:' THEN id ELSE substr(id,1,36) END) requests,
 count(*) results,count(distinct domain) names,
 count(distinct CASE WHEN event='query' AND length(trim(query))>0 THEN substr(id,1,36) END) searched FROM agent_catalog_events WHERE occurred_at>=?
 AND domain NOT IN (SELECT value FROM json_each(?)) GROUP BY 1,2 ORDER BY 1,2`,
      )
      .bind(
        (today - 6) * dayMs,
        JSON.stringify(
          noIndexListingDomains(env.PUBLIC_LISTING_NOINDEX_DOMAINS),
        ),
      ),
    read(
      `SELECT CASE WHEN length(detail)=2 THEN detail ELSE 'Unknown' END country,count(*) n FROM eligible u JOIN ops_telegram_events e ON e.user_id=u.id AND e.kind='signup' WHERE joined>=?2-29 GROUP BY 1 ORDER BY 2 DESC LIMIT 12`,
    ),
  ]);
  return {
    counts: cohorts.results[0],
    retention: retention.results,
    actions: actions.results,
    ops: ops.results[0],
    market: market.results,
    locations: locations.results,
  };
}
