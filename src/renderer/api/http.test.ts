import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHttpApi } from './http';
import { IpcRequests } from '../../shared/ipc-requests';
import type { ApiMethodName } from '../../shared/ipc';
import {
  CONNECTION_RESULT_CONTRACT,
  CONNECTION_RESULT_HEADER,
} from '../../shared/connection-contract';

afterEach(() => vi.unstubAllGlobals());
beforeEach(() => vi.stubGlobal('document', { addEventListener: vi.fn() }));

it('does not interrupt app startup when bulk-job results require fresh authentication', async () => {
  vi.stubGlobal('window', {
    location: { pathname: '/w/11111111-1111-4111-8111-111111111111/' },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json(
        { error: 'Confirm your identity before continuing.' },
        { status: 428 },
      ),
    ),
  );
  await expect(createHttpApi().getBulkJob()).resolves.toBeNull();
});

it('keeps actionable bulk-job failures visible', async () => {
  vi.stubGlobal('window', { location: { pathname: '/' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({ error: 'Service unavailable' }, { status: 503 }),
    ),
  );
  await expect(createHttpApi().getBulkJob()).rejects.toThrow(
    'Service unavailable',
  );
});

it('loads actual exchange-rate rows from the workspace rate endpoint', async () => {
  const prefix = '/w/11111111-1111-4111-8111-111111111111';
  vi.stubGlobal('window', { location: { pathname: prefix + '/' } });
  const rates = { '2026-11-27': { rates: { USD: 1.21 } } };
  const fetcher = vi.fn<typeof fetch>(async (input) =>
    Response.json({
      result: String(input).endsWith('/getExchangeRates')
        ? rates
        : { preferredCurrency: 'USD', autoSyncIntervalMinutes: 10 },
    }),
  );
  vi.stubGlobal('fetch', fetcher);
  await expect(createHttpApi().getExchangeRates()).resolves.toEqual(rates);
  expect(fetcher.mock.calls[0][0]).toBe(prefix + '/api/getExchangeRates');
});

it('preserves positional holes, trims trailing optional arguments and negotiates connection replies', async () => {
  vi.stubGlobal('window', { location: { pathname: '/' } });
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({ result: {} }),
  );
  vi.stubGlobal('fetch', fetcher);
  const api = createHttpApi();
  const creds = { apiKey: 'fixture-key', apiSecret: 'fixture-secret' };
  await api.connectRegistrarAccount('dynadot', creds, undefined, true);
  await api.connectRegistrarAccount('dynadot', creds, undefined, undefined);
  expect(
    fetcher.mock.calls.map(([path, init]) => ({
      path,
      body: JSON.parse(String(init?.body)),
      contract: new Headers(init?.headers).get(CONNECTION_RESULT_HEADER),
    })),
  ).toEqual([
    {
      path: '/api/connectRegistrarAccount',
      body: { args: ['dynadot', creds, null, true] },
      contract: CONNECTION_RESULT_CONTRACT,
    },
    {
      path: '/api/connectRegistrarAccount',
      body: { args: ['dynadot', creds] },
      contract: CONNECTION_RESULT_CONTRACT,
    },
  ]);
});

it('uses every declared request name and sends ordinary operations to their corresponding route', async () => {
  const prefix = '/w/11111111-1111-4111-8111-111111111111';
  vi.stubGlobal('window', { location: { pathname: prefix + '/' } });
  const fetcher = vi.fn<typeof fetch>(async (input) =>
    Response.json({ result: String(input) }),
  );
  vi.stubGlobal('fetch', fetcher);
  const api = createHttpApi();
  const requests = Object.keys(IpcRequests) as ApiMethodName[];
  const overrides = new Set<ApiMethodName>([
    'showLogFile',
    'openExternal',
    'saveTextFile',
    'hydrateFromCache',
    'listPortfolio',
    'syncRegistrar',
    'getDomainDetail',
    'applyDomainOp',
    'startBulk',
    'getBulkJob',
    'stepBulk',
    'setRegistrarEnabled',
    'getMcpInfo',
  ]);
  expect(Object.keys(api).sort()).toEqual(
    [
      ...requests,
      'onBulkProgress',
      'onBulkFinished',
      'onApprovalsChanged',
      'onPortfolioChanged',
      'onSyncRequested',
      'onNavigateRequested',
    ].sort(),
  );
  for (const method of requests) {
    if (overrides.has(method)) continue;
    const invoke = api[method] as (...args: unknown[]) => Promise<unknown>;
    const url = prefix + '/api/' + method;
    await expect(
      invoke('wire-probe', undefined, false, undefined),
    ).resolves.toBe(url);
    expect(fetcher).toHaveBeenLastCalledWith(
      url,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ args: ['wire-probe', null, false] }),
      }),
    );
  }
  expect(fetcher).toHaveBeenCalledTimes(requests.length - overrides.size);
});

it.each([500, 503, 0])(
  'treats an interrupted renewal response as uncertain (%i)',
  async (status) => {
    vi.stubGlobal('window', { location: { pathname: '/' } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        if (!status) throw Error('connection lost');
        return Response.json({ error: 'Unavailable' }, { status });
      }),
    );
    const r = await createHttpApi().applyDomainOp(
      { domainName: 'fixture.example', registrar: 'dynadot' },
      { kind: 'renew', years: 1, operationId: crypto.randomUUID() },
    );
    expect(r.status).toBe('unknown');
    expect(r.message).toMatch(/check.*registrar/i);
  },
);
