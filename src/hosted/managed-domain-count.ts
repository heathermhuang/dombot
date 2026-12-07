import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { hasSqliteTable } from '../shared/sqlite-schema';
import { readWorkspace } from './workspace-observation';

const minute = 60_000;
const roster = `(SELECT json_group_array(id) FROM (
  SELECT w.id FROM workspaces w JOIN users u ON u.workspace_id=w.id
  WHERE w.enabled=1
    AND NOT EXISTS(SELECT 1 FROM pending_workspaces p WHERE p.workspace_id=w.id AND p.activated_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM closure_requests c WHERE c.workspace_id=w.id)
    AND NOT EXISTS(SELECT 1 FROM production_import_qa_runs q WHERE q.workspace_id=w.id)
  ORDER BY w.id
))`;
const membership = z
  .object({ fingerprints: z.array(z.string().regex(/^[a-f0-9]{64}$/)) })
  .strict();

export async function managedDomainTotal(db: D1Database, now = Date.now()) {
  return db
    .prepare(
      'SELECT total FROM managed_domain_total WHERE slot=1 AND observed_at BETWEEN ? AND ?',
    )
    .bind(now - 60 * minute, now)
    .first<number>('total');
}

/** One bounded step on the gateway's existing two-minute schedule. A failed
 * workspace or a changing roster cannot publish a partial total. */
export async function refreshManagedDomainCount(
  env: HostedEnv,
  now = Date.now(),
) {
  const db = env.CONTROL_DB;
  if (!(await hasSqliteTable(db, 'managed_domain_total'))) return;
  if (!env.AUTH_PEPPER || env.AUTH_PEPPER.length < 32)
    throw Error('Managed count key unavailable');
  // Rotating the platform secret must also discard an in-progress deduplication set.
  const keyVersion = createHmac('sha256', env.AUTH_PEPPER)
    .update('managed-count-key-version')
    .digest('hex');
  await db.batch([
    db
      .prepare(
        `DELETE FROM managed_domain_scan WHERE roster != ${roster} OR progressed_at < ? OR key_version != ?`,
      )
      .bind(now - 60 * minute, keyVersion),
    db
      .prepare(
        `INSERT INTO managed_domain_scan(id,roster,progressed_at,key_version)
      SELECT ?,${roster},?,? WHERE NOT EXISTS(SELECT 1 FROM managed_domain_total WHERE observed_at>?)
      ON CONFLICT(slot) DO NOTHING`,
      )
      .bind(crypto.randomUUID(), now, keyVersion, now - 15 * minute),
  ]);
  const scan = await db
    .prepare('SELECT id,roster,position FROM managed_domain_scan WHERE slot=1')
    .first<{
      id: string;
      roster: string;
      position: number;
    }>();
  if (!scan) return;
  const workspaces: string[] = JSON.parse(scan.roster);
  const key = createHmac('sha256', env.AUTH_PEPPER)
    .update('managed-domain-count:v1:' + scan.id)
    .digest('hex');
  const batch = workspaces.slice(scan.position, scan.position + 12);
  const fingerprints = new Set<string>();
  for (let i = 0; i < batch.length; i += 3) {
    const responses = await Promise.all(
      batch
        .slice(i, i + 3)
        .map((workspace) =>
          readWorkspace(
            env,
            workspace,
            'managed-domain-membership',
            (value) => membership.parse(value),
            { body: { key }, timeoutMs: 20000 },
          ),
        ),
    );
    for (const response of responses) {
      for (const token of response.value.fingerprints) fingerprints.add(token);
    }
  }
  const next = scan.position + batch.length;
  const tokens = [...fingerprints];
  const writes: D1PreparedStatement[] = [];
  // Fence every write: a racing tick may already have advanced or replaced this scan.
  for (let i = 0; i < tokens.length; i += 500) {
    writes.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO managed_domain_seen(scan_id,fingerprint)
      SELECT s.id,j.value FROM managed_domain_scan s,json_each(?) j WHERE s.id=? AND s.position=?`,
        )
        .bind(JSON.stringify(tokens.slice(i, i + 500)), scan.id, scan.position),
    );
  }
  if (next === workspaces.length) {
    writes.push(
      db
        .prepare(
          `INSERT INTO managed_domain_total(slot,total,observed_at)
      SELECT 1,(SELECT COUNT(*) FROM managed_domain_seen WHERE scan_id=s.id),?
      FROM managed_domain_scan s WHERE s.id=? AND s.position=? AND s.roster=${roster}
      ON CONFLICT(slot) DO UPDATE SET total=excluded.total,observed_at=excluded.observed_at`,
        )
        .bind(now, scan.id, scan.position),
    );
    writes.push(
      db
        .prepare('DELETE FROM managed_domain_scan WHERE id=? AND position=?')
        .bind(scan.id, scan.position),
    );
  } else {
    writes.push(
      db
        .prepare(
          'UPDATE managed_domain_scan SET position=?,progressed_at=? WHERE id=? AND position=?',
        )
        .bind(next, now, scan.id, scan.position),
    );
  }
  await db.batch(writes);
}
