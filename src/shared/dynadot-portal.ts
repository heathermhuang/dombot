import { z } from 'zod';
export const portalPath = '/platform-internal/dynadot-portal';

const observation = z
  .object({
    domain: z
      .string()
      .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:app|page)$/),
    expires: z.string().regex(/^\d{4}\/\d\d\/\d\d$/),
    // Only accept the visible renewal cell. Never read the appraisal or sale columns.
    cost: z
      .string()
      .regex(/^\$(?:\d{1,6}|[1-9]\d{0,2},\d{3})\.\d{2}\s*-\s*Renew$/),
  })
  .strict();
export const portalBatch = z
  .object({
    account: z.string().uuid(),
    observedAt: z.number().int().positive(),
    currency: z.literal('USD ($)'),
    term: z.literal('Cost for 1-year renewal (2 years for .ai)'),
    rows: z.array(observation).length(7),
  })
  .strict();
export type PortalBatch = z.infer<typeof portalBatch>;
