import { hasSqliteTable } from '../shared/sqlite-schema';
export class HostnameClaimError extends Error {}
/** A cross-product reservation. DNS verification must precede new acquisitions.
 * The missing-table case supports older deployments with portfolio hosting off;
 * once the additive migration exists the guard stays effective even on rollback. */
export async function hostnameClaimsExist(db: D1Database): Promise<boolean> {
  return hasSqliteTable(db, 'public_hostname_claims');
}

export const openHostingWorkspace = `w.enabled=1
  AND NOT EXISTS(SELECT 1 FROM closure_requests c WHERE c.workspace_id=w.id)`;
const currentSalesHostname = `SELECT 1 FROM sales_hostnames s WHERE s.hostname=?1
  AND s.workspace_id=?2 AND s.status NOT IN ('detaching','detached')
  AND s.workspace_id||':'||s.listing_id||':'||s.epoch=?3`;
export const salesHostnameCreateIntentKey = 'hostnameCreateIntent';
export const salesHostnameCreateIntentPath =
  '$.' + salesHostnameCreateIntentKey;
export const unresolvedSalesHostnameCreation = `s.provider_id IS NULL AND json_type(s.plan,'${salesHostnameCreateIntentPath}') IS NOT NULL`;

export async function canWriteSalesHostname(
  db: D1Database,
  hostname: string,
  workspace: string,
  ownerKey: string,
  providerId: string | null,
  createIntent?: string,
): Promise<boolean> {
  const claims = await hostnameClaimsExist(db);
  if (!claims && (await hasSqliteTable(db, 'portfolio_hostnames')))
    return false;
  const heldClaim = claims
    ? "AND EXISTS(SELECT 1 FROM public_hostname_claims c WHERE c.hostname=?1 AND c.workspace_id=?2 AND c.owner_key=?3 AND c.kind='sales' AND c.held=1)"
    : '';
  const intent = createIntent
    ? `AND json_extract(s.plan,'${salesHostnameCreateIntentPath}')=?5`
    : '';
  return !!(await db
    .prepare(
      `
    SELECT 1 FROM workspaces w WHERE w.id=?2 AND ${openHostingWorkspace}
    AND EXISTS(${currentSalesHostname} AND s.provider_id IS ?4 ${intent}) ${heldClaim}
  `,
    )
    .bind(
      hostname,
      workspace,
      ownerKey,
      providerId,
      ...(createIntent ? [createIntent] : []),
    )
    .first());
}

export async function claimHostname(
  db: D1Database,
  hostname: string,
  kind: 'sales' | 'portfolio',
  workspace: string,
  ownerKey: string,
  portfolioLimit = 20,
): Promise<void> {
  if (!(await hostnameClaimsExist(db))) {
    const portfolioTable = await hasSqliteTable(db, 'portfolio_hostnames');
    if (kind === 'portfolio' || portfolioTable)
      throw new Error('Domain hosting is not ready.');
    return;
  }
  const row = await db
    .prepare(
      `
    INSERT INTO public_hostname_claims(hostname,kind,workspace_id,owner_key,held,updated_at)
    SELECT ?1,?4,?2,?3,1,?5 FROM workspaces w WHERE w.id=?2 AND ${openHostingWorkspace}
    AND (?4='sales' OR (SELECT COUNT(*) FROM public_hostname_claims WHERE kind='portfolio' AND held=1)<?6
      OR EXISTS(SELECT 1 FROM public_hostname_claims WHERE hostname=?1 AND kind=?4 AND owner_key=?3 AND held=1))
    AND (?4!='sales' OR EXISTS(${currentSalesHostname}))
    AND (?4='portfolio' OR NOT EXISTS(SELECT 1 FROM portfolio_hostnames p WHERE p.hostname=?1 AND p.status!='detached'))
    AND (?4='sales' OR NOT EXISTS(SELECT 1 FROM sales_hostnames s WHERE s.hostname=?1 AND (
      s.status NOT IN ('detached','pending-proof') OR
      (${unresolvedSalesHostnameCreation})
    )))
    ON CONFLICT(hostname) DO UPDATE SET kind=excluded.kind,workspace_id=excluded.workspace_id,
      owner_key=excluded.owner_key,held=1,updated_at=excluded.updated_at
    WHERE public_hostname_claims.held=0 OR (public_hostname_claims.kind=excluded.kind AND public_hostname_claims.owner_key=excluded.owner_key)
      OR (excluded.kind='sales' AND public_hostname_claims.kind='sales'
        AND public_hostname_claims.workspace_id=excluded.workspace_id
        AND substr(public_hostname_claims.owner_key,1,length(?7))=?7)
    RETURNING hostname
  `,
    )
    .bind(
      hostname,
      workspace,
      ownerKey,
      kind,
      Date.now(),
      portfolioLimit,
      ownerKey.slice(0, ownerKey.lastIndexOf(':') + 1),
    )
    .first();
  if (!row)
    throw new HostnameClaimError(
      'This domain is already connected, or custom-domain capacity is currently full.',
    );
}
export async function releaseHostname(
  db: D1Database,
  hostname: string,
  kind: 'sales' | 'portfolio',
  ownerKey: string,
) {
  if (!(await hostnameClaimsExist(db))) return;
  await db
    .prepare(
      'UPDATE public_hostname_claims SET held=0,updated_at=? WHERE hostname=? AND kind=? AND owner_key=?',
    )
    .bind(Date.now(), hostname, kind, ownerKey)
    .run();
}
export async function ownsHostname(
  db: D1Database,
  hostname: string,
  kind: 'sales' | 'portfolio',
  ownerKey: string,
) {
  return !!(await db
    .prepare(
      'SELECT 1 FROM public_hostname_claims WHERE hostname=? AND kind=? AND owner_key=? AND held=1',
    )
    .bind(hostname, kind, ownerKey)
    .first());
}

