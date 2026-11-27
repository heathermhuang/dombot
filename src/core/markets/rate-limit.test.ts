import { describe, expect, it } from 'vitest';
import { RateLimiter, type Clock } from './rate-limit';

function fakeClock(): Clock & { slept: number[] } {
  let now = 0;
  const slept: number[] = [];
  return {
    slept,
    now: () => now,
    sleep: async (ms) => {
      slept.push(ms);
      now += ms;
    },
  };
}

describe('a shared request budget', () => {
  it('draws from the same budget through take and run', async () => {
    const clock = fakeClock();
    const limiter = new RateLimiter(clock, 2);
    await limiter.take();
    expect(await limiter.run(async () => 'first')).toBe('first');
    expect(clock.slept).toEqual([]);
    expect(await limiter.run(async () => 'second')).toBe('second');
    expect(clock.slept).toEqual([30_000]);
  });

  it.each([
    ['30', 30_000],
    ['1.5', 1500],
    ['0', 60_000],
    ['-2', 60_000],
    ['Infinity', 60_000],
    ['1e306', 60_000],
    ['1e13', 60_000],
    ['Wed, 21 Oct 2026 07:28:00 GMT', 60_000],
    [null, 60_000],
  ])('pauses the shared limiter for Retry-After %s', async (header, delay) => {
    const clock = fakeClock();
    const limiter = new RateLimiter(clock, 60);
    limiter.pauseForRetryAfter(
      new Headers(header === null ? undefined : { 'Retry-After': header }),
      60_000,
    );
    await limiter.take();
    expect(clock.slept).toEqual([delay]);
  });
});

describe('market cooldown deadlines', () => {
  it('waits through a long valid cooldown in timer-sized intervals', async () => {
    const clock = fakeClock();
    const limiter = new RateLimiter(clock, 60);
    limiter.pauseForRetryAfter(new Headers({ 'Retry-After': '3000000' }));
    await limiter.take();
    expect(clock.slept).toEqual([2_147_483_647, 852_516_353]);
    expect(clock.now()).toBe(3_000_000_000);
  });

  it('retains an existing cooldown when a direct pause is not finite', async () => {
    const clock = fakeClock();
    const limiter = new RateLimiter(clock, 60);
    limiter.pause(5000);
    limiter.pause(NaN);
    await limiter.take();
    expect(clock.slept).toEqual([5000]);
  });
});

/** A promise and the function that settles it. */
function deferred<T = void>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('a serial limiter', () => {
  it('sends one request at a time, and keeps going after a failure', async () => {
    const limiter = new RateLimiter(fakeClock(), 60, { serial: true });
    const events: string[] = [];
    const first = deferred();
    const a = limiter.run(async () => {
      events.push('a start');
      await first.promise;
      events.push('a end');
      throw new Error('a failed');
    });
    const b = limiter.run(async () => {
      events.push('b start');
      return 'b';
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(events).toEqual(['a start']);
    first.resolve();
    await expect(a).rejects.toThrow('a failed');
    expect(await b).toBe('b');
    expect(events).toEqual(['a start', 'a end', 'b start']);
  });

  it('lets requests overlap when it isn’t serial', async () => {
    const limiter = new RateLimiter(fakeClock(), 60);
    const events: string[] = [];
    const first = deferred();
    const a = limiter.run(async () => {
      events.push('a start');
      await first.promise;
    });
    const b = limiter.run(async () => {
      events.push('b start');
    });
    await b;
    expect(events).toEqual(['a start', 'b start']);
    first.resolve();
    await a;
  });
});
