export type RegistryReply = {
  status: 'found' | 'notFound' | 'unavailable' | 'unsupported';
  source?: 'WHOIS' | 'RDAP';
  row: { domain: string; expirationDate?: string };
};

// An unexpected, ambiguous or past date must never remove a holding from
// Owned. Leave manual corrections in the full registration editor.
export function suggestedExpiry(
  domain: string,
  result: RegistryReply,
  today: string,
) {
  const date = result.row?.expirationDate;
  if (
    result.status !== 'found' ||
    result.row?.domain !== domain ||
    !date ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    date < today ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    return;
  return { date, source: result.source ?? 'RDAP' };
}
