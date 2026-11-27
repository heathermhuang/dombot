import type { RegistrationLookup } from './ipc';

export function hasExactRegistrationEvidence(
  row: RegistrationLookup | null | undefined,
  name: string,
): row is RegistrationLookup & { domainName: string; rdapUrl: string } {
  return row?.domainName === name && Boolean(row.rdapUrl);
}

/** Compare observation times, with direct evidence winning a tie. */
export function preferRegistrationObservation(
  name: string,
  current: RegistrationLookup | null | undefined,
  incoming: RegistrationLookup,
): RegistrationLookup {
  if (!current) return incoming;
  const previous = Date.parse(current.checkedAt);
  const observed = Date.parse(incoming.checkedAt);
  if (!Number.isFinite(previous)) return incoming;
  if (!Number.isFinite(observed) || previous > observed) return current;
  if (
    previous === observed &&
    hasExactRegistrationEvidence(current, name) &&
    !hasExactRegistrationEvidence(incoming, name)
  )
    return current;
  return incoming;
}

/** Whether the observation can be reused without another lookup. */
export function isFreshRegistrationObservation(
  checkedAt: string,
  now = Date.now(),
): boolean {
  const observed = Date.parse(checkedAt);
  return Number.isFinite(observed) && now - observed < 86_400_000;
}
