import { z } from 'zod';
import { isDomainKey, toAscii } from '../shared/domain-name';
import {
  DOMAIN_DELETION_RECEIPT_HEADER,
  domainDeletionArgsSchema,
  readDomainDeletionReceipt,
} from '../shared/domain-deletion';

const deletionRequest = z.object({
  args: domainDeletionArgsSchema,
});

interface ObservedDeletionBinding {
  hostname: string;
  domain: string;
  listing_id: string;
  epoch: number;
}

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
      "SELECT hostname,domain,listing_id,epoch FROM sales_hostnames WHERE workspace_id=? AND domain IN (SELECT value FROM json_each(?)) AND status NOT IN ('detaching','detached')",
    )
    .bind(workspace, JSON.stringify(domains))
    .all<ObservedDeletionBinding>();
  return results.length ? { requested, bindings: results } : null;
}

export async function consumeDeletionReceipt(
  db: D1Database,
  workspace: string,
  observation: { requested: string[]; bindings: ObservedDeletionBinding[] },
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
  if (bindings.length) {
    await db
      .prepare(
        "UPDATE sales_hostnames SET status='detached',epoch=epoch+1,challenge_hash='',control_expires_at=0,updated_at=? WHERE workspace_id=? AND status NOT IN ('detaching','detached') AND (hostname,domain,listing_id,epoch) IN (SELECT json_extract(value,'$.hostname'),json_extract(value,'$.domain'),json_extract(value,'$.listing_id'),json_extract(value,'$.epoch') FROM json_each(?))",
      )
      .bind(Date.now(), workspace, JSON.stringify(bindings))
      .run();
  }
}
