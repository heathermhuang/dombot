import { z } from 'zod';

export const salesRateLimitCodeSchema = z.enum([
  'E_RATE_LIMIT_EXCEEDED',
  'E_DAILY_LIMIT_EXCEEDED',
]);
export type SalesRateLimitCode = z.infer<typeof salesRateLimitCodeSchema>;
export const SALES_RATE_LIMIT_RETRY_MS = 3600_000;
