import { z } from 'zod';
import {
  expiryChange,
  expiryBatchSize,
  expirySelection,
} from '../../shared/expiry-review';
import { broadcastPortfolioChanged } from '../events';
import { getImportedDomains, putImportedDomains } from './imported-domains';
import { planImport } from './domain-import';
import { cachedRegistrationLookup } from './registration-lookup';
import { isFreshRegistrationObservation } from '../../shared/registration-observation';
import { ownershipByDomain, standingOf } from '../../shared/ownership';
import { importedRow } from '../../shared/imported-domains';
import { listEvents } from './domain-events';
import { marketSales } from './markets/sync';

const schema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('check'), names: expirySelection }).strict(),
  z
    .object({
      mode: z.literal('save'),
      items: z.array(expiryChange).min(1).max(expiryBatchSize),
    })
    .strict(),
]);

// Called under the tenant state lock. Never create an import, take over
// a registrar row, or write back a stale copy of the other fields.
export function reviewExpiries(raw: unknown, now = Date.now()) {
  const result = schema.safeParse(raw);
  if (!result.success) return null;
  const input = result.data;
  const names =
    input.mode === 'check' ? input.names : input.items.map((r) => r.domain);
  if (new Set(names).size !== names.length) return null;
  const entries = getImportedDomains();
  const ownership = ownershipByDomain(listEvents(), marketSales());
  const today = new Date(now).toISOString().slice(0, 10);
  const eligible = names.filter((domain) => {
    const prior = entries[domain];
    if (!prior || prior.expirationDate) return false;
    const lookup = cachedRegistrationLookup(domain);
    const registered =
      lookup && isFreshRegistrationObservation(lookup.checkedAt, now)
        ? lookup.registered
        : undefined;
    return !standingOf(
      importedRow(domain, prior),
      ownership.get(domain),
      registered,
      now,
    ).archived;
  });
  // The shared import planner excludes live registrar and Park.io projections.
  const plan = planImport(
    eligible.map((domain, i) => ({
      line: i + 1,
      domain,
      registration: { expirationDate: today },
    })),
  );
  const available = plan.outcomes
    .filter(
      (o) =>
        o.result === 'update' &&
        !o.warnings.length &&
        o.changes.length === 1 &&
        o.changes[0].field === 'Expires' &&
        o.changes[0].from == null,
    )
    .map((o) => o.domain);
  if (input.mode === 'check')
    return {
      eligible: available.map((domain) => ({
        domain,
        addedAt: entries[domain].addedAt,
      })),
    };
  if (
    input.items.some(
      ({ domain, date, addedAt }) =>
        !available.includes(domain) ||
        date < today ||
        entries[domain].addedAt !== addedAt ||
        (entries[domain].createdDate ?? '') >= date,
    )
  )
    return null;
  putImportedDomains(
    input.items.map(({ domain, date }) => [
      domain,
      { ...entries[domain], expirationDate: date, updatedAt: now },
    ]),
  );
  broadcastPortfolioChanged();
  return { saved: input.items.length };
}
