import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { onboardingScript } from './on-demand-views';

async function submit(
  result: unknown,
  ok = true,
  registrar = 'dynadot',
  guided = false,
) {
  let handler!: (event: { preventDefault: () => void }) => Promise<void>;
  let cancel = () => {};
  const timers = new Map<number, () => Promise<void>>();
  const button = { disabled: true };
  const stop = {
    hidden: true,
    addEventListener: (_: string, callback: () => void) => {
      cancel = callback;
    },
  };
  const status = { textContent: '' };
  const select = { value: registrar, addEventListener: vi.fn() };
  const form = {
    action: '/w/stable/api/connectRegistrarAccount',
    dataset: { base: '/w/stable', continueSetup: guided ? 'true' : undefined },
    reportValidity: () => true,
    reset: vi.fn(),
    querySelector: (selector: string) =>
      selector.startsWith('select')
        ? select
        : selector.startsWith('button')
          ? button
          : selector === '[data-stop-wait]'
            ? stop
            : status,
    querySelectorAll: () => [],
    addEventListener: (_: string, callback: typeof handler) => {
      handler = callback;
    },
  };
  const assign = vi.fn();
  const replies = Array.isArray(result) ? [...result] : [result];
  const fetch = vi.fn(async (...args: [string, { body: string }]) => {
    void args;
    const current = replies.shift();
    return { ok, json: async () => current };
  });
  runInNewContext(onboardingScript, {
    document: { querySelectorAll: () => [], querySelector: () => form },
    window: { addEventListener: vi.fn() },
    Date: { now: () => 0 },
    setTimeout: (cb: () => Promise<void>, ms: number) => {
      timers.set(ms, cb);
      return ms;
    },
    clearTimeout: (ms: number) => timers.delete(ms),
    FormData: class {
      *[Symbol.iterator]() {
        yield [registrar + '.apiKey', 'retained-key'];
      }
    },
    fetch,
    location: { assign },
  });
  const send = () => handler({ preventDefault: vi.fn() });
  await send();
  return { button, stop, cancel, status, assign, fetch, timers, send };
}
const denied = {
  result: { success: false, status: 401, message: 'Key rejected' },
};
const saved = {
  result: { success: true, account: { id: 'new', registrar: 'dynadot' } },
};
describe('first registrar browser submission', () => {
  it('waits only for a structured rejection and allows stopping without losing input', async () => {
    const s = await submit(denied);
    expect(s.status.textContent).toContain(
      'Dynadot has not accepted this key yet',
    );
    expect(s.stop.hidden).toBe(false);
    await s.send();
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect([...s.timers.keys()]).toEqual([30000]);
    s.cancel();
    expect(s.timers.size).toBe(0);
    expect(s.button.disabled).toBe(false);
    expect(s.assign).not.toHaveBeenCalled();
  });
  it('syncs only the newly saved account after activation and verifies its holdings', async () => {
    const s = await submit([
      denied,
      saved,
      { result: {} },
      {
        result: [
          {
            name: 'dynadot',
            accountId: 'new',
            enabled: true,
            sync: { lastSyncedAt: 1, lastError: null, domainCount: 2 },
          },
        ],
      },
    ]);
    await s.timers.get(30000)!();
    expect(s.fetch.mock.calls.map(([url]) => url.split('/').pop())).toEqual([
      'connectRegistrarAccount',
      'connectRegistrarAccount',
      'syncRegistrar',
      'getRegistrarMetadata',
    ]);
    expect(JSON.parse(s.fetch.mock.calls[1][1].body).args).toEqual([
      'dynadot',
      { apiKey: 'retained-key' },
    ]);
    expect(JSON.parse(s.fetch.mock.calls[2][1].body).args).toEqual([
      'dynadot',
      'new',
    ]);
    expect(s.assign).toHaveBeenCalledExactlyOnceWith('/w/stable/');
  });
  it('returns to the guide only after confirming the new holdings', async () => {
    const s = await submit(
      [
        saved,
        { result: {} },
        {
          result: [
            {
              name: 'dynadot',
              accountId: 'new',
              enabled: true,
              sync: { lastSyncedAt: 1, lastError: null, domainCount: 2 },
            },
          ],
        },
      ],
      true,
      'dynadot',
      true,
    );
    expect(s.assign).toHaveBeenCalledExactlyOnceWith('/account/setup');
  });
  it('keeps a saved account on sync failure without repeating creation', async () => {
    const s = await submit(saved);
    expect(s.assign).toHaveBeenCalledExactlyOnceWith(
      '/w/stable/#/settings?tab=registrars&account=new',
    );
    expect(s.timers.size).toBe(0);
    expect(s.button.disabled).toBe(true);
  });
  it('shows other registrar failures without redirecting', async () => {
    const state = await submit(
      { result: { success: false, message: 'Access denied' } },
      true,
      'gandi',
    );
    expect(state.assign).not.toHaveBeenCalled();
    expect(state.status.textContent).toBe('Access denied');
  });
  it('does not retry HTTP errors, malformed replies or forbidden credentials', async () => {
    for (const [reply, ok] of [
      [{ error: '401 Unauthorized' }, false],
      [{ result: null }, true],
      [{ result: { success: false, status: 403 } }, true],
    ] as const) {
      const state = await submit(reply, ok);
      expect(state.assign).not.toHaveBeenCalled();
      expect(state.timers.size).toBe(0);
      expect(state.button.disabled).toBe(false);
      expect(state.status.textContent.length).toBeGreaterThan(0);
    }
  });
});
