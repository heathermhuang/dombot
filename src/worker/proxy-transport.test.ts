import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientOptions } from 'tunnelfetch';
import {
  configureProxyTransport,
  MAX_PROXY_RESPONSE_BYTES,
} from '../core/services/proxy-transport';
import {
  advanceProxyQueue,
  emptyProxyQueue,
  type ProxyQueueCommand,
} from '../shared/proxy-scheduler';
import { createDynadotFetch } from '../core/services/dynadot-transport';
import { readDynadotRateLimit } from '../shared/dynadot-rate-limit';
import { createRegistrar } from '@aoxborrow/registrar-client';

import { createAccount } from '../core/services/accounts';
import { LanderCloudflare } from '../core/services/lander-cloudflare';
import {
  connectMarketAccount,
  getMarketListingDefaults,
  linkMarketAccount,
  saveMarketCredentials,
} from '../core/services/markets/accounts';
import { saveProxyProfile } from '../core/services/proxies';
import {
  connectRegistrarAccount,
  saveRegistrarCredentials,
  setAutoRenewCached,
  testRegistrarAccount,
} from '../core/services/registrars';
import { MemoryDocStore } from '../core/storage/doc-store';
import { configureStore, hydrateStores } from '../core/storage/namespace';

const mock = vi.hoisted(() => ({
  options: [] as ClientOptions[],
  fetch: vi.fn<(url: string, init: RequestInit) => Promise<Response>>(),
  close: vi.fn<() => Promise<void>>(),
  connect: vi.fn(),
}));
vi.mock('cloudflare:sockets', () => ({ connect: mock.connect }));
vi.mock('tunnelfetch', () => ({
  Client: class {
    constructor(options: ClientOptions) {
      mock.options.push(options);
    }
    fetch = mock.fetch;
    close = mock.close;
  },
}));
import {
  createWorkerProxyFetch,
  workerProxyFetch,
  workerProxyPolicy,
} from './proxy-transport';
const proxy = { url: 'https://test:secret@8.8.8.8:12323/', ip: '8.8.8.8' };

beforeEach(() => {
  mock.options.length = 0;
  mock.fetch.mockReset();
  mock.close.mockReset().mockResolvedValue();
});

