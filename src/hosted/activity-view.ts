import { escapeHtml as e } from '../shared/html-escape';
import type { activityReport } from './activity';
export function activityView(
  report: Awaited<ReturnType<typeof activityReport>>,
) {
  const { counts: c, ops: o } = report;
  const cells = (
    rows: Record<string, number | string | null>[],
    names: string[],
  ) =>
    rows.length
      ? '<div class="scroll"><table><thead><tr>' +
        names.map((name) => '<th>' + e(name) + '</th>').join('') +
        '</tr></thead><tbody>' +
        rows
          .map(
            (row) =>
              '<tr>' +
              Object.values(row)
                .map((x) => '<td>' + e(String(x ?? 'Unknown')) + '</td>')
                .join('') +
              '</tr>',
          )
          .join('') +
        '</tbody></table></div>'
      : '<p>No observations yet.</p>';
  const summary = (items: Record<string, unknown>) =>
    '<div class="summary">' +
    Object.entries(items)
      .map(
        ([label, n]) =>
          '<div class="metric"><span>' +
          e(label) +
          '</span><strong>' +
          e(String(n ?? 'Unknown')) +
          '</strong></div>',
      )
      .join('') +
    '</div>';
  return `<h1>Usage and operations</h1><p>UTC days including today. Activity collection began ${new Date(Number(o.started)).toISOString().slice(0, 16).replace('T', ' ')} UTC. Earlier activity is unknown.</p>
 <section class="surface"><h2>Account adoption</h2><p>Enabled accounts excluding configured administrators and registered tests. An app open or successful tracked action counts once per active account. Background revision polling is excluded.</p>
 ${summary({ Accounts: c.accounts, 'Setup not started': c.waiting, 'Signups · 7 days': c.signups, 'Prior 7 days': c.previous, 'Provisioned · new cohort': c.provisioned, 'First domains observed · new cohort': c.firsts, 'Active today': c.daily, 'Active · 7 days': c.weekly, 'Active · 30 days': c.monthly, 'Returned from prior week': c.prior ? c.returning_users + ' / ' + c.prior : 'Unknown' })}
 <p>First-domain observations depend on signup monitoring. ${c.unconfirmed} provisioned import accounts have no confirmed holdings after an hour. ${c.untracked} new accounts have confirmed holdings without a tracked action. Mobile opens and saves were missing before the recovery release. Treat affected activity and return counts as incomplete.</p>
 <h3>Actions · 7 days</h3>${cells(report.actions, ['Action', 'Accounts', 'Requests'])}
 <h3>Return after signup</h3><p>Exact days after signup, measured on completed days in the past month. A zero denominator means the cohort is unavailable.</p>${cells(report.retention, ['Day', 'Eligible accounts', 'Returned'])}
 <h3>Signup locations · 30 days</h3>${cells(report.locations, ['Recorded country', 'Signups'])}</section>
 <section class="surface"><h2>Production health</h2><p>Includes operator portfolios. Registered test portfolios are excluded from fleet counts.</p>
 ${summary({ 'Monitored · 10 min': o.healthy + ' / ' + o.fleet, 'Dispatch · 6 min': o.dispatch + ' / ' + o.fleet, 'Managed names': o.domains, Connections: o.connections, Overdue: o.overdue, Failing: o.failing, 'Portfolios with API gaps': o.unsupported, 'Pricing failures': o.failed, 'Ops overdue': o.backlog, 'Mail delayed': o.delayed, 'Indexed listings': o.indexed + ' / ' + o.listings, 'Active TLS hosts': o.hosts, 'Incomplete tests': o.qa })}</section>
 <section class="surface"><h2>Catalog activity · 7 days</h2><p>Excludes the two documented demonstration listings. Client labels are self-reported and can include automated requests and operator checks. Results count matching listings. Requests can return several results. Empty searches include catalog browsing. These counts do not establish buyer intent.</p>${cells(report.market, ['Event', 'Client', 'Requests with results', 'Results', 'Domains', 'With search text'])}</section>`;
}
