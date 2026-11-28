import { PUBLIC_SALE_AVAILABILITY_SQL } from '../shared/read-public-sale';
import {
  salesControlClockToleranceMs,
  type DomainControlLease,
} from '../shared/sales-domain-control';
import type { SalesStore } from './sales-store';

export async function readSalesControlLease(store: SalesStore, domain: string) {
  const hash = await store.hash('domain', domain);
  const now = Date.now();
  return store.db
    .prepare(
      `SELECT c.proof_id,c.epoch,c.observed_at,c.expires_at
       FROM sales_control_leases c JOIN sale_drafts d ON d.id=c.listing_id
       WHERE d.domain_hash=? AND c.domain_hash=d.domain_hash
         AND c.revoked_at IS NULL AND c.observed_at<=? AND c.expires_at>?`,
    )
    .bind(hash, now + salesControlClockToleranceMs, now)
    .first<{
      proof_id: string;
      epoch: number;
      observed_at: number;
      expires_at: number;
    }>();
}

export async function recordSalesControlLease(
  store: SalesStore,
  lease: DomainControlLease,
  now: number,
): Promise<'accepted' | 'stale' | 'domain-mismatch'> {
  const saved = await store.get(lease.listing);
  if (saved.draft.domain !== lease.domain) return 'domain-mismatch';
  const old = await store.db
    .prepare('SELECT * FROM sales_control_leases WHERE listing_id=?')
    .bind(lease.listing)
    .first<{
      epoch: number;
      review_after: number;
      observed_at: number;
      proof_id: string;
      expires_at: number;
      revoked_at: number | null;
    }>();
  if (
    old &&
    (old.epoch > lease.epoch ||
      (old.epoch === lease.epoch && old.observed_at >= lease.observedAt))
  ) {
    return old.epoch === lease.epoch &&
      old.observed_at === lease.observedAt &&
      old.proof_id === lease.proofId &&
      old.expires_at === lease.expiresAt &&
      (old.revoked_at === null) === lease.valid
      ? 'accepted'
      : 'stale';
  }

  const hash = await store.hash('domain', lease.domain);
  const previouslyRequiredReview = old?.review_after ?? 0;
  const newReviewRequired = lease.reviewAfter > previouslyRequiredReview;
  const suspend = !lease.valid || newReviewRequired;
  // New loss also invalidates pending publication reviews on private drafts.
  const invalidateReview = newReviewRequired || !old || old.revoked_at === null;
  await store.atomic([
    ...store.guard(
      'EXISTS(SELECT 1 FROM sale_drafts WHERE id=? AND domain_hash=?)',
      [lease.listing, hash],
    ),
    ...store.guard(
      old
        ? 'EXISTS(SELECT 1 FROM sales_control_leases WHERE listing_id=? AND epoch=? AND observed_at=? AND revoked_at IS ?)'
        : 'NOT EXISTS(SELECT 1 FROM sales_control_leases WHERE listing_id=?)',
      old
        ? [lease.listing, old.epoch, old.observed_at, old.revoked_at]
        : [lease.listing],
    ),
    store.db
      .prepare(
        'INSERT INTO sales_control_leases(listing_id,domain_hash,proof_id,epoch,review_after,observed_at,expires_at,revoked_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(listing_id) DO UPDATE SET domain_hash=excluded.domain_hash,proof_id=excluded.proof_id,epoch=excluded.epoch,review_after=excluded.review_after,observed_at=excluded.observed_at,expires_at=excluded.expires_at,revoked_at=excluded.revoked_at',
      )
      .bind(
        lease.listing,
        hash,
        lease.proofId,
        lease.epoch,
        Math.max(lease.reviewAfter, previouslyRequiredReview),
        lease.observedAt,
        lease.expiresAt,
        lease.valid ? null : now,
      ),
    suspend
      ? store.db
          .prepare(
            `UPDATE sale_drafts SET
             availability=CASE WHEN availability IN (${PUBLIC_SALE_AVAILABILITY_SQL}) THEN 'ownership-uncertain' ELSE availability END,
             control_expires_at=0,operational_revision=?
           WHERE id=? AND (?=1 OR availability IN (${PUBLIC_SALE_AVAILABILITY_SQL}))`,
          )
          .bind(crypto.randomUUID(), lease.listing, invalidateReview ? 1 : 0)
      : store.db
          .prepare(
            `UPDATE sale_drafts SET control_expires_at=? WHERE id=? AND availability IN (${PUBLIC_SALE_AVAILABILITY_SQL})`,
          )
          .bind(lease.expiresAt, lease.listing),
  ]);
  return 'accepted';
}
