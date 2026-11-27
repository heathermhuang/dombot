export type MarketTransportFailure = 'TIMEOUT' | 'NETWORK';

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
    if (preserveHttpErrorStatus && response && !response.ok)
      return { response, text: '' };
    const timedOut =
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError');
    throw toProviderError(timedOut ? 'TIMEOUT' : 'NETWORK');
  }
}
