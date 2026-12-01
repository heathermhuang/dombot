import { SQLITE_TABLE_NAMES_QUERY } from '../shared/sqlite-schema';
import { tokenHash } from './crypto';
import {
  hold,
  QA_CLEANUP_MAX_ATTEMPTS,
  qaIdSchema,
  quoteQaIdentifier,
  type QaRun,
} from './production-import-qa-contract';

export async function insertQaControlRows(
  db: D1Database,
  r: QaRun,
  credential: string,
): Promise<void> {
  const fields = Object.keys(r),
    values = Object.values(r);
  await db.batch([
    db
      .prepare('INSERT INTO workspaces(id,label,enabled) VALUES(?,?,1)')
      .bind(r.workspace_id, r.label),
    db
      .prepare(
        'INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,?,?)',
      )
      .bind(r.user_id, r.email, r.workspace_id, credential, r.created_at),
    db
      .prepare(
        'INSERT INTO pending_workspaces(workspace_id,created_at) VALUES(?,?)',
      )
      .bind(r.workspace_id, r.created_at),
    db
      .prepare(
        `INSERT INTO production_import_qa_runs(${fields.join(',')}) VALUES(${fields.map(() => '?').join(',')})`,
      )
      .bind(...values),
  ]);
}

export async function readQaRun(db: D1Database, id: string) {
  qaIdSchema.parse(id);
  return db
    .prepare('SELECT * FROM production_import_qa_runs WHERE run_id=?')
    .bind(id)
    .first<QaRun>();
}

