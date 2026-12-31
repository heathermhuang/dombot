import type {
  DnsOutcome,
  PortfolioCheckPage,
} from '../shared/portfolio-checks';
import { hasSqliteTable } from '../shared/sqlite-schema';

interface CheckRecord {
  domain: string;
  outcome: string | null;
  checked_at: number | null;
  passed: number | null;
  total: number | null;
  sale_dns: DnsOutcome | null;
  sale_at: number | null;
  dns_status: DnsOutcome | null;
  dns_at: number | null;
}

/** Page over stored checks, including both kinds for the final domain. Reads
 * never start a probe. All joins are scoped to the authenticated workspace. */
export async function portfolioChecks(
  db: D1Database,
  workspace: string,
  after: string,
): Promise<PortfolioCheckPage> {
  if (!(await hasSqliteTable(db, 'readiness_results')))
    throw Error('Readiness storage unavailable');
  const evidence = await hasSqliteTable(db, 'portfolio_check_evidence');
  const rows = await db
    .prepare(
      `WITH names AS (
    SELECT domain FROM readiness_results WHERE workspace_id=?1 AND domain>?2
    ${evidence ? "UNION SELECT domain FROM portfolio_check_evidence WHERE workspace_id=?1 AND domain>?2 AND kind='dns'" : 'GROUP BY domain'}
    ORDER BY domain LIMIT 201
  )
  SELECT n.domain,w.outcome,w.checked_at,s.dns_state AS sale_dns,s.checked_at AS sale_at,
    ${evidence ? 'score.passed,score.total,d.dns_status,d.checked_at AS dns_at' : 'NULL AS passed,NULL AS total,NULL AS dns_status,NULL AS dns_at'}
  FROM names n LEFT JOIN readiness_results w ON w.workspace_id=?1 AND w.domain=n.domain AND w.goal='website'
  LEFT JOIN readiness_results s ON s.workspace_id=?1 AND s.domain=n.domain AND s.goal='sale'
  ${
    evidence
      ? `LEFT JOIN portfolio_check_evidence score ON score.workspace_id=?1 AND score.domain=n.domain AND score.kind='website'
    AND score.checked_at=w.checked_at AND score.fingerprint=w.fingerprint
  LEFT JOIN portfolio_check_evidence d ON d.workspace_id=?1 AND d.domain=n.domain AND d.kind='dns' AND (d.fingerprint IS NULL OR EXISTS(SELECT 1 FROM public_domain_routes live WHERE live.domain=n.domain AND live.workspace_id=?1 AND live.revision=d.fingerprint AND live.state='active'))`
      : ''
  }
  ORDER BY n.domain`,
    )
    .bind(workspace, after)
    .all<CheckRecord>();
  const items = rows.results.slice(0, 200).map((r) => {
    const fromDns =
      r.dns_status !== null &&
      (!r.sale_dns || (r.dns_at ?? 0) > (r.sale_at ?? 0));
    const outcome = fromDns ? r.dns_status : r.sale_dns;
    return {
      domain: r.domain,
      website:
        r.outcome && r.checked_at !== null
          ? {
              outcome: r.outcome,
              checkedAt: r.checked_at,
              passed: r.passed,
              total: r.total,
            }
          : null,
      dns: outcome
        ? { outcome, checkedAt: (fromDns ? r.dns_at : r.sale_at)! }
        : null,
    };
  });
  return {
    items,
    next: rows.results.length > 200 ? items[items.length - 1].domain : null,
  };
}
