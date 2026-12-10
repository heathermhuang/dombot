export const dnsLabels = {
  verified: 'Matches listing',
  published: 'Record found',
  missing: 'No record',
  conflict: 'Review record',
  invalid: 'Invalid record',
  pending: 'Waiting for DNS',
  unknown: 'Inconclusive',
} as const;
export type DnsOutcome = keyof typeof dnsLabels;

export interface PortfolioCheckRow {
  domain: string;
  website: {
    outcome: string;
    checkedAt: number;
    passed: number | null;
    total: number | null;
  } | null;
  dns: { outcome: DnsOutcome; checkedAt: number } | null;
}
export interface PortfolioCheckPage {
  items: PortfolioCheckRow[];
  next: string | null;
}
export function websiteStatus(row?: PortfolioCheckRow) {
  if (!row?.website) return 'Not checked';
  switch (row.website.outcome) {
    case 'verified':
      return 'Ready';
    case 'website-fix':
      return 'Needs attention';
    default:
      return 'Inconclusive';
  }
}
export function websiteScore(row?: PortfolioCheckRow) {
  const web = row?.website;
  return web && web.passed !== null && web.total !== null && web.total > 0
    ? web.passed + '/' + web.total
    : null;
}
export function dnsStatus(row?: PortfolioCheckRow) {
  return row?.dns
    ? (dnsLabels[row.dns.outcome] ?? 'Inconclusive')
    : 'Not checked';
}