interface SalesHostnameEpoch {
  hostname: string;
  listing_id: string;
  epoch: number;
}

export interface SalesHostnameDeletionBinding extends SalesHostnameEpoch {
  domain: string;
}

type SalesDetachAcknowledgement =
  | { kind: 'binding'; binding: SalesHostnameEpoch }
  | { kind: 'lander'; binding: LanderCleanupBinding }
  | { kind: 'deletion'; bindings: SalesHostnameDeletionBinding[] };

export interface LanderCleanupBinding extends SalesHostnameEpoch {
  connection_key: string;
  provider_id: string | null;
  connection_route_id: string | null;
}

function priorSalesClaim(prefix: string, revokedEpoch: string) {
  const claimEpoch = `CAST(substr(c.owner_key,length(${prefix})+1) AS INTEGER)`;
  return `c.owner_key=${prefix}||${claimEpoch} AND ${claimEpoch} BETWEEN 1 AND ${revokedEpoch}-1`;
}

// Reuse the same exact binding selection for both writes in the D1 transaction.
function acknowledgedSalesHostnames(lander: boolean) {
  const connection = lander ? 'h.connection_key' : 'NULL';
  const cleanupPending = lander
    ? `h.connection_key IS NOT NULL AND (h.status!='detached' OR h.provider_id IS NOT NULL
       OR h.connection_route_id IS NOT NULL OR h.connection_intent IS NOT NULL)`
    : '0';
  return `
  WITH targets AS (
    SELECT h.hostname,
      h.workspace_id||':'||h.listing_id||':' AS owner_prefix,
      CASE WHEN ?3='deletion' AND h.status!='detached' THEN h.epoch+1 ELSE h.epoch END AS revoked_epoch,
      (?3='deletion' AND ${cleanupPending}) AS awaiting_provider
    FROM sales_hostnames h JOIN json_each(?1) b
      ON h.hostname=json_extract(b.value,'$.hostname')
      AND h.listing_id=json_extract(b.value,'$.listing_id')
      AND h.epoch=json_extract(b.value,'$.epoch')
    WHERE h.workspace_id=?2 AND (
      (?3='binding' AND ${connection} IS NULL AND h.status IN ('detaching','detached'))
      OR (?3='deletion' AND h.status!='detaching' AND h.domain=json_extract(b.value,'$.domain'))
      ${
        lander
          ? `OR (?3='lander' AND h.status IN ('detaching','detached')
        AND h.connection_key=json_extract(b.value,'$.connection_key')
        AND h.provider_id IS json_extract(b.value,'$.provider_id')
        AND h.connection_route_id IS json_extract(b.value,'$.connection_route_id'))`
          : ''
      }
    )
  )
`;
}

const exactLanderCleanupBinding = `h.hostname=?1 AND h.workspace_id=?2 AND h.listing_id=?3
  AND h.epoch=?4 AND h.connection_key=?5 AND h.provider_id IS ?6 AND h.connection_route_id IS ?7`;
const landerCleanupClaim = `c.hostname=h.hostname AND c.workspace_id=h.workspace_id AND c.kind='sales'
  AND ${priorSalesClaim("(h.workspace_id||':'||h.listing_id||':')", 'h.epoch')}`;

function landerCleanupArgs(workspace: string, row: LanderCleanupBinding) {
  return [
    row.hostname,
    workspace,
    row.listing_id,
    row.epoch,
    row.connection_key,
    row.provider_id,
    row.connection_route_id,
  ];
}