describe('Worker proxy transport lifecycle', () => {
  it.each(['namecheap', 'dynadot', '101domain'] as const)(
    'handles a %s network error with a Dynadot circuit record',
    async (provider) => {
      const error = new Error('Synthetic connection failure');
      const circuit = {
        state: 'open',
        reason: 'failed_request_ip',
        scope: 'global',
        probes: 0,
        notBefore: Date.now() + 1_800_000,
      };
      const service = {
        fetch: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
          const command = JSON.parse(String(init?.body));
          return Response.json(
            command.action === 'acquire'
              ? {
                  status: 'granted',
                  token: crypto.randomUUID(),
                  expiresAt: Date.now() + 60_000,
                }
              : { status: 'released', circuit },
          );
        }),
      };
      mock.fetch.mockRejectedValue(error);
      const transport = createWorkerProxyFetch({
        ip: proxy.ip,
        tenant: crypto.randomUUID(),
        service,
      });
      const result = await transport(
        proxy,
        provider === 'dynadot'
          ? 'https://api.dynadot.com/restful/v2/domains'
          : provider === '101domain'
            ? 'https://api.101domain.com/v1/domains'
            : 'https://api.namecheap.com/xml.response',
        {},
      ).catch((failure: unknown) => failure);
      if (provider !== 'dynadot') {
        expect(result).toBe(error);
      } else {
        expect(result).toMatchObject({ name: 'RateLimitError' });
        expect(readDynadotRateLimit(result)).toMatchObject({
          endpoint: 'inventory',
          outcome: 'uncertain',
          format: 'empty',
          circuit,
        });
      }
    },
  );
  it.each([
    [{ code: 200, data: { domain_info_list: [] } }, true],
    [{ code: 400, error: { description: 'bad command' } }, false],
    [{ code: 200, data: {} }, false],
    [{ code: 200, data: { domain_info_list: [null] } }, false],
    [
      { code: 200, data: { domain_info_list: [{ domain_name: 'bad/name' }] } },
      false,
    ],
    [{ code: 200, data: { domain_info_list: [] } }, false, 201],
  ])(
    'closes recovery only for semantically valid inventory: %j',
    async (payload, success, status = 200) => {
      const state = emptyProxyQueue();
      const policy = { concurrency: 4, cooldownMs: 0, relayOnly: true };
      const now = Date.now();
      state.dynadotCircuit = {
        recoveryScope: 'managed',
        state: 'open',
        reason: 'failed_request_ip',
        scope: 'global',
        probes: 0,
        notBefore: now - 1,
        observedAt: now - 1800000,
      };
      const commands: unknown[] = [];
      const service = {
        fetch: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
          const command = JSON.parse(String(init?.body));
          commands.push(command);
          return Response.json(
            advanceProxyQueue(
              state,
              { ...command, route: 'relay' },
              Date.now(),
              () => crypto.randomUUID(),
              policy,
            ),
          );
        }),
      };
      mock.fetch.mockResolvedValue(Response.json(payload, { status }));
      const worker = createWorkerProxyFetch({
        tenant: crypto.randomUUID(),
        service,
        ip: proxy.ip,
        managedUrl: proxy.url,
      });
      const fetch = createDynadotFetch((url, init) =>
        worker(proxy, String(url), init ?? {}),
      );
      const registrar = createRegistrar(
        'dynadot',
        { apiKey: 'fixture', apiSecret: 'fixture' },
        { fetch, retries: 0 },
      );
      if (success) {
        expect(await registrar.listDomains()).toEqual([]);
        expect(state.dynadotCircuit).toBeUndefined();
      } else {
        const error = await registrar.listDomains().catch((e) => e);
        expect(readDynadotRateLimit(error)).toMatchObject({
          outcome: 'uncertain',
          format: 'json',
          circuit: { state: 'open', probes: 1 },
        });
        expect(state.dynadotCircuit).toMatchObject({
          state: 'open',
          probes: 1,
        });
        const calls = mock.fetch.mock.calls.length;
        const held = await fetch('https://api.dynadot.com/restful/v2/domains');
        expect(held.status).toBe(429);
        expect(mock.fetch).toHaveBeenCalledTimes(calls);
      }
      expect(commands).not.toContain(proxy.url);
    },
  );
  it.each([
    ['/restful/v2/domains', 'GET', 'inventory', 'inventory_success'],
    ['/restful/v2/domains', 'POST', 'other', 'uncertain'],
    ['/restful/v2/accounts/info', 'GET', 'other', 'uncertain'],
    ['/api3.json?command=renew&price_check=1', 'GET', 'pricing', 'uncertain'],
    ['/api3.json?command=renew&price_check=0', 'GET', 'other', 'uncertain'],
  ])(
    'applies %s %s to the real lease and outcome',
    async (path, method, purpose, outcome) => {
      const commands: unknown[] = [];
      const service = {
        fetch: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
          const command = JSON.parse(String(init?.body));
          commands.push(command);
          return Response.json(
            command.action === 'acquire'
              ? {
                  status: 'granted',
                  token: crypto.randomUUID(),
                  expiresAt: Date.now() + 60_000,
                }
              : { status: 'released' },
          );
        }),
      };
      mock.fetch.mockResolvedValue(
        Response.json({ code: 200, data: { domain_info_list: [] } }),
      );
      const transport = createWorkerProxyFetch({
        ip: proxy.ip,
        managedUrl: proxy.url,
        tenant: crypto.randomUUID(),
        service,
      });
      const response = await transport(
        proxy,
        'https://api.dynadot.com' + path,
        { method },
      );
      expect(response.status).toBe(200);
      await response.body?.cancel();
      expect(commands).toHaveLength(2);
      expect(commands[0]).toMatchObject({ action: 'acquire', purpose });
      expect(commands[1]).toMatchObject({ action: 'release', outcome });
    },
  );

  it('records the real failed-request outcome while the fenced lease is held', async () => {
    const commands: Record<string, unknown>[] = [];
    const service = {
      fetch: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const c = JSON.parse(String(init?.body));
        commands.push(c);
        return Response.json(
          c.action === 'acquire'
            ? {
                status: 'granted',
                token: crypto.randomUUID(),
                expiresAt: Date.now() + 60000,
              }
            : { status: 'released' },
        );
      }),
    };
    mock.fetch.mockResolvedValue(
      Response.json(
        {
          code: 429,
          error: {
            description: 'Too many failed requests from your IP address.',
          },
        },
        { status: 429 },
      ),
    );
    await createWorkerProxyFetch({
      tenant: crypto.randomUUID(),
      service,
      managedUrl: proxy.url,
    })(proxy, 'https://api.dynadot.com/restful/v2/domains', { method: 'GET' });
    expect(commands[0]).toMatchObject({
      purpose: 'inventory',
      scope: 'managed',
    });
    expect(commands[1]).toMatchObject({
      action: 'release',
      outcome: 'failed_request_ip',
      retryAfterMs: 60000,
    });
    expect(JSON.stringify(commands)).not.toMatch(/secret|https|12323/);
  });
  it('preserves self-hosted custom Dynadot transport without a managed queue', async () => {
    mock.fetch.mockResolvedValue(new Response('{}'));
    const response = await createWorkerProxyFetch({})(
      proxy,
      'https://api.dynadot.com/restful/v2/domains',
      {},
    );
    expect(response.status).toBe(200);
    expect(workerProxyPolicy({})(proxy, 'dynadot')).toEqual({});
  });
  it('keeps a managed direct-egress relay inside the shared queue', async () => {
    const managed = {
      url: 'https://relay:direct-token@relay.example.test',
      ip: '152.42.223.194',
    };
    const calls: string[] = [];
    const service = {
      fetch: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const command = JSON.parse(String(init?.body));
        calls.push(command.action);
        expect(command.route).toBe('relay');
        return Response.json(
          command.action === 'acquire'
            ? {
                status: 'granted',
                token: crypto.randomUUID(),
                expiresAt: Date.now() + 60000,
              }
            : { status: 'released' },
        );
      }),
    };
    mock.fetch.mockResolvedValue(new Response('direct'));
    const settings = {
      ip: managed.ip,
      managedUrl: managed.url,
      relayUrl: managed.url,
      tenant: crypto.randomUUID(),
      service,
    };
    await createWorkerProxyFetch(settings)(
      managed,
      'https://api.namecheap.com/xml.response',
      {},
    );
    expect(calls).toEqual(['acquire', 'release']);
    expect(mock.options[0].proxy).toBe(managed.url);
    expect(workerProxyPolicy(settings)(managed)).toEqual({
      timeout: 155000,
      retries: 0,
    });
  });
  it('does not substitute managed relay credentials for a supplied custom proxy password', async () => {
    const custom = {
      ...proxy,
      url: 'https://other:custom-password@8.8.8.8:12323/',
    };
    const service = {
      fetch: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        expect(body.route).toBe('serial');
        return Response.json(
          body.action === 'acquire'
            ? {
                status: 'granted',
                token: crypto.randomUUID(),
                expiresAt: Date.now() + 60000,
              }
            : { status: 'released' },
        );
      }),
    };
    mock.fetch.mockResolvedValue(new Response('custom'));
    await createWorkerProxyFetch({
      ip: proxy.ip,
      tenant: crypto.randomUUID(),
      service,
      relayUrl: 'https://relay:token@relay.example.test',
      managedUrl: proxy.url,
    })(custom, 'https://api.namecheap.com/xml.response', {});
    expect(mock.options[0].proxy).toBe(custom.url);
  });
  it.each([
    'https://api.namecheap.com/xml.response',
    'https://api.101domain.com/v1/domains',
  ])(
    'uses the host-only HTTPS relay for %s while preserving the original outgoing-IP route',
    async (endpoint) => {
      const relayUrl = 'https://relay:relay-token@relay.example.test:443';
      const service = {
        fetch: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
          const body = JSON.parse(String(init?.body));
          expect(body.route).toBe('relay');
          expect(body.provider).toBeUndefined();
          expect(String(init?.body)).not.toMatch(
            /relay-token|Bearer|101domain/,
          );
          return Response.json(
            body.action === 'acquire'
              ? {
                  status: 'granted',
                  token: crypto.randomUUID(),
                  expiresAt: Date.now() + 60000,
                }
              : { status: 'released' },
          );
        }),
      };
      mock.fetch.mockResolvedValue(new Response('done'));
      const original = { ...proxy };
      await createWorkerProxyFetch({
        ip: proxy.ip,
        tenant: crypto.randomUUID(),
        service,
        relayUrl,
        managedUrl: proxy.url,
      })(proxy, endpoint, {
        method: 'GET',
        headers: { Authorization: 'Bearer fake-credential' },
      });
      expect(mock.options[0].proxy).toBe(relayUrl);
      expect(mock.options[0].trust).toEqual({ mode: 'system' });
      expect(proxy).toEqual(original);
    },
  );
  it('holds the global lease until the body and socket cleanup finish', async () => {
    const events: string[] = [];
    mock.fetch.mockImplementation(async () => {
      events.push('network');
      return new Response('done');
    });
    mock.close.mockImplementation(async () => {
      events.push('closed');
    });
    const service = {
      fetch: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const action = JSON.parse(String(init?.body)).action;
        events.push(action);
        return Response.json(
          action === 'acquire'
            ? {
                status: 'granted',
                token: crypto.randomUUID(),
                expiresAt: Date.now() + 60000,
              }
            : { status: 'released' },
        );
      }),
    };
    const settings = { ip: proxy.ip, tenant: crypto.randomUUID(), service };
    const response = await createWorkerProxyFetch(settings)(
      proxy,
      'https://api.namecheap.com/xml.response',
      {},
    );
    expect(await response.text()).toBe('done');
    expect(events).toEqual(['acquire', 'network', 'closed', 'release']);
    expect(mock.options[0].timeouts?.totalMs).toBe(30000);
    expect(workerProxyPolicy(settings)(proxy)).toEqual({
      timeout: 155000,
      retries: 0,
    });
    expect(workerProxyPolicy({})(proxy)).toEqual({});
  });
  it('never connects without a configured gate and releases after a network failure', async () => {
    await expect(
      createWorkerProxyFetch({ ip: proxy.ip })(
        proxy,
        'https://api.namecheap.com/xml.response',
        {},
      ),
    ).rejects.toMatchObject({ code: 'PROXY_QUEUE_UNAVAILABLE' });
    expect(mock.fetch).not.toHaveBeenCalled();
    const calls: string[] = [];
    const service = {
      fetch: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const action = JSON.parse(String(init?.body)).action;
        calls.push(action);
        return Response.json(
          action === 'acquire'
            ? {
                status: 'granted',
                token: crypto.randomUUID(),
                expiresAt: Date.now() + 60000,
              }
            : { status: 'released' },
        );
      }),
    };
    mock.fetch.mockRejectedValue(new Error('network failure'));
    await expect(
      createWorkerProxyFetch({
        ip: proxy.ip,
        tenant: crypto.randomUUID(),
        service,
      })(proxy, 'https://api.namecheap.com/xml.response', {}),
    ).rejects.toThrow('network failure');
    expect(calls).toEqual(['acquire', 'release']);
    expect(mock.close).toHaveBeenCalledOnce();
  });
  it('verifies certificates, bounds decoded bodies, disables redirects and isolates each request', async () => {
    mock.fetch.mockImplementation(
      async () =>
        new Response('decoded', {
          headers: { 'content-encoding': 'gzip', 'content-length': '100' },
        }),
    );
    const signal = new AbortController().signal;
    for (let i = 0; i < 2; i++) {
      const response = await workerProxyFetch(
        proxy,
        'https://api.namecheap.com/xml.response',
        { signal },
      );
      expect(await response.text()).toBe('decoded');
      expect(response.headers.has('content-encoding')).toBe(false);
      expect(response.headers.has('content-length')).toBe(false);
    }
    expect(mock.options).toHaveLength(2);
    expect(mock.options[0]).toMatchObject({
      proxy: proxy.url,
      trust: { mode: 'system' },
      maxBodyBytes: MAX_PROXY_RESPONSE_BYTES,
    });
    expect(mock.fetch).toHaveBeenCalledWith(
      'https://api.namecheap.com/xml.response',
      expect.objectContaining({ redirect: 'manual', signal }),
    );
    expect(mock.close).toHaveBeenCalledTimes(2);
  });
  it('closes the client after handshake or body failures', async () => {
    mock.fetch.mockRejectedValueOnce(new Error('certificate failure'));
    await expect(
      workerProxyFetch(proxy, 'https://api.namecheap.com/xml.response', {}),
    ).rejects.toThrow('certificate failure');
    mock.fetch.mockResolvedValueOnce(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error('body interrupted'));
          },
        }),
      ),
    );
    await expect(
      workerProxyFetch(proxy, 'https://api.namecheap.com/xml.response', {}),
    ).rejects.toThrow('body interrupted');
    expect(mock.close).toHaveBeenCalledTimes(2);
  });
  it('does not follow a redirect response', async () => {
    mock.fetch.mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: 'https://elsewhere.example' },
      }),
    );
    const result = await workerProxyFetch(
      proxy,
      'https://api.namecheap.com/xml.response',
      {},
    );
    expect(result.status).toBe(302);
    expect(mock.fetch).toHaveBeenCalledOnce();
  });
});

