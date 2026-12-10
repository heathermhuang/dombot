import type {
  DomainPresence,
  PresencePage,
} from '../shared/publishing-presence';
import { hasSqliteTable } from '../shared/sqlite-schema';
import { PROOF_HEADER, signGatewayRequest } from '../shared/gateway-proof';
import { workspaceFor, workspaceKey, workspaceService } from './workspaces';
import {
  handoffVerified,
  messages,
  observeSale,
  observeWebsite,
  suppressedSaleObservation,
  type Goal,
  type Observation,
  type Outcome,
} from './readiness-observation';
import { Accounts } from './accounts';
import { agentCatalogEnabled } from './agent-catalog';

export async function domainPresence(
  env: HostedEnv,
  workspace: string,
  owner: string,
  domain: string,
): Promise<DomainPresence | null> {
  const service = await workspaceFor(env, workspace);
  if (!service) throw Error('Portfolio unavailable');
  const request = new Request(
    new URL(
      '/publishing/presence/' + encodeURIComponent(domain),
      env.CANONICAL_ORIGIN,
    ),
    { signal: AbortSignal.timeout(5000) },
  );
  request.headers.set(
    PROOF_HEADER,
    await signGatewayRequest(
      await workspaceKey(env, workspace),
      workspace,
      owner,
      request,
    ),
  );
  const response = await workspaceService(env, service.binding).fetch(request);
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('Portfolio unavailable');
  }
  const presence = await response.json<PresencePage>();
  return presence.items.find((row) => row.domain === domain) ?? null;
}
export interface Monitor {
  workspace_id: string;
  domain: string;
  goal: Goal;
  revision: string | null;
  baseline: string;
  generation: string;
  candidate: string | null;
  failures: number;
  notice: Outcome | null;
  digest: number;
  next_check_at: number;
  keep_restriction: number;
  sitemap_urls: string | null;
}
// Withdrawal, control loss, and opt-out revoke the generation while public probes run.
export async function checkGeneration(db: D1Database, key: string[]) {
  await db
    .prepare(
      'INSERT INTO readiness_check_generations(workspace_id,domain,goal,generation) VALUES(?,?,?,?) ON CONFLICT DO NOTHING',
    )
    .bind(...key, crypto.randomUUID())
    .run();
  return db
    .prepare(
      'SELECT generation FROM readiness_check_generations WHERE workspace_id=? AND domain=? AND goal=?',
    )
    .bind(...key)
    .first<string>('generation');
}
export function guardCheck(db: D1Database, key: string[], generation: string) {
  return db
    .prepare(
      `INSERT INTO readiness_check_generations(workspace_id,domain,goal,generation,current_check)
 SELECT ?1,?2,?3,?4,EXISTS(SELECT 1 FROM readiness_check_generations WHERE workspace_id=?1 AND domain=?2 AND goal=?3 AND generation=?4)
 ON CONFLICT(workspace_id,domain,goal) DO NOTHING`,
    )
    .bind(...key, generation);
}
export async function websiteScoreStatements(
  db: D1Database,
  w: string,
  domain: string,
  r: Observation,
) {
  if (!r.score || !(await hasSqliteTable(db, 'portfolio_check_evidence')))
    return [];
  return [
    db
      .prepare(
        `INSERT INTO portfolio_check_evidence(workspace_id,domain,kind,checked_at,fingerprint,passed,total)
    SELECT ?1,?2,'website',?3,?4,?5,?6 WHERE EXISTS(SELECT 1 FROM readiness_results WHERE workspace_id=?1 AND domain=?2 AND goal='website' AND checked_at=?3 AND fingerprint=?4)
    ON CONFLICT(workspace_id,domain,kind) DO UPDATE SET checked_at=excluded.checked_at,fingerprint=excluded.fingerprint,passed=excluded.passed,total=excluded.total`,
      )
      .bind(
        w,
        domain,
        r.checkedAt,
        r.fingerprint,
        r.score.passed,
        r.score.total,
      ),
  ];
}