/** Reacquire only the retained Sales lineage when an older detach released it. */
export async function holdLanderCleanupClaim(
  db: D1Database,
  workspace: string,
  row: LanderCleanupBinding,
) {
  const args = landerCleanupArgs(workspace, row);
  const [, binding] = await db.batch([
    db
      .prepare(
        `
      UPDATE public_hostname_claims AS c SET held=1
      WHERE EXISTS(SELECT 1 FROM sales_hostnames h WHERE ${exactLanderCleanupBinding}
        AND h.status IN ('detaching','detached') AND ${landerCleanupClaim})
    `,
      )
      .bind(...args),
    db
      .prepare(
        `
      UPDATE sales_hostnames AS h SET status='detaching'
      WHERE ${exactLanderCleanupBinding} AND h.status IN ('detaching','detached')
        AND EXISTS(SELECT 1 FROM public_hostname_claims c WHERE ${landerCleanupClaim} AND c.held=1)
      RETURNING hostname
    `,
      )
      .bind(...args),
  ]);
  if (!binding.results.length)
    throw new HostnameClaimError('Lander cleanup ownership changed.');
}

export async function requireLanderCleanupClaim(
  db: D1Database,
  workspace: string,
  row: LanderCleanupBinding,
) {
  const found = await db
    .prepare(
      `
    SELECT 1 FROM sales_hostnames h WHERE ${exactLanderCleanupBinding} AND h.status='detaching'
      AND EXISTS(SELECT 1 FROM public_hostname_claims c WHERE ${landerCleanupClaim} AND c.held=1)
  `,
    )
    .bind(...landerCleanupArgs(workspace, row))
    .first();
  if (!found) throw new HostnameClaimError('Lander cleanup ownership changed.');
}

// A maximum-size deletion can include both root and www bindings.
// Keep each encoded parameter below D1's string size limit.
const salesDetachBindingsPerStatement = 1000;

/** Complete a tenant-acknowledged revocation and its exact claim together. */
export async function finishAcknowledgedSalesDetach(
  db: D1Database,
  workspace: string,
  acknowledgement: SalesDetachAcknowledgement,
) {
  const { kind } = acknowledgement;
  const bindings =
    kind === 'deletion' ? acknowledgement.bindings : [acknowledgement.binding];
  if (!bindings.length) return [];
  const releaseClaims = await hostnameClaimsExist(db);
  const lander = await hasSqliteTable(db, 'lander_workspaces');
  const targets = acknowledgedSalesHostnames(lander);
  const now = Date.now();
  const statements: D1PreparedStatement[] = [];
  const detachIndexes: number[] = [];
  for (
    let start = 0;
    start < bindings.length;
    start += salesDetachBindingsPerStatement
  ) {
    const encoded = JSON.stringify(
      bindings.slice(start, start + salesDetachBindingsPerStatement),
    );
    const args = [encoded, workspace, kind, now];
    if (releaseClaims)
      statements.push(
        db
          .prepare(
            `
        ${targets}
        UPDATE public_hostname_claims AS c SET held=0,updated_at=?4 FROM targets t
        WHERE c.hostname=t.hostname AND c.kind='sales' AND c.workspace_id=?2 AND c.held=1
          AND t.awaiting_provider=0 AND ${priorSalesClaim('t.owner_prefix', 't.revoked_epoch')}
      `,
          )
          .bind(...args),
      );
    detachIndexes.push(statements.length);
    statements.push(
      db
        .prepare(
          `
      ${targets}
      UPDATE sales_hostnames AS h SET
        status=CASE WHEN t.awaiting_provider THEN 'detaching' ELSE 'detached' END,
        epoch=t.revoked_epoch,challenge_hash='',control_expires_at=0,
        updated_at=CASE WHEN h.status='detached' THEN h.updated_at ELSE ?4 END
        ${kind !== 'deletion' ? ',next_check_at=0' : ''}
        ${kind === 'lander' && lander ? ',provider_id=NULL,connection_route_id=NULL,connection_intent=NULL' : ''}
      FROM targets t WHERE h.hostname=t.hostname RETURNING epoch
    `,
        )
        .bind(...args),
    );
  }
  const committed = await db.batch<{ epoch: number }>(statements);
  return detachIndexes.flatMap((index) => committed[index].results);
}

export async function rememberHostnameProvider(
  db: D1Database,
  hostname: string,
  kind: 'sales' | 'portfolio',
  ownerKey: string,
  providerId: string,
) {
  if (!(await hostnameClaimsExist(db))) return;
  await db
    .prepare(
      `UPDATE public_hostname_claims AS c SET provider_id=?1,updated_at=?2
       WHERE c.hostname=?3 AND c.kind=?4 AND c.owner_key=?5 AND c.held=1
       AND (?4!='sales' OR EXISTS(SELECT 1 FROM sales_hostnames s WHERE s.hostname=c.hostname
         AND s.workspace_id=c.workspace_id AND s.workspace_id||':'||s.listing_id||':'||s.epoch=c.owner_key
         AND s.provider_id=?1 AND s.status NOT IN ('detaching','detached')))`,
    )
    .bind(providerId, Date.now(), hostname, kind, ownerKey)
    .run();
}
