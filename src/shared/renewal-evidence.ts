import { z } from 'zod';
import { isDomainKey, toAscii } from './domain-name';
import { isCurrencyCode, CURRENCIES } from './currencies';

const date = z
  .number()
  .int()
  .positive()
  .safe()
  .refine((t) => t <= Date.now() + 60_000 && t >= Date.UTC(1990, 0, 1));
const amount = z.number().positive().max(1e10);
export const evidenceSchema = z
  .object({
    kind: z.enum(['paid', 'notice', 'external', 'snapshot']),
    amount,
    currency: z.string().refine(isCurrencyCode),
    at: date,
    until: z.number().int().positive().safe().optional(),
  })
  .strict()
  .refine(
    (x) =>
      isCurrencyCode(x.currency) &&
      Number(x.amount.toFixed(CURRENCIES[x.currency])) === x.amount,
    'Invalid currency precision',
  )
  .refine(
    (r) =>
      r.kind === 'notice'
        ? !!r.until && r.until > r.at && r.until - r.at <= 120 * 86400000
        : r.until === undefined,
    'Provide an upcoming deadline within 120 days',
  );
export type Evidence = z.infer<typeof evidenceSchema>;
export const evidenceLabels = {
  paid: 'Last paid',
  notice: 'Upcoming renewal',
  external: 'External estimate',
  snapshot: 'Dashboard observation',
} as const;
export const domainPattern = z
  .string()
  .max(253)
  .refine((v) => isDomainKey(v) && toAscii(v) === v);
export const candidateSchema = z
  .object({ name: domainPattern, record: evidenceSchema })
  .strict();
export type Candidate = z.infer<typeof candidateSchema>;
const key = z.string().min(1).max(550);
export const evidenceAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({ action: z.literal('add'), key, record: evidenceSchema }),
  z.object({ action: z.literal('remove'), key, record: evidenceSchema }),
  z.object({ action: z.literal('tianhu'), key, enable: z.boolean() }),
  z.object({ action: z.literal('compare'), key, enable: z.boolean() }),
  z.object({ action: z.literal('inbox'), enable: z.boolean() }),
  z.object({ action: z.literal('dismiss'), row: candidateSchema }),
  z.object({
    action: z.literal('receive'),
    token: z.string().regex(/^[a-f0-9]{24}$/),
    rows: z.array(candidateSchema).min(1).max(100),
  }),
]);
export type EvidenceAction = z.infer<typeof evidenceAction>;
export type Inbox = {
  token?: string;
  pending: Candidate[];
  watching: string[];
  tianhu?: string[];
};
export type Reference = {
  premium: boolean | null;
  checked: number;
  standard?: number;
  fetched?: number;
  error?: boolean;
  attempted?: number;
  previous?: number;
};
export const tianhuResult = z
  .object({
    premium: z.boolean(),
    renewal: z.number().positive().max(1_000_000).nullable(),
  })
  .strict();
export type TianhuResult = z.infer<typeof tianhuResult>;
export type TianhuCheck = {
  attempted: number;
  error?: boolean;
  quote?: TianhuResult & { checked: number };
};
export type EvidenceView = {
  tianhu?: TianhuCheck;
  tianhuEstimate?: boolean;
  tianhuExpired?: boolean;
  previousQuote?: { amount: number; currency: string; at?: number };
  savedQuote?: {
    source: string;
    amount: number;
    currency: string;
    at?: number;
  };
  records?: Evidence[];
  reference?: Reference;
  conflict?: boolean;
  lastPaid?: Evidence;
  upcoming?: Evidence;
  confidence?:
    'manual' | 'current' | 'historical' | 'estimated' | 'unavailable';
};

