export const DYNADOT_ENDPOINTS = [
  'inventory',
  'account',
  'pricing',
  'other',
] as const;
export type DynadotEndpoint = (typeof DYNADOT_ENDPOINTS)[number];

type DynadotRoute =
  | { endpoint: Exclude<DynadotEndpoint, 'pricing'> }
  | { endpoint: 'pricing'; source: 'classic' | 'bulk' }
  | { endpoint: 'pricing'; source: 'search'; encodedName: string };

export interface DynadotRequest {
  url: URL;
  method: string;
  route: DynadotRoute;
}

/** Identify the effective provider operation before classifying a response. */
export function describeDynadotRequest(
  input: RequestInfo | URL,
  method?: string,
): DynadotRequest {
  const request = input instanceof Request ? input : undefined;
  const url =
    input instanceof URL ? input : new URL(request?.url ?? String(input));
  const effectiveMethod = method ?? request?.method ?? 'GET';
  return {
    url,
    method: effectiveMethod,
    route: readRoute(url, effectiveMethod),
  };
}

function readRoute(url: URL, method: string): DynadotRoute {
  if (method.toUpperCase() !== 'GET') return { endpoint: 'other' };
  switch (url.pathname) {
    case '/restful/v2/domains':
      return { endpoint: 'inventory' };
    case '/restful/v2/accounts/info':
      return { endpoint: 'account' };
    case '/restful/v2/domains/bulk_search':
      return { endpoint: 'pricing', source: 'bulk' };
    case '/api3.json':
      if (
        url.searchParams.get('command') === 'renew' &&
        url.searchParams.get('price_check') === '1'
      )
        return { endpoint: 'pricing', source: 'classic' };
      return { endpoint: 'other' };
  }
  const search = url.pathname.match(
    /^\/restful\/v2\/domains\/([^/]+)\/search$/,
  );
  return search
    ? { endpoint: 'pricing', source: 'search', encodedName: search[1] }
    : { endpoint: 'other' };
}
