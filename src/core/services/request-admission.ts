export type RequestAdmission = () => Promise<void>;
export type FetchScope = (admit: RequestAdmission) => typeof globalThis.fetch;

export type AdmissionAwareFetch = typeof globalThis.fetch & {
  withAdmission?: FetchScope;
};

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
