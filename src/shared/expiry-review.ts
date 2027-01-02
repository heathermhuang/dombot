import { z } from 'zod';
import { isDomainKey } from './domain-name';
export const expiryBatchSize = 8;
const domain = z
  .string()
  .min(3)
  .max(253)
  .refine((d) => isDomainKey(d) && !d.includes('_') && d === d.toLowerCase());
export const expirySelection = z
  .array(domain)
  .min(1)
  .max(expiryBatchSize)
  .refine((names) => new Set(names).size === names.length);
export const expiryDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (s) =>
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().slice(0, 10) === s,
  );
export const expiryChange = z
  .object({ domain, date: expiryDay, addedAt: z.number().int().nonnegative() })
  .strict();
export const expiryReviewRequest = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('check'), names: expirySelection }).strict(),
  z
    .object({
      mode: z.literal('save'),
      items: z
        .array(
          z
            .object({ domain, date: expiryDay, proof: z.string().max(320) })
            .strict(),
        )
        .min(1)
        .max(expiryBatchSize),
    })
    .strict(),
]);
export type ExpiryResult = {
  domain: string;
  date?: string;
  source?: 'RDAP' | 'WHOIS';
  proof?: string;
  reason?: string;
};
