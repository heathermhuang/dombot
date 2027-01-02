import { maxPortalRows, portalName } from '../shared/dynadot-portal';
import { summarySchema } from './renewal-review-summary';
import { z } from 'zod';
const time = z.number().int().nonnegative().safe();
const count = z.number().int().min(0).max(maxPortalRows);
const cents = z.number().int().positive().max(999999999);
const change = z.object({
  domain: portalName,
  at: time,
  before: cents,
  after: cents,
});
export const watchSchema = z.object({
  due: z.boolean(),
  total: count.optional(),
  checked: count,
  unsupported: count,
  errors: count,
  oldest: time,
  nearExpiry: z.boolean().optional(),
  next: time,
  changes: z.array(change).max(maxPortalRows),
});
export const renewalContinuationSchema = z.object({
  watch: watchSchema.optional(),
  review: summarySchema.optional(),
  remaining: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  unsupported: z.number().int().nonnegative().optional(),
  blocked: z.number().int().nonnegative().optional(),
  nextAt: z.number().finite().nonnegative().optional(),
  paused: z.boolean().optional(),
  disabled: z.boolean().optional(),
});
