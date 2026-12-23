import { z } from 'zod';

export const cappedRenewal = z.tuple([
  z
    .object({
      registrar: z.literal('porkbun'),
      accountId: z.string().min(1).max(100),
      domainName: z
        .string()
        .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.com$/),
    })
    .strict(),
  z
    .object({
      kind: z.literal('renew'),
      operationId: z.uuid(),
      years: z.literal(1),
      currency: z.literal('USD'),
      maxPriceMinor: z.number().int().positive().max(100_000_000),
    })
    .strict(),
]);

const marketWrites = new Set([
  'writeMarketListings',
  'deleteMarketListings',
  'startMarketBulk',
  'relistMarketListings',
  'setMarketSaleAuthCode',
  'requestMarketVerification',
  'setDomainSpellings',
]);

export function transactionPolicy(
  name: string,
  args: unknown[],
): 'deny' | 'approve' | 'routine' | 'continue' {
  if (name === 'ownerTransaction') return 'deny';
  if (
    name === 'stepBulk' ||
    name === 'advanceMarketBulk' ||
    name === 'getBulkJob'
  )
    return 'continue';
  // A list of names cannot bind a later read of mutable asking prices.
  if (
    name === 'pushMarketPrices' ||
    (name === 'startMarketBulk' &&
      (args[1] as { kind?: string } | undefined)?.kind === 'pushAskingPrices')
  )
    return 'deny';
  if (
    name === 'setMarketSaleAuthCode' &&
    typeof args[2] === 'string' &&
    !args[2].trim()
  )
    return 'deny';
  if (marketWrites.has(name)) return 'approve';
  if (
    name === 'importDomains' &&
    Array.isArray(args[0]) &&
    args[0].some((row) => row?.spelling)
  )
    return 'approve';
  if (name !== 'applyDomainOp' && name !== 'startBulk') return 'routine';
  const op = args[1] as { kind?: string; locked?: unknown } | undefined;
  if (op?.kind === 'renew')
    return name === 'applyDomainOp' && cappedRenewal.safeParse(args).success
      ? 'approve'
      : 'deny';
  if (
    op?.kind === 'privacy' ||
    op?.kind === 'autoRenew' ||
    (op?.kind === 'lock' && op.locked === true)
  )
    return 'routine';
  if (name === 'startBulk' && op?.kind === 'authCode') return 'deny';
  const targets = name === 'applyDomainOp' ? [args[0]] : args[0];
  return Array.isArray(targets) &&
    targets.length &&
    targets.every(
      (t) =>
        t &&
        typeof t.accountId === 'string' &&
        t.accountId.length &&
        typeof t.domainName === 'string' &&
        t.domainName.length,
    )
    ? 'approve'
    : 'deny';
}
