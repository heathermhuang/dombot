export type MarketTransportFailure = 'TIMEOUT' | 'NETWORK';

/** Admission stopped this send before reaching the provider. */
export class MarketRequestInterruptedError extends Error {
  constructor() {
    super('The market connection changed. No further request was sent.');
    this.name = 'MarketRequestInterruptedError';
  }
}

/** Keep the response body within the same transport failure boundary as fetch. */
export async function requestMarketText(
  send: () => Promise<Response>,
  toProviderError: (failure: MarketTransportFailure) => Error,
  {
    preserveHttpErrorStatus = false,
  }: { preserveHttpErrorStatus?: boolean } = {},
): Promise<{ response: Response; text: string }> {
  let response: Response | undefined;
  try {
    response = await send();
    return { response, text: await response.text() };
  } catch (error) {
    if (error instanceof MarketRequestInterruptedError) throw error;
    if (preserveHttpErrorStatus && response && !response.ok)
      return { response, text: '' };
    const timedOut =
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError');
    throw toProviderError(timedOut ? 'TIMEOUT' : 'NETWORK');
  }
}

/** Infrastructure failures eligible for a read retry across market providers. */
export function isTransientMarketStatus(status: number): boolean {
  return status === 0 || status >= 500;
}

export type MarketHttpErrorCode =
  | 'AUTH'
  | 'INVALID'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | `HTTP_${number}`;

/** Common REST status codes. Providers can specialize their ambiguous cases. */
export function marketHttpErrorCode(status: number): MarketHttpErrorCode {
  switch (status) {
    case 400:
      return 'INVALID';
    case 401:
      return 'AUTH';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 429:
      return 'RATE_LIMITED';
    default:
      return `HTTP_${status}`;
  }
}
