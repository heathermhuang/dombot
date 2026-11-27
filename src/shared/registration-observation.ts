import type { RegistrationLookup } from './ipc';

export function hasExactRegistrationEvidence(
  row: RegistrationLookup | null | undefined,
  name: string,
): row is RegistrationLookup {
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
