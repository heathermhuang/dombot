// A per-account request budget for market APIs. Sync, a bulk edit and
// per-domain stats can all run at once for the same account, so the budget
// is shared by account key, not owned by one client instance. Each market's
// client sets its own rate (Afternic publishes 150 a minute; Sedo doesn't
// say).

// Common timer implementations narrow delays outside a signed 32-bit count.
const MAX_TIMER_DELAY_MS = 2_147_483_647;

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export interface RateLimiterOptions {
  /**
   * One request in flight at a time, for an API that answers a second one
   * with a 429 (Dynadot on a Regular account): `run` waits until the one
   * before has finished, its answer read.
   */
  serial?: boolean;
}

/**
 * A token bucket: holds up to `capacity` requests and refills evenly over a
 * minute, so a burst can use the whole budget and steady use stays under it.
 */
export class RateLimiter {
  private readonly serial: boolean;
  private tokens: number;
  private last: number;
  private queue: Promise<void> = Promise.resolve();
  /** The request in flight on a serial limiter. */
  private inFlight: Promise<void> = Promise.resolve();
  /** Earliest time the next request may go, after a 429's Retry-After. */
  private pausedUntil = 0;

  constructor(
    private readonly clock: Clock,
    private readonly capacity: number,
    options: RateLimiterOptions = {},
  ) {
    this.tokens = capacity;
    this.last = clock.now();
    this.serial = options.serial ?? false;
  }

  /**
   * Wait for a turn, then send `request`. On a serial limiter the next
   * request waits for this one to settle, so `request` should read the
   * whole answer before it resolves.
   */
  run<T>(request: () => Promise<T>): Promise<T> {
    if (!this.serial) return this.take().then(request);
    const turn = this.inFlight.then(() => this.take()).then(request);
    this.inFlight = turn.then(
      () => undefined,
      () => undefined,
    );
    return turn;
  }

  /** Resolves when a request may be sent. Callers are served in order. */
  take(): Promise<void> {
    const turn = this.queue.then(() => this.waitForToken());
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  /** Stop everyone until `ms` from now (the server said to back off). */
  pause(ms: number): void {
    this.extendPause(ms);
  }

  /** Apply a numeric Retry-After once the caller has classified its response. */
  pauseForRetryAfter(headers: Headers, fallbackMs?: number): void {
    const ms = Number(headers.get('Retry-After')) * 1000;
    if (ms > 0 && this.extendPause(ms)) return;
    if (fallbackMs !== undefined) this.pause(fallbackMs);
  }

  private extendPause(ms: number): boolean {
    const deadline = this.clock.now() + ms;
    // Keep fractional seconds while rejecting deadlines without millisecond precision.
    if (!Number.isSafeInteger(Math.ceil(deadline))) return false;
    this.pausedUntil = Math.max(this.pausedUntil, deadline);
    return true;
  }

  private refill(): void {
    const now = this.clock.now();
    const perMs = this.capacity / 60_000;
    this.tokens = Math.min(
      this.capacity,
      this.tokens + (now - this.last) * perMs,
    );
    this.last = now;
  }

  private async waitForToken(): Promise<void> {
    for (;;) {
      const paused = this.pausedUntil - this.clock.now();
      if (paused > 0) {
        await this.clock.sleep(Math.min(paused, MAX_TIMER_DELAY_MS));
        continue;
      }
      this.refill();
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      await this.clock.sleep(
        Math.ceil((1 - this.tokens) * (60_000 / this.capacity)),
      );
    }
  }
}

const shared = new Map<string, RateLimiter>();

/** The limiter for `key` (market and account), created on first use. */
export function sharedLimiter(
  key: string,
  create: () => RateLimiter,
): RateLimiter {
  let limiter = shared.get(key);
  if (!limiter) {
    limiter = create();
    shared.set(key, limiter);
  }
  return limiter;
}
