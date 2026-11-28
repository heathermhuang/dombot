import { domainKey } from '../../shared/account-key';
import type { BulkJob, DomainOpResult, DomainTarget } from '../../shared/ipc';

function withoutRecordedTarget(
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

/** Fold a read into the view only if it has not been overtaken by events. */
export function acceptsBulkSnapshot(
  observed: BulkJob | null,
  current: BulkJob | null,
  incoming: BulkJob | null,
): boolean {
  if (!current || !incoming || current.id !== incoming.id)
    return current === observed;
  return (
    incoming.results.length >= current.results.length &&
    (current.status === 'running' || incoming.status !== 'running')
  );
}

export function appendBulkResult(
  job: BulkJob,
  result: DomainOpResult,
): BulkJob {
  const counts = { ...job.counts };
  counts[result.status] = (counts[result.status] ?? 0) + 1;
  return {
    ...job,
    results: [...job.results, result],
    counts,
    ...(job.outstandingTargets && {
      outstandingTargets: withoutRecordedTarget(
        job.outstandingTargets,
        result.target,
      ),
    }),
  };
}
