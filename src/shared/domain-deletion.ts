import { z } from 'zod';
import { toAscii } from './domain-name';

export const DOMAIN_DELETION_RECEIPT_HEADER =
  'X-Dombot-Domain-Deletion-Receipt';
export const DOMAIN_DELETION_RECEIPT_VERSION = '1';
const DOMAIN_DELETION_LIMIT = 2000;

export const domainDeletionArgsSchema = z.tuple([
  z.array(z.string().trim().min(1).max(253)).min(1).max(DOMAIN_DELETION_LIMIT),
]);

const receiptPrefix = DOMAIN_DELETION_RECEIPT_VERSION + ':';

export function domainDeletionReceipt(requested: string[], removed: string[]) {
  const names = new Set(removed);
  return (
    receiptPrefix +
    requested.map((name) => (names.has(toAscii(name)) ? '1' : '0')).join('')
  );
}

export function readDomainDeletionReceipt(
  receipt: string | null,
  requested: string[],
) {
  if (!receipt?.startsWith(receiptPrefix)) return null;
  const marks = receipt.slice(receiptPrefix.length);
  if (marks.length !== requested.length || /[^01]/.test(marks)) return null;
  return new Set(requested.filter((_, index) => marks[index] === '1'));
}
