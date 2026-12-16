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
