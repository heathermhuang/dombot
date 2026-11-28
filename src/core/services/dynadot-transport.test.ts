import { readDynadotRateLimit } from '../../shared/dynadot-rate-limit';
import { createAccount } from './accounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRegistrar } from '@aoxborrow/registrar-client';
import { createDynadotFetch } from './dynadot-transport';
import { DynadotClient, dynadotLimiter } from '../markets/dynadot';
import { MemoryDocStore } from '../storage/doc-store';
import { configureStore, hydrateStores } from '../storage/namespace';
import { getRegistrarClient, resetRegistrarClients } from './registrars';
import {
  configureProxyTransport,
  createProxiedRegistrar,
} from './proxy-transport';

const creds = { apiKey: 'test-key', apiSecret: 'test-secret' };
const realTimer = globalThis.setTimeout;
const realSleep = (ms: number) =>
  new Promise<void>((resolve) => realTimer(resolve, ms));
// Web Crypto completes on the real event loop even while Date/timers are fake.
async function signed(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !condition(); i++) await realSleep(1);
  expect(condition()).toBe(true);
  await realSleep(5);
}
const listed = () =>
  Response.json({
    code: 200,
    data: { domain_info_list: [{ domain_name: 'example.com' }] },
  });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-06T00:00:00Z'));
  configureStore(new MemoryDocStore());
  await hydrateStores();
  resetRegistrarClients();
});
afterEach(() => {
  configureProxyTransport();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Dynadot request pacing', () => {
  it('spaces concurrent calls on the real app client', async () => {
    const starts: number[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        starts.push(Date.now());
        return listed();
      }),
    );
    await createAccount('dynadot', 'Pacing fixture', creds);
    const client = getRegistrarClient('dynadot');
    const calls = Promise.all([client.listDomains(), client.listDomains()]);
    await signed(() => starts.length > 0);
    await vi.advanceTimersByTimeAsync(0);
    expect(starts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1099);
    expect(starts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await calls).toHaveLength(2);
    expect(starts[1] - starts[0]).toBe(1100);
  });

  it('checks scoped admission after waiting in the same pacing lane', async () => {
    const send = vi.fn(async () => listed());
    const fetch = createDynadotFetch(send);
    const url = 'https://api.dynadot.com/restful/v2/domains';
    await fetch(url);
    let current = true;
    const admit = vi.fn(async () => {
      if (!current) throw new Error('Registrar account disabled');
    });
    const pending = fetch.withAdmission(admit)(url);
    const rejected = expect(pending).rejects.toThrow(
      'Registrar account disabled',
    );
    await vi.advanceTimersByTimeAsync(1099);
    expect(admit).not.toHaveBeenCalled();
    current = false;
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(['readable', 'failed'] as const)(
    'shares the original HTTP cooldown when the registrar body is %s',
    async (body) => {
      const startedAt = Date.now();
      const starts: Array<{ path: string; at: number }> = [];
      let stream!: ReadableStreamDefaultController<Uint8Array>;
      const send = vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(input instanceof Request ? input.url : input)
          .pathname;
        starts.push({ path, at: Date.now() - startedAt });
        if (path.endsWith('/accounts/info')) {
          return Response.json({
            code: 200,
            data: { username: 'market-fixture', price_level: 'Bulk Account' },
          });
        }
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              stream = controller;
            },
          }),
          { status: 429, headers: { 'Retry-After': '8' } },
        );
      });
      vi.stubGlobal('fetch', send);
      const account = await createAccount(
        'dynadot',
        'Shared-key fixture',
        creds,
      );
      const turns = vi.spyOn(dynadotLimiter(account.id), 'run');
      const registrar = getRegistrarClient('dynadot', account.id)
        .listDomains({ retries: 0 })
        .catch((error: unknown) => error);
      await signed(() => starts.length === 1);
      const market = new DynadotClient({
        ...creds,
        limiterKey: account.id,
        fetch: send,
      });
      const read = market.accountInfo();

      try {
        await signed(() => turns.mock.calls.length === 2);
        await vi.advanceTimersByTimeAsync(3000);
        if (body === 'readable') {
          stream.enqueue(new TextEncoder().encode('Too many requests'));
          stream.close();
        } else {
          stream.error(
            new DOMException('Synthetic body timeout', 'TimeoutError'),
          );
        }
        const error = await registrar;
        await vi.advanceTimersByTimeAsync(8000);
        await read;
        expect({ error, starts }).toMatchObject({
          error: {
            name: body === 'readable' ? 'RateLimitError' : 'ConnectionError',
          },
          starts: [
            { path: '/restful/v2/domains', at: 0 },
            { path: '/restful/v2/accounts/info', at: 8000 },
          ],
        });
        expect(starts).toHaveLength(2);
      } finally {
        turns.mockRestore();
      }
    },
  );

  it.each([
    ['direct', 30_000],
    ['proxy', 30_000],
    ['direct', 90_000],
    ['proxy', 90_000],
  ] as const)(
    'honors a headerless HTTP 429 over %s within timeout=%i',
    async (route, timeout) => {
      const send = vi
        .fn()
        .mockResolvedValueOnce(
          new Response('Too many requests', { status: 429 }),
        )
        .mockImplementation(async () => listed());
      let provider;
      if (route === 'proxy') {
        configureProxyTransport((_proxy, input, init) => send(input, init));
        provider = createProxiedRegistrar(
          'dynadot',
          creds,
          {
            url: 'http://8.8.8.8:8080/',
            ip: '8.8.4.4',
          },
          createDynadotFetch,
        );
      } else {
        vi.stubGlobal('fetch', send);
        await createAccount('dynadot', 'Pacing fixture', creds);
        provider = getRegistrarClient('dynadot');
      }
      const result = provider.listDomains({ timeout });
      if (timeout < 60_000) {
        const rejected = expect(result).rejects.toMatchObject({
          name: 'RateLimitError',
          retryAfter: 60,
        });
        await signed(() => send.mock.calls.length > 0);
        await rejected;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(send).toHaveBeenCalledTimes(1);
        return;
      }
      await signed(() => send.mock.calls.length > 0);
      await vi.advanceTimersByTimeAsync(59999);
      expect(send).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect((await result).map((d) => d.domainName)).toEqual(['example.com']);
      expect(send).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    [null, '60'],
    ['', '60'],
    ['0', '60'],
    ['-1', '60'],
    ['garbage', '60'],
    ['120', '120'],
    ['1.5', '2'],
    ['Tue, 06 Oct 2026 00:02:00 GMT', '120'],
  ])('normalizes Retry-After %s to %s seconds', async (header, expected) => {
    const send = vi.fn(
      async () =>
        new Response(null, {
          status: 429,
          headers: header === null ? {} : { 'Retry-After': header },
        }),
    );
    const fetch = createDynadotFetch(send);
    const response = await fetch('https://api.dynadot.com/restful/v2/domains');
    expect(response.headers.get('Retry-After')).toBe(expected);
    const queued = await fetch('https://api.dynadot.com/restful/v2/domains');
    expect(queued.status).toBe(429);
    expect(queued.headers.get('Retry-After')).toBe(expected);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('holds the lane until the response body is complete', async () => {
    let finish!: () => void;
    const send = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(controller) {
              finish = () => {
                controller.enqueue(
                  new TextEncoder().encode(
                    JSON.stringify({
                      code: 200,
                      data: { domain_info_list: [] },
                    }),
                  ),
                );
                controller.close();
              };
            },
          }),
        ),
      )
      .mockImplementation(async () => listed());
    const fetch = createDynadotFetch(send);
    const first = fetch('https://api.dynadot.com/restful/v2/domains');
    const second = fetch('https://api.dynadot.com/restful/v2/domains');
    await vi.advanceTimersByTimeAsync(2000);
    expect(send).toHaveBeenCalledTimes(1);
    finish();
    await first;
    await second;
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('does not send an aborted queued request and keeps the queue usable', async () => {
    const send = vi.fn(async () => listed());
    const fetch = createDynadotFetch(send);
    await fetch('https://api.dynadot.com/restful/v2/domains');
    const controller = new AbortController();
    const cancelled = fetch('https://api.dynadot.com/restful/v2/domains', {
      signal: controller.signal,
    });
    const rejection = expect(cancelled).rejects.toMatchObject({
      name: 'AbortError',
    });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await rejection;
    const next = fetch('https://api.dynadot.com/restful/v2/domains');
    await vi.advanceTimersByTimeAsync(1100);
    await next;
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('leaves unknown paid outcomes to the library without replaying them', async () => {
    const send = vi.fn(async () => new Response('failed', { status: 500 }));
    const provider = createRegistrar('dynadot', creds, {
      fetch: createDynadotFetch(send),
    });
    await expect(
      provider.setAutoRenew('example.com', true),
    ).resolves.toMatchObject({
      success: false,
      outcome: 'unknown',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('inventory response admission', () => {
  it.each([
    [200, '{"code":200,"data":{"domain_info_list":[]}}', true],
    [200, '{"code":400,"error":{"description":"Business refusal"}}', true],
    [401, '{"error":{"description":"Authentication refused"}}', true],
    [200, '{"code":200,"data":{}}', false],
    [
      200,
      '{"code":200,"data":{"domain_info_list":[{"domain_name":"bad/name"}]}}',
      false,
    ],
    [200, 'invalid JSON', false],
    [201, '{"code":200,"data":{"domain_info_list":[]}}', false],
  ])(
    'preserves the registrar outcome for status %i and body %s',
    async (status, body, passedThrough) => {
      const fetch = createDynadotFetch(
        async () => new Response(body, { status }),
      );
      const sent = fetch('https://api.dynadot.com/restful/v2/domains');
      if (passedThrough) {
        const result = await sent;
        expect(result.status).toBe(status);
        expect(await result.text()).toBe(body);
      } else {
        await expect(sent).rejects.toMatchObject({
          name: 'InvalidResponseError',
        });
      }
    },
  );
});

describe('safe rejection propagation', () => {
  it('uses the effective method when reporting a provider refusal', async () => {
    const fetch = createDynadotFetch(
      async () => new Response('Too many requests', { status: 429 }),
    );
    const request = new Request('https://api.dynadot.com/restful/v2/domains');
    const response = await fetch(request, { method: 'POST' });
    const diagnostic = readDynadotRateLimit(new Error(await response.text()));
    expect(diagnostic).toMatchObject({
      endpoint: 'other',
      reason: 'request_rate',
    });
  });

  it('consumes circuit metadata before returning a successful SDK response', async () => {
    const fetch = createDynadotFetch(async () =>
      Response.json(
        { code: 200, data: { domain_info_list: [] } },
        {
          headers: {
            'X-DomBot-Dynadot-Circuit': JSON.stringify({
              state: 'open',
              reason: 'failed_request_ip',
              scope: 'global',
              probes: 1,
              notBefore: Date.now() + 8000,
            }),
          },
        },
      ),
    );
    const response = await fetch('https://api.dynadot.com/restful/v2/domains');
    expect(response.headers.has('X-DomBot-Dynadot-Circuit')).toBe(false);
    expect(await response.json()).toEqual({
      code: 200,
      data: { domain_info_list: [] },
    });
  });

  it('retains typed safe diagnostics through the real SDK without leaking the raw response', async () => {
    const send = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            code: 429,
            error: {
              description:
                'You have reached the concurrent limit of your account. PRIVATE_TOKEN secret.example',
            },
          }),
          { status: 429, headers: { 'Retry-After': '180' } },
        ),
    );
    const provider = createRegistrar('dynadot', creds, {
      fetch: createDynadotFetch(send),
    });
    let failure: unknown;
    try {
      await provider.listDomains({ retries: 0 });
    } catch (e) {
      failure = e;
    }
    expect(failure).toMatchObject({ name: 'RateLimitError', retryAfter: 180 });
    expect((failure as Error).message).toContain('[dynadot429:');
    expect((failure as Error).message).not.toMatch(
      /PRIVATE_TOKEN|secret\.example/,
    );
  });
});

it('preserves the shared cooldown marker without inventing an upstream diagnostic', async () => {
  const send = vi.fn(
    async () =>
      new Response('[dynadot:shared-cooldown]', {
        status: 429,
        headers: { 'Retry-After': '180' },
      }),
  );
  const response = await createDynadotFetch(send)(
    'https://api.dynadot.com/restful/v2/domains',
  );
  expect(await response.text()).toBe('[dynadot:shared-cooldown]');
  expect(send).toHaveBeenCalledTimes(1);
});
