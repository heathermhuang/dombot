import { afterEach, expect, it, vi } from 'vitest';
import { submitFirstImport } from '../../hosted/submit-first-import';
const headers = { 'X-Setup-Reference': 'fixture', 'Retry-After': '30' };
const rows = [{ line: 1, domain: 'working.io', spelling: 'Working.io' }];
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('retries setup once after the requested delay, keeping the exact import', async () => {
  vi.useFakeTimers();
  const send = vi.fn(async () => new Response(null, { status: 503, headers }));
  vi.stubGlobal('fetch', send);
  const pending = vi.fn();
  const result = submitFirstImport('/import', rows, 'one', pending);
  await vi.advanceTimersByTimeAsync(29999);
  expect(send).toHaveBeenCalledTimes(1);
  expect(pending).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect((await result).status).toBe(503);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
});

it('does not replay an uncertain submission, a tenant error or a fresh sign-in requirement', async () => {
  const send = vi
    .fn()
    .mockRejectedValueOnce(Error('interrupted'))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 428, headers }));
  vi.stubGlobal('fetch', send);
  const pending = vi.fn();
  await expect(
    submitFirstImport('/import', rows, 'one', pending),
  ).rejects.toThrow('interrupted');
  for (const status of [503, 428])
    expect(
      (await submitFirstImport('/import', rows, 'one', pending)).status,
    ).toBe(status);
  expect(pending).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(3);
});

it('keeps small saves alive on navigation without exceeding the browser quota for larger batches', async () => {
  const send = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('/save');
    expect(init.method).toBe('POST');
    return Response.json({ result: {} });
  });
  vi.stubGlobal('fetch', send);
  await submitFirstImport('/save', rows, 'one', vi.fn());
  await submitFirstImport(
    '/save',
    Array(25).fill({ ...rows[0], notes: 'あ'.repeat(1000) }),
    'two',
    vi.fn(),
  );
  expect(send.mock.calls.map((c) => c[1].keepalive)).toEqual([true, false]);
});

it('fits imports with display spellings into the owner approval envelope', async () => {
  const { importBatchSize } = await import('../../hosted/submit-first-import');
  const long = Array(500).fill({ ...rows[0], notes: 'x'.repeat(4000) });
  const size = importBatchSize(long);
  expect(size).toBeLessThan(500);
  expect(
    JSON.stringify({
      args: [long.slice(0, size), { importId: crypto.randomUUID() }],
    }).length,
  ).toBeLessThan(128000);
  expect(importBatchSize([{ line: 1, domain: 'example.net' }])).toBe(2000);
});