describe('Dynadot upstream feedback', () => {
  it('reports Retry-After under the fenced lease without API credentials or URLs', async () => {
    const commands: Record<string, unknown>[] = [];
    const service = {
      fetch: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const c = JSON.parse(String(init?.body));
        commands.push(c);
        return Response.json(
          c.action === 'acquire'
            ? {
                status: 'granted',
                token: crypto.randomUUID(),
                expiresAt: Date.now() + 60000,
              }
            : { status: 'released' },
        );
      }),
    };
    mock.fetch.mockResolvedValue(
      new Response('limited', {
        status: 429,
        headers: { 'Retry-After': '180' },
      }),
    );
    const response = await createWorkerProxyFetch({
      ip: proxy.ip,
      tenant: crypto.randomUUID(),
      service,
    })(proxy, 'https://api.dynadot.com/restful/v2/domains', {});
    expect(response.status).toBe(429);
    expect(commands[0].provider).toBe('dynadot');
    expect(commands[1]).toMatchObject({
      action: 'release',
      retryAfterMs: 180000,
    });
    expect(JSON.stringify(commands)).not.toMatch(
      /secret|dynadot.com|domains|apiKey/,
    );
  });
  it('queues Dynadot on a custom proxy even without a host route opt-in', async () => {
    const custom = {
      url: 'http://customer:private@custom-proxy.example:8080',
      ip: '8.8.4.4',
    };
    const service = {
      fetch: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const command = JSON.parse(String(init?.body));
        expect(command.provider).toBe('dynadot');
        return Response.json(
          command.action === 'acquire'
            ? { status: 'deferred', retryAfterMs: 60000 }
            : { status: 'cancelled' },
        );
      }),
    };
    mock.fetch.mockResolvedValue(new Response('{}'));
    const settings = {
      ip: '152.42.223.194',
      tenant: crypto.randomUUID(),
      service,
    };
    const response = await createWorkerProxyFetch(settings)(
      custom,
      'https://api.dynadot.com/restful/v2/domains',
      {},
    );
    expect(response.status).toBe(429);
    expect(await response.text()).toBe('[dynadot:shared-cooldown]');
    expect(service.fetch).toHaveBeenCalled();
    expect(mock.fetch).not.toHaveBeenCalled();
    expect(workerProxyPolicy(settings)(custom, 'dynadot')).toEqual({
      timeout: 155000,
      retries: 0,
    });
    expect(workerProxyPolicy(settings)(custom, 'namecheap')).toEqual({});
  });

  it.each([false, true])(
    'returns the cooldown with circuit=%s without opening a socket',
    async (withCircuit) => {
      const circuit = {
        state: 'open',
        reason: 'failed_request_ip',
        scope: 'global',
        probes: 1,
        notBefore: Date.now() + 180_000,
      };
      const service = {
        fetch: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
          Response.json(
            JSON.parse(String(init?.body)).action === 'acquire'
              ? {
                  status: 'deferred',
                  retryAfterMs: 180000,
                  ...(withCircuit && { circuit }),
                }
              : { status: 'cancelled' },
          ),
        ),
      };
      const response = await createWorkerProxyFetch({
        ip: proxy.ip,
        tenant: crypto.randomUUID(),
        service,
      })(proxy, 'https://api.dynadot.com/restful/v2/domains', {});
      expect(response.status).toBe(429);
      expect(response.headers.get('Retry-After')).toBe('180');
      const body = await response.text();
      if (withCircuit) {
        expect(body.startsWith('[dynadot:shared-cooldown]')).toBe(true);
        expect(readDynadotRateLimit(new Error(body))).toMatchObject({
          endpoint: 'inventory',
          retryAfterSeconds: 180,
          circuit,
        });
      } else {
        expect(body).toBe('[dynadot:shared-cooldown]');
      }
      expect(mock.fetch).not.toHaveBeenCalled();
    },
  );
});