export function saveResult(
  db: D1Database,
  workspace: string,
  domain: string,
  r: Observation,
  draft: string | null,
  claim: string | null = null,
) {
  return db
    .prepare(
      `INSERT INTO readiness_results(workspace_id,domain,goal,revision,outcome,checked_at,fingerprint,dns_state,route_type,website_check,draft_revision)
 SELECT ?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11 WHERE ?12 IS NULL OR EXISTS(SELECT 1 FROM readiness_monitors WHERE workspace_id=?1 AND domain=?2 AND goal=?3 AND generation=?12) ON CONFLICT(workspace_id,domain,goal) DO UPDATE SET
 revision=excluded.revision,outcome=excluded.outcome,checked_at=excluded.checked_at,fingerprint=excluded.fingerprint,dns_state=excluded.dns_state,
 route_type=excluded.route_type,website_check=excluded.website_check,draft_revision=excluded.draft_revision WHERE excluded.checked_at>=readiness_results.checked_at`,
    )
    .bind(
      workspace,
      domain,
      r.goal,
      r.revision,
      r.outcome,
      r.checkedAt,
      r.fingerprint,
      r.dnsState,
      r.routeType,
      r.websiteCheck,
      draft,
      claim,
    );
}
export function start(
  db: D1Database,
  w: string,
  d: string,
  path: string,
  at: number,
) {
  return db
    .prepare(
      'INSERT OR IGNORE INTO readiness_milestones(workspace_id,domain,path,started_at) VALUES(?,?,?,?)',
    )
    .bind(w, d, path, at);
}
export function finish(
  db: D1Database,
  w: string,
  d: string,
  path: string,
  r: Observation,
) {
  return db
    .prepare(
      'UPDATE readiness_milestones SET verified_at=?,route_type=? WHERE workspace_id=? AND domain=? AND path=? AND verified_at IS NULL AND started_at<=?',
    )
    .bind(r.checkedAt, r.routeType, w, d, path, r.checkedAt);
}
function saleEntry(
  db: D1Database,
  w: string,
  path: 'sale' | 'verified-before-start',
  at: number,
) {
  return db
    .prepare(
      `INSERT INTO readiness_milestones(workspace_id,domain,path,started_at)
 SELECT ?1,'',?2,?3 WHERE NOT EXISTS(SELECT 1 FROM readiness_milestones WHERE workspace_id=?1 AND domain='' AND path IN ('sale','verified-before-start'))`,
    )
    .bind(w, path, at);
}
export async function startSaleSetup(db: D1Database, w: string, at: number) {
  const result = await saleEntry(db, w, 'sale', at).run();
  return result.meta.changes ? at : null;
}
export async function recordSale(
  env: HostedEnv,
  w: string,
  d: string,
  r: Observation,
  draft: string | null,
  entryStartedAt: number | null,
  matched: boolean,
  generation: string,
) {
  const db = env.CONTROL_DB,
    work = [
      guardCheck(db, [w, d, 'sale'], generation),
      saveResult(db, w, d, r, draft),
    ];
  if (handoffVerified(r.outcome)) {
    if (entryStartedAt !== null)
      work.push(
        db
          .prepare(
            "UPDATE readiness_milestones SET path='verified-before-start' WHERE workspace_id=? AND domain='' AND path='sale' AND started_at=? AND verified_at IS NULL",
          )
          .bind(w, entryStartedAt),
      );
    work.push(
      saleEntry(db, w, 'verified-before-start', r.checkedAt),
      finish(db, w, '', 'sale', r),
    );
  }
  if (matched)
    for (const path of ['dns-manual', 'dns-cloudflare', 'dns-dynadot'])
      work.push(finish(db, w, d, path, r));
  await db.batch(work);
}
class ReadinessBudgetExhausted extends Error {}
export async function refreshReadinessMonitors(env: HostedEnv) {
  const db = env.CONTROL_DB;
  if (
    env.READINESS_MONITORING_ENABLED !== 'true' ||
    !agentCatalogEnabled(env) ||
    !(await hasSqliteTable(db, 'readiness_monitors'))
  )
    return;
  const now = Date.now();
  const admit = async (provider: string) => {
    if (
      !(await new Accounts(db, env.AUTH_PEPPER).rateLimit(
        'scheduled-readiness:' + provider,
        8,
      ))
    )
      throw new ReadinessBudgetExhausted();
  };
  // At most one domain per portfolio and two per scheduler run. Both public
  // resolver and website checks share the same bound, including retries.
  const due = await db
    .prepare(
      `SELECT m.*,u.id AS owner,r.sitemap_urls FROM readiness_monitors m LEFT JOIN readiness_results r USING(workspace_id,domain,goal)
 JOIN workspaces w ON w.id=m.workspace_id AND w.enabled=1
 JOIN users u ON u.workspace_id=w.id
 WHERE next_check_at<=? AND NOT EXISTS(SELECT 1 FROM closure_requests c WHERE c.workspace_id=w.id)
 AND NOT EXISTS(SELECT 1 FROM readiness_monitors earlier WHERE earlier.workspace_id=m.workspace_id
 AND (earlier.next_check_at,earlier.domain,earlier.goal)<(m.next_check_at,m.domain,m.goal))
 ORDER BY next_check_at LIMIT 2`,
    )
    .bind(now)
    .all<Monitor & { owner: string }>();
  for (const m of due.results) {
    const key = [m.workspace_id, m.domain, m.goal],
      claim = crypto.randomUUID();
    const claimed = await db
      .prepare(
        'UPDATE readiness_monitors SET generation=?,next_check_at=? WHERE workspace_id=? AND domain=? AND goal=? AND generation=? AND next_check_at<=?',
      )
      .bind(claim, now + 900000, ...key, m.generation, now)
      .run();
    if (!claimed.meta.changes) continue;
    let result: Observation | undefined,
      draft: string | null = null;
    try {
      const presence = await domainPresence(
        env,
        m.workspace_id,
        m.owner,
        m.domain,
      );
      if (presence?.sales.state === 'unknown' && m.goal === 'sale')
        throw Error('Sale state unavailable');
      if (
        !presence ||
        (m.goal === 'sale' &&
          (presence.sales.state !== 'known' ||
            !presence.sales.value.publishedRevision ||
            ['paused', 'sold', 'control-lost'].includes(
              presence.sales.value.suppression ?? '',
            )))
      ) {
        await db
          .prepare(
            'DELETE FROM readiness_monitors WHERE workspace_id=? AND domain=? AND goal=? AND generation=?',
          )
          .bind(...key, claim)
          .run();
        continue;
      }
      draft =
        presence.sales.state === 'known'
          ? presence.sales.value.draftRevision
          : null;
      await admit('public-resolver');
      result =
        m.goal === 'sale' &&
        presence.sales.state === 'known' &&
        !presence.sales.value.actionable
          ? suppressedSaleObservation(
              presence.sales.value.publishedRevision!,
              !!presence.sales.value.sourceTermsExpired,
            )
          : m.goal === 'sale'
            ? (
                await observeSale(
                  env,
                  m.workspace_id,
                  m.domain,
                  fetch,
                  undefined,
                  admit,
                )
              ).result
            : (
                await observeWebsite(
                  m.domain,
                  !!m.keep_restriction,
                  fetch,
                  m.sitemap_urls,
                )
              ).result;
    } catch (error) {
      if (error instanceof ReadinessBudgetExhausted) continue;
      /* A failed source must be confirmed on a subsequent run. */
    }
    const changed = result?.fingerprint !== m.baseline;
    const issue = changed ? (result?.fingerprint ?? 'unavailable') : null;
    const repeats =
      issue && issue === m.candidate ? m.failures + 1 : issue ? 1 : 0;
    const notice = repeats >= 2 ? (result?.outcome ?? 'unknown') : null;
    // The generation also guards opt-out/re-enrollment while probes are in flight.
    const checkpoint = db
      .prepare(
        `UPDATE readiness_monitors SET candidate=?,failures=?,notice=?,next_check_at=?
   WHERE workspace_id=? AND domain=? AND goal=? AND generation=?`,
      )
      .bind(
        issue,
        repeats,
        notice,
        now +
          (repeats === 1
            ? 900000
            : repeats > 1
              ? Math.min(86400000, 3600000 * repeats)
              : 86400000),
        ...key,
        claim,
      );
    await db.batch(
      result && (!changed || repeats >= 2)
        ? [
            checkpoint,
            saveResult(db, m.workspace_id, m.domain, result, draft, claim),
            ...(await websiteScoreStatements(
              db,
              m.workspace_id,
              m.domain,
              result,
            )),
          ]
        : [checkpoint],
    );
  }
}
export async function trackDnsResponse(
  env: HostedEnv,
  w: string,
  response: Response,
) {
  if (
    !agentCatalogEnabled(env) ||
    !(await hasSqliteTable(env.CONTROL_DB, 'readiness_milestones'))
  )
    return;
  const status =
    await response.json<import('../shared/for-sale-dns').SaleDnsStatus>();
  if (!status.record) return;
  const { domain } = status.record,
    db = env.CONTROL_DB,
    time = Date.now();
  const work = [];
  if (
    status.evidence &&
    status.listingRevision &&
    (await hasSqliteTable(db, 'portfolio_check_evidence'))
  ) {
    const checkedAt = Date.parse(status.evidence.checkedAt);
    const outcome =
      status.state === 'verified'
        ? 'verified'
        : status.state === 'multiple' ||
            status.state === 'conflict' ||
            status.state === 'review'
          ? 'conflict'
          : status.state === 'unavailable'
            ? 'unknown'
            : status.state;
    if (Number.isFinite(checkedAt) && outcome !== 'ineligible')
      work.push(
        db
          .prepare(
            `INSERT INTO portfolio_check_evidence(workspace_id,domain,kind,checked_at,dns_status,fingerprint)
      SELECT ?1,?2,'dns',?3,?4,?5 WHERE EXISTS(SELECT 1 FROM public_domain_routes WHERE workspace_id=?1 AND domain=?2 AND state='active' AND revision=?5)
      ON CONFLICT(workspace_id,domain,kind) DO UPDATE SET checked_at=excluded.checked_at,dns_status=excluded.dns_status,fingerprint=excluded.fingerprint WHERE excluded.checked_at>=portfolio_check_evidence.checked_at`,
          )
          .bind(w, domain, checkedAt, outcome, status.listingRevision),
      );
  }
  if (status.attemptedProvider)
    work.push(start(db, w, domain, 'dns-' + status.attemptedProvider, time));
  if (status.state === 'verified' || status.state === 'multiple')
    work.push(
      db
        .prepare(
          "UPDATE readiness_milestones SET verified_at=? WHERE workspace_id=? AND domain=? AND path IN ('dns-manual','dns-cloudflare','dns-dynadot') AND verified_at IS NULL",
        )
        .bind(time, w, domain),
    );
  if (work.length) await db.batch(work);
}
export function noticeLabel(outcome: Outcome) {
  return outcome === 'verified'
    ? 'The public evidence changed. Review the current result.'
    : messages[outcome];
}

export async function invalidateReadinessListing(
  env: HostedEnv,
  w: string,
  listing: string,
) {
  const db = env.CONTROL_DB;
  if (!(await hasSqliteTable(db, 'readiness_results'))) return;
  const condition =
    " WHERE workspace_id=?1 AND goal='sale' AND domain IN(SELECT domain FROM public_domain_routes WHERE workspace_id=?1 AND listing_id=?2)";
  const deletes = [
    db.prepare('DELETE FROM readiness_results' + condition).bind(w, listing),
    db.prepare('DELETE FROM readiness_monitors' + condition).bind(w, listing),
  ];
  if (await hasSqliteTable(db, 'readiness_check_generations'))
    deletes.push(
      db
        .prepare('DELETE FROM readiness_check_generations' + condition)
        .bind(w, listing),
    );
  await db.batch(deletes);
}