const referenceTables = [
  'admin_snapshots',
  'sync_monitor_checks',
  'sync_monitor_events',
  'sync_monitor_accounts',
  'sync_monitor_alerts',
  'renewal_pricing_checks',
  'sales_dispatch_checkpoints',
] as const;
const allowedReferences = new Set<string>([
  'users',
  'sessions',
  'pending_workspaces',
  'platform_workspaces',
  'production_import_qa_runs',
  'retired_platform_workspaces',
  'empty_portfolio_reminders',
  ...referenceTables,
]);
export async function checkQaControl(db: D1Database, r: QaRun) {
  const owner = await db
    .prepare(
      'SELECT id,workspace_id,email,password_hash FROM users WHERE id=? OR workspace_id=? OR email=?',
    )
    .bind(r.user_id, r.workspace_id, r.email)
    .all<{
      id: string;
      workspace_id: string;
      email: string;
      password_hash: string;
    }>();
  if (owner.results.length) {
    hold(owner.results.length === 1);
    const u = owner.results[0];
    hold(
      u.id === r.user_id &&
        u.workspace_id === r.workspace_id &&
        u.email === r.email &&
        (await tokenHash(u.password_hash)) === r.credential_sha256,
    );
  } else hold(r.cleanup_started_at !== null);
  const w = await db
    .prepare('SELECT label,enabled FROM workspaces WHERE id=?')
    .bind(r.workspace_id)
    .first<{ label: string; enabled: number }>();
  hold(
    w &&
      (w.label === r.label ||
        (r.cleanup_started_at !== null && w.enabled === 0)),
  );
  const tables = await db
    .prepare(SQLITE_TABLE_NAMES_QUERY)
    .all<{ name: string }>();
  const names = tables.results
    .map((t) => t.name)
    .filter((name) => !allowedReferences.has(name));
  const descriptions = await db.batch(
    names.map((name) =>
      db.prepare('PRAGMA table_info(' + quoteQaIdentifier(name) + ')'),
    ),
  );
  const checks: D1PreparedStatement[] = [];
  const identities = {
    workspace_id: r.workspace_id,
    user_id: r.user_id,
    actor_id: r.user_id,
    target_user_id: r.user_id,
    email: r.email,
  };
  names.forEach((name, index) => {
    const columns = descriptions[index].results as { name: string }[],
      clauses: string[] = [],
      params: string[] = [];
    for (const [column, value] of Object.entries(identities))
      if (columns.some((c) => c.name === column)) {
        clauses.push(quoteQaIdentifier(column) + '=?');
        params.push(value);
      }
    if (clauses.length)
      checks.push(
        db
          .prepare(
            'SELECT 1 FROM ' +
              quoteQaIdentifier(name) +
              ' WHERE ' +
              clauses.join(' OR ') +
              ' LIMIT 1',
          )
          .bind(...params),
      );
  });
  if (checks.length) {
    const references = await db.batch(checks);
    hold(references.every((result) => result.results.length === 0));
  }
}
export async function freezeQaControl(
  db: D1Database,
  r: QaRun,
  trigger: 'finish' | 'expiry',
) {
  const result = await db.batch([
    db
      .prepare(
        "UPDATE production_import_qa_runs SET cleanup_started_at=COALESCE(cleanup_started_at,?),cleanup_trigger=COALESCE(cleanup_trigger,?),state='cleaning',last_error=NULL WHERE run_id=? AND manifest_sha256=? AND state<>'complete' RETURNING run_id",
      )
      .bind(Date.now(), trigger, r.run_id, r.manifest_sha256),
    db
      .prepare(
        'UPDATE workspaces SET enabled=0 WHERE id=? AND EXISTS(SELECT 1 FROM production_import_qa_runs WHERE run_id=? AND workspace_id=workspaces.id AND cleanup_started_at IS NOT NULL)',
      )
      .bind(r.workspace_id, r.run_id),
    db.prepare('DELETE FROM sessions WHERE user_id=?').bind(r.user_id),
  ]);
  hold(result[0].results.length === 1);
}
export async function retireQaControl(
  db: D1Database,
  r: QaRun,
  namespace: string,
  registered: { database_id: string } | null,
): Promise<void> {
  await checkQaControl(db, r);
  // Preserve the standard retirement audit for an allocated pair before routing is removed.
  const priorRetirement = await db
    .prepare(
      'SELECT database_id,manifest_sha256 FROM retired_platform_workspaces WHERE workspace_id=?',
    )
    .bind(r.workspace_id)
    .first<{ database_id: string; manifest_sha256: string }>();
  if (priorRetirement)
    hold(
      priorRetirement.database_id === r.database_id &&
        priorRetirement.manifest_sha256 === r.manifest_sha256,
    );
  const ops: D1PreparedStatement[] = [];
  if (r.database_id)
    ops.push(
      db
        .prepare(
          'INSERT INTO retired_platform_workspaces(workspace_id,database_id,dispatch_namespace,manifest_sha256,registry_json,retired_at) VALUES(?,?,?,?,?,?) ON CONFLICT(workspace_id) DO NOTHING',
        )
        .bind(
          r.workspace_id,
          r.database_id,
          namespace,
          r.manifest_sha256,
          JSON.stringify(registered ?? {}),
          Date.now(),
        ),
    );
  for (const table of referenceTables)
    ops.push(
      db
        .prepare('DELETE FROM ' + table + ' WHERE workspace_id=?')
        .bind(r.workspace_id),
    );
  ops.push(
    db
      .prepare('DELETE FROM pending_workspaces WHERE workspace_id=?')
      .bind(r.workspace_id),
    db
      .prepare('DELETE FROM platform_workspaces WHERE workspace_id=?')
      .bind(r.workspace_id),
    db
      .prepare('DELETE FROM users WHERE id=? AND workspace_id=?')
      .bind(r.user_id, r.workspace_id),
  );
  await db.batch(ops);
}

export async function markQaCleanupAttempt(
  db: D1Database,
  r: QaRun,
): Promise<void> {
  await db
    .prepare(
      'UPDATE production_import_qa_runs SET attempts=attempts+1 WHERE run_id=?',
    )
    .bind(r.run_id)
    .run();
  r.attempts++;
}

export async function assertQaDatabaseUnclaimed(
  db: D1Database,
  database: string,
  workspace: string,
): Promise<void> {
  hold(
    !(await db
      .prepare(
        'SELECT 1 FROM platform_workspaces WHERE database_id=? AND workspace_id<>?',
      )
      .bind(database, workspace)
      .first()),
  );
}