it('uses the approved alternate queue without substituting managed relay credentials', async () => {
  const alternate = {
    url: 'http://customer:alternate-secret@194.153.254.242:12323/',
    ip: '8.8.4.4',
  };
  const calls: Record<string, unknown>[] = [];
  const service = {
    fetch: vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const c = JSON.parse(String(init?.body));
      calls.push(c);
      return Response.json(
        c.action === 'acquire'
          ? {
              status: 'granted',
              token: crypto.randomUUID(),
              expiresAt: Date.now() + 60000,
            }
          : { status: 'released' },
      );
    }),
  };
  mock.fetch.mockResolvedValue(new Response('{}'));
  await createWorkerProxyFetch({
    ip: '152.42.223.194',
    tenant: crypto.randomUUID(),
    service,
    managedUrl: 'https://relay:managed-secret@relay.example.test',
    relayUrl: 'https://relay:managed-secret@relay.example.test',
    alternateHost: '194.153.254.242:12323',
    alternateIp: '8.8.4.4',
  })(alternate, 'https://api.dynadot.com/restful/v2/domains', {});
  expect(calls[0]).toMatchObject({ route: 'alternate', provider: 'dynadot' });
  expect(calls[1].route).toBe('alternate');
  expect(mock.options[0].proxy).toBe(alternate.url);
  expect(JSON.stringify(calls)).not.toMatch(/customer|secret|dynadot.com/);
});

