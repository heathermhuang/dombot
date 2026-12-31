/** Porkbun accepts an exact USD cost in pennies. Restrict its registry-minimum
 * renewal to the supported one-year .com term. Keep the connection's scoped
 * transport under this check so every request still checks credential state. */
export function cappedRenewalFetch(
  send: typeof fetch | undefined,
  domain: string,
  maxPriceMinor: number,
): typeof fetch {
  const base = 'https://api.porkbun.com/api/json/v3';
  let submitted = false;
  return async (input, init) => {
    const url = String(input);
    if (!send || submitted || init?.method !== 'POST')
      throw new Error('Renewal transport unavailable');
    // workerd supports manual redirects. Inspect the single response so
    // neither the quote nor the charge can redirect the credential payload.
    const singleHop = async () => {
      const response = await send(input, { ...init, redirect: 'manual' });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        throw new Error('Unexpected renewal redirect');
      }
      return response;
    };
    if (url === base + '/pricing/get') return singleHop();
    if (
      url !== base + '/domain/renew/' + domain ||
      typeof init.body !== 'string'
    )
      throw new Error('Unexpected renewal request');
    const cost = JSON.parse(init.body)?.cost;
    if (
      !Number.isSafeInteger(cost) ||
      cost <= 0 ||
      !Number.isSafeInteger(maxPriceMinor) ||
      cost > maxPriceMinor
    )
      throw new Error('Renewal exceeds the approved USD maximum');
    submitted = true;
    return singleHop();
  };
}
