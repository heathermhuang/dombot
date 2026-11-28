import { onDemandSchemaReady } from './on-demand';

export interface UserRow {
  id: string;
  email: string;
  workspace_id: string;
  created_at: number;
  enabled: number;
  not_started?: number;
  snapshot: string | null;
  observed_at: number | null;
  attempted_at?: number | null;
  unavailable?: number;
}

const selectUsers = (env: HostedEnv) =>
  `SELECT u.id,u.email,u.workspace_id,u.created_at,w.enabled,s.snapshot,s.observed_at,s.attempted_at,s.unavailable ${onDemandSchemaReady(env) ? ',EXISTS(SELECT 1 FROM pending_workspaces p WHERE p.workspace_id=w.id AND p.activated_at IS NULL) not_started' : ''} FROM users u JOIN workspaces w ON w.id=u.workspace_id LEFT JOIN admin_snapshots s ON s.workspace_id=w.id`;

export async function readAdminUsers(env: HostedEnv): Promise<UserRow[]> {
  const { results } = await env.CONTROL_DB.prepare(
    selectUsers(env) + ' ORDER BY u.created_at DESC,u.id',
  ).all<UserRow>();
  return results;
}

export async function readAdminUser(
  env: HostedEnv,
  id: string,
): Promise<UserRow | null> {
  return env.CONTROL_DB.prepare(selectUsers(env) + ' WHERE u.id=?')
    .bind(id)
    .first<UserRow>();
}

export function normalizeAdminSearch(query: string): string {
  return query.trim().slice(0, 120);
}

export function filterAdminUsers(
  rows: readonly UserRow[],
  query: string,
): UserRow[] {
  const needle = query.toLowerCase();
  return rows.filter((row) =>
    `${row.email} ${row.id} ${row.workspace_id}`.toLowerCase().includes(needle),
  );
}
