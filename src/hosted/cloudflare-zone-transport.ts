interface ZoneCredentials {
  zoneId: string;
  token: string;
}

/** Hosted zone requests never follow a redirect carrying a control-plane token. */
export function sendCloudflareZoneRequest(
  fetcher: typeof fetch,
  { zoneId, token }: ZoneCredentials,
  path: string,
  method = 'GET',
  json?: { body?: unknown },
): Promise<Response> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (json) headers['Content-Type'] = 'application/json';
  return fetcher(
    `https://api.cloudflare.com/client/v4/zones/${zoneId}${path}`,
    {
      method,
      headers,
      ...(json?.body ? { body: JSON.stringify(json.body) } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    },
  );
}
