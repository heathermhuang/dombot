import { expect, it, vi } from 'vitest';
import { sendCloudflareZoneRequest } from './cloudflare-zone-transport';

it('keeps inspection GETs and JSON mutations on the selected zone with one deadline and no redirects', async () => {
  const fetcher = vi.fn<typeof fetch>();
  const reply = new Response(null, { status: 302 });
  fetcher.mockResolvedValue(reply);
  const timeout = vi.spyOn(AbortSignal, 'timeout');
  const credentials = { zoneId: 'a'.repeat(32), token: 'fixture-token' };
  const endpoint = `https://api.cloudflare.com/client/v4/zones/${credentials.zoneId}`;
  try {
    expect(
      await sendCloudflareZoneRequest(
        fetcher,
        credentials,
        '/custom_hostnames?per_page=1',
      ),
    ).toBe(reply);
    expect(
      await sendCloudflareZoneRequest(
        fetcher,
        credentials,
        '/workers/routes',
        'POST',
        {
          body: { pattern: 'fixture.invalid/*' },
        },
      ),
    ).toBe(reply);
    expect(fetcher.mock.calls).toEqual([
      [
        endpoint + '/custom_hostnames?per_page=1',
        {
          method: 'GET',
          headers: { Authorization: 'Bearer fixture-token' },
          redirect: 'manual',
          signal: timeout.mock.results[0].value,
        },
      ],
      [
        endpoint + '/workers/routes',
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer fixture-token',
            'Content-Type': 'application/json',
          },
          body: '{"pattern":"fixture.invalid/*"}',
          redirect: 'manual',
          signal: timeout.mock.results[1].value,
        },
      ],
    ]);
    expect(timeout.mock.calls).toEqual([[10_000], [10_000]]);
  } finally {
    timeout.mockRestore();
  }
});
