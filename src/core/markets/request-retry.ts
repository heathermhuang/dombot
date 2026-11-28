import type { Clock } from './rate-limit';

interface RetryOptions {
  clock: Clock;
  maxRetries?: number;
  baseDelayMs?: number;
  /** Return 'paced' when the shared limiter already owns the wait. */
  onFailure: (error: unknown) => 'stop' | 'backoff' | 'paced';
}

/** One attempt budget and exponential schedule, with admission owned by each adapter. */
export async function retryMarketRequest<T>(
  send: () => Promise<T>,
  { clock, maxRetries, baseDelayMs = 2000, onFailure }: RetryOptions,
): Promise<T> {
  const budget = maxRetries ?? 3;
  for (let attempt = 0; ; attempt++) {
    try {
      return await send();
    } catch (error) {
      if (!(attempt < budget)) throw error;
      const decision = onFailure(error);
      if (decision === 'stop') throw error;
      if (decision === 'backoff') await clock.sleep(baseDelayMs * 2 ** attempt);
    }
  }
}