// Only explicit one-year line items. Never spread a total across names.
export function parseRenewalLines(input: string, at: number): Candidate[] {
  if (input.length > 262144) return [];
  const text = input.replace(/\s+/g, ' ').trim();
  const result: Candidate[] = [];
  const add = (
    name: string,
    price: string,
    currency: string,
    kind: Evidence['kind'] = 'paid',
    until?: number,
  ) => {
    if (!/^([0-9]+|[0-9]{1,3}(,[0-9]{3})+)([.][0-9]+)?$/.test(price)) return;
    const value = candidateSchema.safeParse({
      name: toAscii(name),
      record: {
        at,
        amount: Number(price.replaceAll(',', '')),
        currency,
        kind,
        ...(kind === 'notice' ? { until } : {}),
      },
    });
    if (
      value.success &&
      !result.some((x) => JSON.stringify(x) === JSON.stringify(value.data)) &&
      result.length < 100
    )
      result.push(value.data);
  };
  const money = (c: string) =>
    c === '$' ? 'USD' : c === '€' ? 'EUR' : c === '£' ? 'GBP' : c.toUpperCase();
  for (const m of text.matchAll(
    /(?:^|\s)([a-z0-9.-]{3,253})\s*-\s*Domain Renewal 1 year\s*\(([$€£])([\d,.]+)\)\s*\2\3(?=\s|$)/gi,
  ))
    add(m[1], m[3], money(m[2]));
  for (const m of text.matchAll(
    /\bDomain Renewal\s+([a-z0-9.-]{3,253})\s+1\s+1 year\s+([$€£])([\d,.]+)\s+\2\3(?=\s|$)/gi,
  ))
    add(m[1], m[3], money(m[2]));
  for (const m of text.matchAll(
    /Product Renewal Duration Price\s+([a-z0-9.-]{3,253})\s+1 year\s+([$€£])([\d,.]+)\s+ICANN Fee/gi,
  ))
    if (/Final Cost/i.test(text)) add(m[1], m[3], money(m[2]));
  // A bundled total, even for two names on the same TLD, is never a
  // per-name rate. The message's five-day window is the only known deadline.
  const single =
    /domain\(s\)\s*-\s*([a-z0-9.-]{3,253})\s+The total price to renew is:\s*([$€£])([\d,.]+)(?=\s|$)/i.exec(
      text,
    );
  if (
    single &&
    /within 5 days/i.test(text) &&
    (text.match(/The total price to renew is:/gi) ?? []).length === 1
  )
    add(single[1], single[3], money(single[2]), 'notice', at + 5 * 86400000);
  for (const line of input.split(/\r?\n/)) {
    const m =
      /^(?:domain )?renewal\s*[,|]\s*([a-z0-9.-]{3,253})\s*[,|]\s*1\s*[,|]\s*([A-Z]{3})\s*[,|]\s*(\d+(?:\.\d+)?)\s*$/i.exec(
        line.trim(),
      );
    if (m) add(m[1], m[3], money(m[2]));
    // Anchor every field to one line. No totals, transfer charges, bare
    // currency symbols, redirects or free-form interpretation.
    const item =
      /^(?:domain )?renewal (paid|receipt|notice|price change)\s*[:|,]\s*([a-z0-9.-]{3,253})\s*[|,]\s*1\s*(?:year|yr)\s*[|,]\s*([a-z]{3})\s+([0-9,.]+)(?:\s*[|,]\s*(?:due|until)\s+(\d{4}-\d\d-\d\d))?$/i.exec(
        line.trim(),
      );
    if (!item) continue;
    const [, event, name, code, charge, due] = item;
    if (/paid|receipt/i.test(event)) {
      if (!due) add(name, charge, money(code));
      continue;
    }
    if (!due) {
      if (/price change/i.test(event))
        add(name, charge, money(code), 'external');
      continue;
    }
    const end = Date.parse(due + 'T23:59:59.999Z');
    if (
      Number.isFinite(end) &&
      new Date(end).toISOString().slice(0, 10) === due
    )
      add(name, charge, money(code), 'notice', end);
  }
  return result;
}
