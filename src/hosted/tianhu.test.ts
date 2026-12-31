import { it, expect, vi, afterEach } from 'vitest';
import { tianhuInternal, lookupTianhu } from './tianhu';
import { tianhuLookup } from '../worker/tianhu';
const id = crypto.randomUUID(),
  secret = 'a'.repeat(42);
const fixture = (data: unknown, code = 200) => ({
  jsonrpc: '2.0',
  id: 1,
  result: { content: [{ type: 'text', text: JSON.stringify({ code, data }) }] },
});
afterEach(() => {
  vi.unstubAllGlobals();
});
it('routes a signed holding through the gateway, sharing only the selected name, and parses false literally', async () => {
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () =>
      Response.json(
        fixture({ premium: 'false', renew_usd: 20, register_usd: 12 }),
      ),
  );
  vi.stubGlobal('fetch', fetcher);
  const db = {
    prepare: () => ({ bind: () => ({ first: async () => ({ ok: true }) }) }),
  };
  const env = {
    TIANHU_API_KEY: 'fixture-key',
    WORKSPACES: JSON.stringify([{ id, label: 'Test', binding: 'WORKSPACE_1' }]),
    GATEWAY_KEYS: JSON.stringify({ [id]: secret }),
    CONTROL_DB: db,
  } as unknown as HostedEnv;
  const call = tianhuLookup({
    DOMBOT_AUTH: 'gateway',
    DOMBOT_GATEWAY_SECRET: secret,
    DOMBOT_WORKSPACE_ID: id,
    DOMBOT_PUBLIC_DIRECTORY: {
      fetch: (req: Request) => tianhuInternal(req, env, id),
    } as Fetcher,
  });
  expect(
    (
      await tianhuInternal(
        new Request('https://directory.internal/internal/tianhu/' + id, {
          method: 'POST',
        }),
        env,
        id,
      )
    ).status,
  ).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
  expect(await call!('sample.app')).toEqual({ premium: false, renewal: 20 });
  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe('https://api.tian.hu/mcp');
  expect(init.redirect).toBe('manual');
  expect(new Headers(init.headers).get('x-api-key')).toBe('fixture-key');
  expect(JSON.parse(String(init.body)).params).toEqual({
    name: 'domain_pricing',
    arguments: { domain: 'sample.app' },
  });
});
it('accepts a single SSE event, preserves a premium warning without pricing and rejects invalid results', async () => {
  const good = fixture({ premium: 'true', register_usd: 89 });
  const f = vi
    .fn()
    .mockResolvedValueOnce(
      new Response('event: message\ndata: ' + JSON.stringify(good) + '\n\n'),
    );
  vi.stubGlobal('fetch', f);
  expect(await lookupTianhu('sample.app', 'test')).toEqual({
    premium: true,
    renewal: null,
  });
  for (const r of [
    Response.redirect('https://other.invalid'),
    new Response('x'.repeat(17000)),
    ...[
      { ...good, id: 2 },
      { ...good, result: { ...good.result, isError: true } },
      fixture({ premium: 'true' }, 403),
      fixture({ premium: 'false', domain: 'other.app' }),
      fixture({ premium: 'unknown' }),
      fixture({ premium: 'true', renew_usd: -2 }),
      fixture({ premium: 'true', renew_usd: '100' }),
    ].map((v) => Response.json(v)),
  ]) {
    f.mockResolvedValueOnce(r);
    await expect(lookupTianhu('sample.app', 'test')).rejects.toThrow();
  }
});