export async function readQaPlatformRegistration(
  db: D1Database,
  workspace: string,
) {
  return db
    .prepare('SELECT * FROM platform_workspaces WHERE workspace_id=?')
    .bind(workspace)
    .first<{ database_id: string }>();
}

export async function saveQaResourceIds(
  db: D1Database,
  r: QaRun,
): Promise<void> {
  await db
    .prepare(
      'UPDATE production_import_qa_runs SET database_id=?,coordinator_id=? WHERE run_id=?',
    )
    .bind(r.database_id, r.coordinator_id, r.run_id)
    .run();
}

const removalQueries = {
  worker: {
    attempt:
      'UPDATE production_import_qa_runs SET worker_delete_attempted_at=? WHERE run_id=?',
    absent:
      'UPDATE production_import_qa_runs SET worker_absent=1 WHERE run_id=?',
  },
  database: {
    attempt:
      'UPDATE production_import_qa_runs SET database_delete_attempted_at=? WHERE run_id=?',
    absent:
      'UPDATE production_import_qa_runs SET database_absent=1 WHERE run_id=?',
  },
} as const;

type QaResource = keyof typeof removalQueries;

export async function markQaRemovalAttempt(
  db: D1Database,
  id: string,
  resource: QaResource,
): Promise<void> {
  await db.prepare(removalQueries[resource].attempt).bind(Date.now(), id).run();
}

export async function markQaResourceAbsent(
  db: D1Database,
  id: string,
  resource: QaResource,
): Promise<void> {
  await db.prepare(removalQueries[resource].absent).bind(id).run();
}

export async function completeQaControl(
  db: D1Database,
  r: QaRun,
): Promise<void> {
  const now = Date.now();
  await db.batch([
    db
      .prepare(
        'UPDATE retired_platform_workspaces SET worker_deleted_at=?,database_deleted_at=? WHERE workspace_id=? AND manifest_sha256=?',
      )
      .bind(now, now, r.workspace_id, r.manifest_sha256),
    db
      .prepare(
        "UPDATE production_import_qa_runs SET state='complete',setup_erased=1,completed_at=?,last_error=NULL WHERE run_id=?",
      )
      .bind(now, r.run_id),
  ]);
  for (const key of [
    'email:' + r.email,
    'provision:' + r.workspace_id,
    'api:' + r.workspace_id,
  ])
    await db
      .prepare('DELETE FROM rate_limits WHERE substr(key,1,65)=?')
      .bind((await tokenHash(key)) + ':')
      .run();
}

export async function recordQaCleanupFailure(
  db: D1Database,
  r: QaRun,
  blocked: boolean,
): Promise<void> {
  await db
    .prepare(
      "UPDATE production_import_qa_runs SET state=?,last_error=?,next_cleanup_at=? WHERE run_id=? AND state<>'complete'",
    )
    .bind(
      blocked || r.attempts >= QA_CLEANUP_MAX_ATTEMPTS ? 'blocked' : 'retry',
      blocked
        ? 'identity_or_data_changed'
        : 'provider_or_inspection_unavailable',
      Date.now() + 120000,
      r.run_id,
    )
    .run();
}

export async function listDueQaRuns(db: D1Database, now: number) {
  const rows = await db
    .prepare(
      "SELECT run_id,workspace_id FROM production_import_qa_runs WHERE state IN ('active','cleaning','retry') AND (expires_at<=? OR cleanup_started_at IS NOT NULL) AND next_cleanup_at<=? AND attempts<? ORDER BY expires_at LIMIT 1",
    )
    .bind(now, now, QA_CLEANUP_MAX_ATTEMPTS)
    .all<{ run_id: string; workspace_id: string }>();
  return rows.results;
}

export async function blockInvalidQaMarker(
  db: D1Database,
  id: string,
): Promise<void> {
  await db
    .prepare(
      "UPDATE production_import_qa_runs SET state='blocked',last_error='invalid_run_marker' WHERE run_id=?",
    )
    .bind(id)
    .run();
}
