import type { MarketplaceBudgetDatabase } from '../marketplace-browser';

// Content fixtures always have room. The scan-budget suite exercises the
// actual reservation, concurrency and exhaustion paths with Miniflare D1.
export const availableBudget: MarketplaceBudgetDatabase = {
  prepare: () => ({
    bind: () => ({
      first: async <T>() => ({ attempts: 1 }) as T,
      run: async () => undefined,
    }),
  }),
};
