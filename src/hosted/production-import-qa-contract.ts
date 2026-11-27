import { z } from 'zod';
import { tokenHash } from './crypto';

export interface QaTemplate {
  template: string;
  module: string;
  bootstrap: string;
  engine: string;
  source: string;
  account: string;
  namespace: string;
}
export interface QaRun {
  run_id: string;
  workspace_id: string;
  user_id: string;
  email: string;
  label: string;
  credential_sha256: string;
  template_sha256: string;
  module_sha256: string;
  bootstrap_sha256: string;
  engine: string;
  engine_source: string;
  source_commit: string;
  account_id: string;
  dispatch_namespace: string;
  domain: string;
  manifest_sha256: string;
  created_at: number;
  expires_at: number;
  state: 'active' | 'cleaning' | 'retry' | 'blocked' | 'complete';
  cleanup_started_at: number | null;
  cleanup_trigger: 'finish' | 'expiry' | null;
  database_id: string | null;
  coordinator_id: string | null;
  worker_delete_attempted_at: number | null;
  database_delete_attempted_at: number | null;
  worker_absent: number;
  database_absent: number;
  setup_erased: number;
  attempts: number;
  next_cleanup_at: number;
  last_error: string | null;
  completed_at: number | null;
}
export class QaHold extends Error {}
export const qaIdSchema = z.string().uuid();
export const QA_CLEANUP_MAX_ATTEMPTS = 3;

const immutable = (r: QaRun) => ({
  run: r.run_id,
  workspace: r.workspace_id,
  user: r.user_id,
  email: r.email,
  label: r.label,
  credential: r.credential_sha256,
  template: r.template_sha256,
  module: r.module_sha256,
  bootstrap: r.bootstrap_sha256,
  engine: r.engine,
  engineSource: r.engine_source,
  source: r.source_commit,
  account: r.account_id,
  namespace: r.dispatch_namespace,
  domain: r.domain,
  created: r.created_at,
  expires: r.expires_at,
});
export const qaManifestSha = (run: QaRun) =>
  tokenHash(JSON.stringify(immutable(run)));
export const hold = (condition: unknown) => {
  if (!condition) throw new QaHold('identity_or_data_changed');
};
export const quoteQaIdentifier = (name: string) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
    throw new QaHold('unknown_schema');
  return '"' + name + '"';
};
export async function validateQaRun(r: QaRun) {
  qaIdSchema.parse(r.run_id);
  qaIdSchema.parse(r.workspace_id);
  qaIdSchema.parse(r.user_id);
  hold(
    r.workspace_id !== r.user_id &&
      r.workspace_id !== r.run_id &&
      r.user_id !== r.run_id,
  );
  hold(
    r.email === `qa-import-${r.run_id}@qa.domains.domains` &&
      r.label === `Operator QA import ${r.run_id}` &&
      r.domain === `qa-import-${r.run_id}.invalid`,
  );
  hold((await qaManifestSha(r)) === r.manifest_sha256);
}
