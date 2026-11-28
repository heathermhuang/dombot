import type { DocWriteCheck } from '../storage/doc-store';

export type RequestAdmission = () => Promise<void>;
export type FetchScope = (admit: RequestAdmission) => typeof globalThis.fetch;

export type AdmissionAwareFetch = typeof globalThis.fetch & {
  withAdmission?: FetchScope;
};

export interface DispatchClaim {
  check: DocWriteCheck;
  /** The pinned deadline and any local cancellation, checked again after storage. */
  isLive(): boolean;
}

/** Check persisted ownership in the connection predicate, then recheck time. */
export async function checkDispatchAuthority(
  current: (checks: readonly DocWriteCheck[]) => Promise<boolean>,
  claim?: DispatchClaim,
): Promise<boolean> {
  if (!claim) return current([]);
  return claim.isLive() && (await current([claim.check])) && claim.isLive();
}

/** Bind a permit to this request without putting it in headers or RequestInit. */
export function scopedRequestFetch(
  dispatch: (
    input: RequestInfo | URL,
    init?: RequestInit,
    admit?: RequestAdmission,
  ) => Promise<Response>,
) {
  const fetch: typeof globalThis.fetch = (input, init) => dispatch(input, init);
  return Object.assign(fetch, {
    withAdmission:
      (admit: RequestAdmission): typeof globalThis.fetch =>
      (input, init) =>
        dispatch(input, init, admit),
  });
}

/** Async transports apply the permit after their queues. Plain fetch checks here. */
export function withRequestAdmission(
  send: AdmissionAwareFetch,
  admit: RequestAdmission,
): typeof globalThis.fetch {
  return (
    send.withAdmission?.(admit) ??
    (async (input, init) => {
      await admit();
      init?.signal?.throwIfAborted();
      return send(input, init);
    })
  );
}
