import { domainKey } from '../../shared/account-key';
import type { BulkJob, DomainTarget } from '../../shared/ipc';

export function withoutRecordedTarget(
  outstanding: readonly DomainTarget[],
  target: DomainTarget,
): readonly DomainTarget[] {
  const key = domainKey(target);
  const index = outstanding.findIndex(
    (candidate) => domainKey(candidate) === key,
  );
  return index < 0
    ? outstanding
    : [...outstanding.slice(0, index), ...outstanding.slice(index + 1)];
}

/** A legacy response can retain known targets. An unknown job lists no rows. */
export function withKnownBulkTargets(
  job: BulkJob,
  fallback?: readonly DomainTarget[],
  recorded = 0,
): BulkJob {
  if (job.status !== 'running' || job.outstandingTargets || !fallback)
    return job;
  let outstandingTargets = fallback;
  for (const result of job.results.slice(recorded)) {
    outstandingTargets = withoutRecordedTarget(
      outstandingTargets,
      result.target,
    );
  }
  return { ...job, outstandingTargets };
}

export function projectMutating(
  singleMutations: Record<string, number>,
  bulk: BulkJob | null,
): Record<string, boolean> {
  const mutating: Record<string, boolean> = {};
  for (const key of Object.keys(singleMutations)) mutating[key] = true;
  if (bulk?.status === 'running') {
    for (const target of bulk.outstandingTargets ?? [])
      mutating[domainKey(target)] = true;
  }
  return mutating;
}

export function countSingleMutation(
  state: { singleMutations: Record<string, number>; bulk: BulkJob | null },
  key: string,
  delta: 1 | -1,
) {
  const singleMutations = { ...state.singleMutations };
  const count = (singleMutations[key] ?? 0) + delta;
  if (count > 0) singleMutations[key] = count;
  else delete singleMutations[key];
  return {
    singleMutations,
    mutating: projectMutating(singleMutations, state.bulk),
  };
}