describe('admission through a shared proxy lease', () => {
  function scheduler(waitForLease?: () => Promise<void>) {
    const commands: ProxyQueueCommand[] = [];
    const service = {
      async fetch(_url: RequestInfo | URL, init?: RequestInit) {
        const command = JSON.parse(String(init?.body)) as ProxyQueueCommand;
        commands.push(command);
        if (command.action === 'acquire') {
          await waitForLease?.();
          return Response.json({
            status: 'granted',
            token: crypto.randomUUID(),
            expiresAt: Date.now() + 60_000,
          });
        }
        return Response.json({
          status: 'released',
          circuit: {
            state: 'open',
            reason: 'failed_request_ip',
            scope: 'global',
            probes: 0,
            notBefore: Date.now() + 30_000,
          },
        });
      },
    };
    return {
      transport: createWorkerProxyFetch({
        ip: proxy.ip,
        tenant: crypto.randomUUID(),
        service,
      }),
      commands,
    };
  }

  it.each(['native DNS', 'saved registrar', 'saved market'] as const)(
    'releases the fenced lease without opening a tunnel when %s changes during acquisition',
    async (kind) => {
      const store = new MemoryDocStore();
      configureStore(store);
      await hydrateStores();
      await saveProxyProfile({ url: proxy.url, egressIp: proxy.ip });
      const cloudflare = {
        apiToken: 'synthetic-before',
        accountId: 'b'.repeat(32),
      };
      const dynadot = {
        apiKey: 'synthetic-before',
        apiSecret: 'fixture-secret',
      };
      if (kind === 'native DNS')
        await createAccount(
          'cloudflare',
          'Synthetic',
          cloudflare,
          'default',
          'cloudflare',
        );
      if (kind === 'saved registrar')
        await createAccount(
          'dynadot',
          'Synthetic',
          dynadot,
          'default',
          'dynadot',
        );
      if (kind === 'saved market') {
        await store.put('market-accounts', 'fixture', {
          id: 'fixture',
          market: 'afternic',
          label: 'Synthetic',
          proxyId: 'default',
          createdAt: 1,
          enabled: true,
        });
        await store.put('market-credentials', 'fixture', {
          apiKey: 'fixture-key',
          apiSecret: 'fixture-secret',
        });
        await hydrateStores();
      }

      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const { transport, commands } = scheduler(async () => {
        entered.resolve();
        await release.promise;
      });
      configureProxyTransport(transport);
      // A handed-off request would only reach this in-process fixture.
      mock.fetch.mockResolvedValue(
        Response.json({ success: true, result: [] }),
      );
      const pending =
        kind === 'native DNS'
          ? new LanderCloudflare('cloudflare').call('/zones/fixture', 'POST')
          : kind === 'saved registrar'
            ? testRegistrarAccount('dynadot', 'dynadot')
            : getMarketListingDefaults('fixture');
      try {
        await Promise.race([
          entered.promise,
          pending.then(() => {
            throw new Error('Expected to wait for proxy acquisition.');
          }),
        ]);
        if (kind === 'native DNS')
          await store.put('registrar-credentials', 'cloudflare', {
            ...cloudflare,
            apiToken: 'synthetic-after',
          });
        else if (kind === 'saved registrar')
          await store.put('registrar-credentials', 'dynadot', {
            ...dynadot,
            apiKey: 'synthetic-after',
          });
        else
          await saveProxyProfile({
            url: 'https://replacement:fixture@1.1.1.1:8080/',
            egressIp: '1.0.0.1',
          });
        release.resolve();
        if (kind === 'native DNS') {
          await expect(pending).rejects.toMatchObject({
            code: 'DNS_CONNECTION',
            uncertain: false,
          });
        } else {
          await expect(pending).rejects.toThrow(/connection changed/i);
        }
        expect(mock.fetch).not.toHaveBeenCalled();
        expect(mock.options).toHaveLength(0);
        expect(commands.map((command) => command.action)).toEqual([
          'acquire',
          'release',
        ]);
        expect(commands[1].token).toBeTruthy();
        expect(commands[1]).not.toHaveProperty('outcome');
      } finally {
        release.resolve();
        await Promise.allSettled([pending]);
        configureProxyTransport();
      }
    },
  );

  it('keeps an admitted write receipt and releases the lease after credentials rotate in flight', async () => {
    const store = new MemoryDocStore();
    configureStore(store);
    await hydrateStores();
    await saveProxyProfile({ url: proxy.url, egressIp: proxy.ip });
    const credentials = {
      apiToken: 'synthetic-before',
      accountId: 'b'.repeat(32),
    };
    await createAccount(
      'cloudflare',
      'Synthetic',
      credentials,
      'default',
      'cloudflare',
    );

    const sent = Promise.withResolvers<void>();
    const respond = Promise.withResolvers<Response>();
    const { transport, commands } = scheduler();
    configureProxyTransport(transport);
    mock.fetch.mockImplementation(() => {
      sent.resolve();
      return respond.promise;
    });
    const pending = new LanderCloudflare('cloudflare').call(
      '/zones/fixture',
      'POST',
    );
    try {
      await Promise.race([
        sent.promise,
        pending.then(() => {
          throw new Error('Expected the admitted tunnel send to pause.');
        }),
      ]);
      expect(commands.map(({ action }) => action)).toEqual(['acquire']);
      await store.put('registrar-credentials', 'cloudflare', {
        ...credentials,
        apiToken: 'synthetic-after',
      });
      respond.resolve(
        Response.json({ success: true, result: { id: 'synthetic-receipt' } }),
      );
      await expect(pending).resolves.toMatchObject({
        result: { id: 'synthetic-receipt' },
      });
      expect(mock.fetch).toHaveBeenCalledOnce();
      expect(mock.close).toHaveBeenCalledOnce();
      expect(commands.map(({ action }) => action)).toEqual([
        'acquire',
        'release',
      ]);
    } finally {
      respond.resolve(Response.json({ success: true, result: [] }));
      await Promise.allSettled([pending]);
      configureProxyTransport();
    }
  });

  it('releases a lease that no longer covers the full tunnel budget after admission', async () => {
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    const { transport, commands } = scheduler();
    try {
      await expect(
        transport.withAdmission!(
          proxy,
          'https://api.namecheap.com/xml.response',
          {},
          async () => {
            now += 30_000;
          },
        ),
      ).rejects.toMatchObject({ code: 'PROXY_QUEUE_UNAVAILABLE' });
      expect(mock.options).toHaveLength(0);
      expect(commands.map((command) => command.action)).toEqual([
        'acquire',
        'release',
      ]);
    } finally {
      clock.mockRestore();
    }
  });

  it.each(['replace', 'rename'] as const)(
    'qualifies a queued Namecheap candidate after another request can %s its proxy',
    async (change) => {
      const store = new MemoryDocStore();
      configureStore(store);
      await hydrateStores();
      const profile = await saveProxyProfile({
        url: proxy.url,
        egressIp: proxy.ip,
      });
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const { transport, commands } = scheduler(async () => {
        entered.resolve();
        await release.promise;
      });
      configureProxyTransport(transport);
      mock.fetch.mockResolvedValue(
        new Response(
          '<ApiResponse Status="OK"><CommandResponse><DomainGetListResult></DomainGetListResult><Paging><TotalItems>0</TotalItems><CurrentPage>1</CurrentPage><PageSize>100</PageSize></Paging></CommandResponse></ApiResponse>',
        ),
      );
      const pending = connectRegistrarAccount(
        'namecheap',
        { username: 'fixture', apiKey: 'synthetic-key' },
        'Queued candidate',
        true,
      );
      try {
        await Promise.race([
          entered.promise,
          pending.then(() => {
            throw new Error('Expected the candidate to wait for a lease.');
          }),
        ]);
        if (change === 'replace')
          await saveProxyProfile({
            url: 'https://replacement:fixture@1.1.1.1:8080/',
            egressIp: '1.0.0.1',
          });
        else
          await store.put('registrar-proxies', profile.id, {
            ...profile,
            label: 'Renamed',
          });
        release.resolve();
        if (change === 'replace') {
          await expect(pending).rejects.toThrow(
            /route changed during validation/,
          );
          expect(mock.options).toHaveLength(0);
          expect(await store.list('registrar-accounts')).toEqual({});
          expect(await store.list('registrar-credentials')).toEqual({});
        } else {
          await expect(pending).resolves.toMatchObject({
            success: true,
            account: { proxyId: 'default' },
          });
          expect(mock.fetch).toHaveBeenCalledOnce();
        }
        expect(commands.map(({ action }) => action)).toEqual([
          'acquire',
          'release',
        ]);
      } finally {
        release.resolve();
        await Promise.allSettled([pending]);
        configureProxyTransport();
      }
    },
  );

  it.each(['new account', 'existing account'] as const)(
    'checks the GoDaddy Optional lookup after the queue for a %s',
    async (kind) => {
      const store = new MemoryDocStore();
      configureStore(store);
      await hydrateStores();
      await saveProxyProfile({ url: proxy.url, egressIp: proxy.ip });
      const current = { apiToken: 'fixture-pat' };
      if (kind === 'existing account')
        await createAccount(
          'godaddy',
          'Existing',
          current,
          'default',
          'godaddy',
        );
      const credentials = {
        ...current,
        customerId: '123456789',
        apiKey: 'fixture-key',
        apiSecret: 'fixture-secret',
      };
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      let acquired = 0;
      const { transport, commands } = scheduler(async () => {
        if (++acquired === (kind === 'new account' ? 2 : 1)) {
          entered.resolve();
          await release.promise;
        }
      });
      configureProxyTransport(transport);
      mock.fetch.mockImplementation(async () =>
        Response.json({ items: [], customerId: 'synthetic-uuid' }),
      );
      const pending =
        kind === 'new account'
          ? connectRegistrarAccount('godaddy', credentials, 'Candidate', true)
          : saveRegistrarCredentials('godaddy', credentials, 'godaddy', true);
      try {
        await Promise.race([
          entered.promise,
          pending.then(() => {
            throw new Error(
              'Expected the Optional lookup to wait for a lease.',
            );
          }),
        ]);
        if (kind === 'new account')
          await saveProxyProfile({
            url: 'https://replacement:fixture@1.1.1.1:8080/',
            egressIp: '1.0.0.1',
          });
        else
          await store.put('registrar-accounts', 'godaddy', {
            registrar: 'godaddy',
            id: 'godaddy',
            label: 'Existing',
            removed: true,
          });
        release.resolve();
        await expect(pending).rejects.toThrow(
          /route changed during validation/,
        );
        expect(mock.fetch).toHaveBeenCalledTimes(
          kind === 'new account' ? 1 : 0,
        );
        expect(await store.list('registrar-credentials')).toEqual(
          kind === 'new account' ? {} : { godaddy: current },
        );
        expect(commands.map(({ action }) => action)).toEqual(
          kind === 'new account'
            ? ['acquire', 'release', 'acquire', 'release']
            : ['acquire', 'release'],
        );
      } finally {
        release.resolve();
        await Promise.allSettled([pending]);
        configureProxyTransport();
      }
    },
  );

  it.each(['new market', 'replace credentials', 'link registrar'] as const)(
    'checks the captured market connection after the queue for %s',
    async (kind) => {
      const store = new MemoryDocStore();
      configureStore(store);
      await hydrateStores();
      await saveProxyProfile({ url: proxy.url, egressIp: proxy.ip });
      const existing = {
        apiKey: 'fixture-before',
        apiSecret: 'fixture-secret',
      };
      const next = { ...existing, apiKey: 'fixture-after' };
      if (kind === 'link registrar')
        await createAccount(
          'dynadot',
          'Registrar fixture',
          existing,
          'default',
          'dynadot',
        );
      if (kind !== 'new market') {
        await store.put('market-accounts', 'fixture', {
          id: 'fixture',
          market: kind === 'link registrar' ? 'dynadot' : 'afternic',
          label: 'Synthetic',
          proxyId: 'default',
          createdAt: 1,
          enabled: true,
        });
        await store.put('market-credentials', 'fixture', existing);
        await hydrateStores();
      }
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const { transport, commands } = scheduler(async () => {
        entered.resolve();
        await release.promise;
      });
      configureProxyTransport(transport);
      mock.fetch.mockImplementation(async () => Response.json({ result: [] }));
      const pending =
        kind === 'new market'
          ? connectMarketAccount(
              'afternic',
              next,
              'Candidate',
              'fixture',
              null,
              true,
            )
          : kind === 'replace credentials'
            ? saveMarketCredentials('fixture', next)
            : linkMarketAccount('fixture', 'dynadot');
      try {
        await Promise.race([
          entered.promise,
          pending.then(() => {
            throw new Error('Expected market validation to wait for a lease.');
          }),
        ]);
        if (kind === 'link registrar')
          await store.put('registrar-credentials', 'dynadot', next);
        else
          await saveProxyProfile({
            url: 'https://replacement:fixture@1.1.1.1:8080/',
            egressIp: '1.0.0.1',
          });
        release.resolve();
        await expect(pending).rejects.toThrow(/changed during validation/i);
        expect(mock.options).toHaveLength(0);
        expect(await store.get('market-credentials', 'fixture')).toEqual(
          kind === 'new market' ? null : existing,
        );
        expect(
          (await store.get('market-accounts', 'fixture')) ?? {},
        ).not.toHaveProperty('registrarAccountId');
        expect(commands.map(({ action }) => action)).toEqual([
          'acquire',
          'release',
        ]);
      } finally {
        release.resolve();
        await Promise.allSettled([pending]);
        configureProxyTransport();
      }
    },
  );

  it('keeps a saved request unsent when a single-writer store rotates credentials during enablement', async () => {
    const store = new MemoryDocStore();
    configureStore(store);
    await hydrateStores();
    await saveProxyProfile({ url: proxy.url, egressIp: proxy.ip });
    await createAccount(
      'namecheap',
      'Fixture',
      { username: 'fixture', apiKey: 'synthetic-before' },
      'default',
      'namecheap',
    );
    const { transport, commands } = scheduler();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const read = store.get.bind(store);
    let paused = false;
    const spy = vi.spyOn(store, 'get').mockImplementation(async (ns, key) => {
      if (
        ns === 'registrars' &&
        key === 'disabled' &&
        commands.some(({ action }) => action === 'acquire') &&
        paused === false
      ) {
        paused = true;
        entered.resolve();
        await release.promise;
      }
      return read(ns, key);
    });
    configureProxyTransport(transport);
    mock.fetch.mockResolvedValue(
      new Response(
        '<ApiResponse Status="OK"><CommandResponse><DomainGetListResult></DomainGetListResult><Paging><TotalItems>0</TotalItems><CurrentPage>1</CurrentPage><PageSize>100</PageSize></Paging></CommandResponse></ApiResponse>',
      ),
    );
    const pending = testRegistrarAccount('namecheap', 'namecheap');
    try {
      await Promise.race([
        entered.promise,
        pending.then(() => {
          throw Error('Expected to pause during final enablement.');
        }),
      ]);
      await store.put('registrar-credentials', 'namecheap', {
        username: 'fixture',
        apiKey: 'synthetic-after',
      });
      release.resolve();
      await expect(pending).rejects.toThrow(/connection changed/);
      expect(mock.options).toHaveLength(0);
      expect(mock.fetch).not.toHaveBeenCalled();
      expect(commands.map(({ action }) => action)).toEqual([
        'acquire',
        'release',
      ]);
    } finally {
      release.resolve();
      await Promise.allSettled([pending]);
      spy.mockRestore();
      configureProxyTransport();
    }
  });

  it.each(['before tunnel handoff', 'after tunnel handoff'] as const)(
    'keeps the saved auto-renew dispatch contract when the credential changes %s',
    async (stage) => {
      const store = new MemoryDocStore();
      configureStore(store);
      await hydrateStores();
      await saveProxyProfile({ url: proxy.url, egressIp: proxy.ip });
      const original = { username: 'fixture', apiToken: 'synthetic-original' };
      await createAccount('namecom', 'Fixture', original, 'default', 'namecom');
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const stop = async () => {
        entered.resolve();
        await release.promise;
      };
      const { transport, commands } = scheduler(
        stage === 'before tunnel handoff' ? stop : undefined,
      );
      configureProxyTransport(transport);
      mock.fetch.mockImplementation(async () => {
        if (stage === 'after tunnel handoff') await stop();
        return Response.json({
          domainName: 'fixture.ai',
          autorenewEnabled: true,
        });
      });

      const pending = setAutoRenewCached(
        'namecom',
        'fixture.ai',
        true,
        undefined,
        'namecom',
      );
      try {
        await Promise.race([
          entered.promise,
          pending.then(() => {
            throw new Error('Expected the saved mutation to pause.');
          }),
        ]);
        await store.put('registrar-credentials', 'namecom', {
          ...original,
          apiToken: 'synthetic-replacement',
        });
        release.resolve();
        if (stage === 'before tunnel handoff') {
          await expect(pending).rejects.toThrow(/connection changed/i);
          expect(mock.options).toHaveLength(0);
          expect(mock.fetch).not.toHaveBeenCalled();
        } else {
          await expect(pending).resolves.toMatchObject({ success: true });
          expect(mock.fetch).toHaveBeenCalledOnce();
        }
        expect(commands.map(({ action }) => action)).toEqual([
          'acquire',
          'release',
        ]);
      } finally {
        release.resolve();
        await Promise.allSettled([pending]);
        configureProxyTransport();
      }
    },
  );
});

it.each([
  'https://unlisted.example/',
  'http://api.namecheap.com/',
  'https://api.namecheap.com:8080/',
  'https://api.namecheap.com.example/',
])(
  'rejects unapproved destinations before opening a transport (%s)',
  async (url) => {
    for (const send of [workerProxyFetch, createWorkerProxyFetch({})]) {
      await expect(send(proxy, url, {})).rejects.toThrow(/destination/i);
    }
    expect(mock.options).toHaveLength(0);
    expect(mock.fetch).not.toHaveBeenCalled();
  },
);
