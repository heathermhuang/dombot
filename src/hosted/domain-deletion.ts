import { z } from 'zod';
import { isDomainKey, toAscii } from '../shared/domain-name';
import {
  DOMAIN_DELETION_RECEIPT_HEADER,
  domainDeletionArgsSchema,
  readDomainDeletionReceipt,
} from '../shared/domain-deletion';
import {
  finishAcknowledgedSalesDetach,
  type SalesHostnameDeletionBinding,
} from './hostname-claims';

const deletionRequest = z.object({
  args: domainDeletionArgsSchema,
});

export async function observeDeletionBindings(
  db: D1Database,
  workspace: string,
  request: Request,
) {
  const input = deletionRequest.safeParse(
    await request
      .clone()
      .json()
      .catch(() => null),
  );
  if (!input.success) return null;
  const requested = input.data.args[0].map(toAscii);
  if (!requested.every(isDomainKey)) return null;
  const domains = [...new Set(requested)];
  const { results } = await db
    .prepare(
      "SELECT hostname,domain,listing_id,epoch FROM sales_hostnames WHERE workspace_id=? AND domain IN (SELECT value FROM json_each(?)) AND status!='detaching'",
    )
    .bind(workspace, JSON.stringify(domains))
    .all<SalesHostnameDeletionBinding>();
  return results.length ? { requested, bindings: results } : null;
}

export async function consumeDeletionReceipt(
  db: D1Database,
  workspace: string,
  observation: {
    requested: string[];
    bindings: SalesHostnameDeletionBinding[];
  },
  response: Response,
) {
  if (!response.ok) return;
  const removed = readDomainDeletionReceipt(
    response.headers.get(DOMAIN_DELETION_RECEIPT_HEADER),
    observation.requested,
  );
  if (!removed) return;
  const bindings = observation.bindings.filter((binding) =>
    removed.has(binding.domain),
  );
  await finishAcknowledgedSalesDetach(db, workspace, {
    kind: 'deletion',
    bindings,
  });
}
