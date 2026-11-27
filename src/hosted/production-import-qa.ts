import {
  hold,
  QaHold,
  qaIdSchema,
  qaManifestSha,
  quoteQaIdentifier,
  validateQaRun,
  type QaRun,
  type QaTemplate,
} from './production-import-qa-contract';
import {
  checkQaControl,
  freezeQaControl,
  insertQaControlRows,
  readQaRun,
  retireQaControl,
} from './production-import-qa-control';
import { SQLITE_TABLE_NAMES_QUERY } from '../shared/sqlite-schema';
import { z } from 'zod';
import { opaqueToken, passwordHash, tokenHash } from './crypto';
import {
  templateSchema,
  type ProvisioningEnv,
  type SetupState,
} from './provisioning';
import { signGatewayRequest, PROOF_HEADER } from '../shared/gateway-proof';

export {
  QaHold,
  qaManifestSha,
  type QaRun,
  type QaTemplate,
} from './production-import-qa-contract';
export { readQaRun } from './production-import-qa-control';

export interface QaJournal {
  get(): Promise<SetupState | undefined>;
  clear(): Promise<void>;
  empty(): Promise<boolean>;
}
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export async function qaTemplate(env: ProvisioningEnv): Promise<QaTemplate> {
  const response = await env.ASSETS.fetch(
    new Request('https://assets.internal/_provision/manifest.json'),
  );
  if (!response.ok) throw Error('QA template unavailable');
  const text = await response.text();
  hold((await tokenHash(text)) === env.TEMPLATE_SHA256);
  const t = templateSchema.parse(JSON.parse(text));
  return {
    template: env.TEMPLATE_SHA256,
    module: t.moduleSha256,
    bootstrap: t.bootstrapSha256,
    engine: t.engine,
    source: t.sourceSha256,
    account: env.CF_ACCOUNT_ID,
    namespace: env.CF_DISPATCH_NAMESPACE,
  };
}
/** No caller-selected identities. All rows and the trusted marker commit together.
 * The partial unique index allows one outstanding test, including failed cleanups. */
export async function createProductionImportQa(
  db: D1Database,
  pepper: string,
  template: QaTemplate,
  source: string,
  leaseSeconds = 900,
  prepared?: (value: { run: QaRun; password: string }) => Promise<void>,
) {
  z.string()
    .regex(/^[a-f0-9]{40}$/)
    .parse(source);
  for (const v of [
    template.template,
    template.module,
    template.bootstrap,
    template.source,
  ])
    hash.parse(v);
  z.number().int().min(60).max(1800).parse(leaseSeconds);
  const id = crypto.randomUUID(),
    workspace = crypto.randomUUID(),
    user = crypto.randomUUID(),
    password = opaqueToken(),
    credential = await passwordHash(password, pepper),
    now = Number(
      await db
        .prepare("SELECT CAST(unixepoch('now')*1000 AS INTEGER) now")
        .first('now'),
    );
  z.number().int().positive().parse(now);
  const r = {
    run_id: id,
    workspace_id: workspace,
    user_id: user,
    email: `qa-import-${id}@qa.domains.domains`,
    label: `Operator QA import ${id}`,
    credential_sha256: await tokenHash(credential),
    template_sha256: template.template,
    module_sha256: template.module,
    bootstrap_sha256: template.bootstrap,
    engine: template.engine,
    engine_source: template.source,
    source_commit: source,
    account_id: template.account,
    dispatch_namespace: template.namespace,
    domain: `qa-import-${id}.invalid`,
    created_at: now,
    expires_at: now + leaseSeconds * 1000,
    state: 'active',
    cleanup_started_at: null,
    cleanup_trigger: null,
    database_id: null,
    coordinator_id: null,
    worker_delete_attempted_at: null,
    database_delete_attempted_at: null,
    worker_absent: 0,
    database_absent: 0,
    setup_erased: 0,
    attempts: 0,
    next_cleanup_at: 0,
    last_error: null,
    completed_at: null,
    manifest_sha256: '',
  } as QaRun;
  r.manifest_sha256 = await qaManifestSha(r);
  await prepared?.({ run: structuredClone(r), password });
  await insertQaControlRows(db, r, credential);
  return { run: r, password };
}
export async function qaLease(db: D1Database, id: string) {
  const run = await readQaRun(db, id);
  if (!run) throw new QaHold('unregistered_run');
  await validateQaRun(run);
  return run;
}
/** Private service RPC only. Never adopts a real account or selects by label/prefix.
 * Runs on the same setup queue as provisioning, and reconciles uncertain deletes. */
export async function cleanupProductionImportQa(
  env: ProvisioningEnv,
  journal: QaJournal,
  id: string,
  transport: typeof fetch = fetch,
  trigger: 'finish' | 'expiry' = 'finish',
) {
  let r = await readQaRun(env.CONTROL_DB, id);
  if (!r) throw new QaHold('unregistered_run');
  try {
    await validateQaRun(r);
    if (r.state === 'complete')
      return { complete: true, runId: id, alreadyComplete: true };
    if (r.state === 'blocked') throw new QaHold('qa_cleanup_blocked');
    if (r.state === 'retry' && r.next_cleanup_at > Date.now())
      return {
        complete: false,
        runId: id,
        pending: true,
        nextCleanupAt: r.next_cleanup_at,
      };
    hold(
      r.account_id === env.CF_ACCOUNT_ID &&
        r.dispatch_namespace === env.CF_DISPATCH_NAMESPACE,
    );
    await env.CONTROL_DB.prepare(
      'UPDATE production_import_qa_runs SET attempts=attempts+1 WHERE run_id=?',
    )
      .bind(id)
      .run();
    r.attempts++;
    await checkQaControl(env.CONTROL_DB, r);
    const state = await journal.get();
    if (state)
      hold(
        state.workspace === r.workspace_id &&
          state.user === r.user_id &&
          state.template === r.template_sha256,
      );
    await freezeQaControl(env.CONTROL_DB, r, trigger);
    r = (await readQaRun(env.CONTROL_DB, id))!;
    const api = async (path: string, init: RequestInit = {}) => {
      const response = await transport(
        `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}` +
          path,
        {
          ...init,
          headers: {
            Authorization: 'Bearer ' + env.CF_PROVISIONING_TOKEN,
            ...Object.fromEntries(new Headers(init.headers)),
          },
          signal: AbortSignal.timeout(45000),
        },
      );
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      if (!response.ok) throw Error('provider_unavailable');
      return response;
    };
    const json = async <T>(path: string, init: RequestInit = {}) => {
      const response = await api(path, init);
      if (!response) return null;
      const data = (await response.json()) as { success: boolean; result: T };
      if (!data.success) throw Error('provider_unavailable');
      return data.result;
    };
    const name = 'dombot-wfp-' + r.workspace_id,
      prefix =
        '/workers/dispatch/namespaces/' +
        encodeURIComponent(env.CF_DISPATCH_NAMESPACE) +
        '/scripts/' +
        name;
    if (state?.databaseId) {
      hold(!r.database_id || r.database_id === state.databaseId);
      r.database_id = qaIdSchema.parse(state.databaseId);
    }
    const found = (
      (await json<{ uuid: string; name: string }[]>(
        '/d1/database?name=' + encodeURIComponent(name),
      )) ?? []
    ).filter((d) => d.name === name);
    hold(found.length <= 1);
    let databaseMetadata: {
      uuid: string;
      name: string;
      created_at: string;
    } | null = null;
    if (r.database_id) {
      const known = await json<{
        uuid: string;
        name: string;
        created_at: string;
      }>('/d1/database/' + r.database_id);
      if (known) {
        databaseMetadata = known;
        hold(known.name === name);
        hold(!found.length || found[0].uuid === known.uuid);
        if (!found.length) found.push(known);
      } else hold(!found.length);
    }
    if (found.length) {
      hold(!!state?.createAttempted);
      hold(!state?.databaseId || state.databaseId === found[0].uuid);
      hold(!r.database_id || r.database_id === found[0].uuid);
      r.database_id = qaIdSchema.parse(found[0].uuid);
      databaseMetadata ??= await json('/d1/database/' + r.database_id);
      hold(
        databaseMetadata?.name === name &&
          Date.parse(databaseMetadata.created_at) >= r.created_at - 5000,
      );
      hold(
        !(await env.CONTROL_DB.prepare(
          'SELECT 1 FROM platform_workspaces WHERE database_id=? AND workspace_id<>?',
        )
          .bind(r.database_id, r.workspace_id)
          .first()),
      );
    }
    const content = await api(prefix + '/content');
    let settings: {
      bindings: {
        name: string;
        id?: string;
        text?: string;
        namespace_id?: string;
      }[];
    } | null = null;
    if (content) {
      hold(!!state?.uploadAttempted && !!r.database_id);
      const descriptor = await json<{ script: { created_on: string } }>(prefix);
      hold(
        descriptor?.script &&
          Date.parse(descriptor.script.created_on) >= r.created_at - 5000,
      );
      let source: string;
      if (
        content.headers.get('content-type')?.includes('multipart/form-data')
      ) {
        const parts = [...(await content.formData()).entries()].filter(([n]) =>
          /\.m?js$/.test(n),
        );
        hold(parts.length === 1);
        source =
          typeof parts[0][1] === 'string'
            ? parts[0][1]
            : await parts[0][1].text();
      } else source = await content.text();
      hold((await tokenHash(source)) === r.module_sha256);
      settings = await json(prefix + '/settings');
      hold(
        settings?.bindings.find((b) => b.name === 'DB')?.id === r.database_id &&
          settings?.bindings.find((b) => b.name === 'DOMBOT_WORKSPACE_ID')
            ?.text === r.workspace_id,
      );
      const ns = settings?.bindings.find(
        (b) => b.name === 'WORKSPACE_COORDINATOR',
      )?.namespace_id;
      hold(ns && (!r.coordinator_id || r.coordinator_id === ns));
      r.coordinator_id = ns!;
    }
    const registered = await env.CONTROL_DB.prepare(
      'SELECT * FROM platform_workspaces WHERE workspace_id=?',
    )
      .bind(r.workspace_id)
      .first<{ database_id: string }>();
    if (registered) hold(registered.database_id === r.database_id);
    if (
      !registered &&
      ((state?.createAttempted &&
        !found.length &&
        !r.database_absent &&
        !r.database_delete_attempted_at) ||
        (state?.uploadAttempted &&
          !content &&
          !r.worker_absent &&
          !r.worker_delete_attempted_at)) &&
      Date.now() - r.cleanup_started_at! < 120000
    )
      throw Error('provider_still_settling');
    await env.CONTROL_DB.prepare(
      'UPDATE production_import_qa_runs SET database_id=?,coordinator_id=? WHERE run_id=?',
    )
      .bind(r.database_id, r.coordinator_id, id)
      .run();
    if (found.length) {
      const sql = async (query: string) => {
        const value = await json<{ results: Record<string, unknown>[] }[]>(
          '/d1/database/' + r!.database_id + '/query',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sql: query }),
          },
        );
        hold(value?.[0]);
        return value![0].results;
      };
      for (let attempt = 0; attempt < 6; attempt++) {
        const tables = await sql(SQLITE_TABLE_NAMES_QUERY);
        const names = tables.map((t) => String(t.name));
        if (!names.length) break;
        if (names.includes('root_request_leases')) {
          const leases = await sql(
            'SELECT count(*) n FROM root_request_leases',
          );
          if (Number(leases[0].n) > 0) {
            if (attempt === 5) throw Error('requests_not_drained');
            await new Promise((resolve) => setTimeout(resolve, 1000));
            continue;
          }
        }
        const presence = names.filter(
          (name) =>
            !['docs', 'd1_migrations', 'publication_dependencies'].includes(
              name,
            ),
        );
        if (presence.length) {
          const rows = await sql(
            'SELECT ' +
              presence
                .map(
                  (name, i) =>
                    'EXISTS(SELECT 1 FROM ' +
                    quoteQaIdentifier(name) +
                    ' LIMIT 1) AS c' +
                    i,
                )
                .join(','),
          );
          hold(presence.every((_name, i) => Number(rows[0]['c' + i]) === 0));
        }
        let documents: Record<string, unknown>[] = [];
        if (names.includes('docs')) {
          const docs = await sql('SELECT ns,key FROM docs');
          documents = docs;
          const allowed = new Set([
            'meta',
            'settings',
            'imported-domains',
            'domain-events',
            'domain-notes',
            'domain-prices',
          ]);
          for (const d of docs) {
            hold(allowed.has(String(d.ns)));
            if (['imported-domains', 'domain-prices'].includes(String(d.ns)))
              hold(d.key === r.domain);
          }
        }
        if (
          !content &&
          !r.worker_delete_attempted_at &&
          documents.some((d) => !['meta', 'settings'].includes(String(d.ns)))
        )
          throw Error('inspection_unavailable');
        if (content && state) {
          for (const method of [
            'getImportedDomains',
            'getDomainEvents',
            'getManualPrices',
            'exportData',
          ]) {
            const request = new Request(
              'https://workspace.internal/api/' + method,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Origin: 'https://workspace.internal',
                },
                body: JSON.stringify({ args: [] }),
              },
            );
            request.headers.set(
              PROOF_HEADER,
              await signGatewayRequest(
                state.gateway,
                r.workspace_id,
                r.user_id,
                request,
              ),
            );
            const response = await env.DISPATCHER.get(name).fetch(request);
            if (!response.ok) throw Error('inspection_unavailable');
            const body = (await response.json()) as { result: unknown };
            if (method === 'exportData') {
              hold(typeof body.result === 'string');
              let exported: {
                namespaces?: Record<string, Record<string, unknown>>;
              };
              try {
                exported = JSON.parse(body.result as string);
              } catch {
                throw new QaHold('notes_inspection_unavailable');
              }
              const notes = exported.namespaces?.['domain-notes'] ?? {};
              hold(
                notes &&
                  typeof notes === 'object' &&
                  !Array.isArray(notes) &&
                  Object.keys(notes).length ===
                    documents.filter((d) => d.ns === 'domain-notes').length,
              );
              for (const [id, value] of Object.entries(notes)) {
                const note = value as {
                  id?: unknown;
                  domain?: unknown;
                  text?: unknown;
                };
                hold(
                  note &&
                    typeof note === 'object' &&
                    note.id === id &&
                    note.domain === r.domain &&
                    typeof note.text === 'string',
                );
              }
            } else if (method === 'getDomainEvents')
              hold(
                Array.isArray(body.result) &&
                  body.result.every((e) => e.domain === r!.domain) &&
                  body.result.length ===
                    documents.filter((d) => d.ns === 'domain-events').length,
              );
            else
              hold(
                body.result &&
                  typeof body.result === 'object' &&
                  Object.keys(body.result).every((key) => key === r!.domain) &&
                  Object.keys(body.result).length ===
                    documents.filter(
                      (d) =>
                        d.ns ===
                        (method === 'getImportedDomains'
                          ? 'imported-domains'
                          : 'domain-prices'),
                    ).length,
              );
          }
        }
        break;
      }
    }
    await retireQaControl(
      env.CONTROL_DB,
      r,
      env.CF_DISPATCH_NAMESPACE,
      registered,
    );
    if (content) {
      await env.CONTROL_DB.prepare(
        'UPDATE production_import_qa_runs SET worker_delete_attempted_at=? WHERE run_id=?',
      )
        .bind(Date.now(), id)
        .run();
      await json(prefix, { method: 'DELETE' });
      const remaining = await api(prefix + '/content');
      if (remaining) {
        await remaining.body?.cancel();
        throw Error('worker_delete_unconfirmed');
      }
    }
    if (
      r.coordinator_id &&
      (await json('/workers/durable_objects/namespaces/' + r.coordinator_id))
    )
      throw Error('namespace_delete_unconfirmed');
    await env.CONTROL_DB.prepare(
      'UPDATE production_import_qa_runs SET worker_absent=1 WHERE run_id=?',
    )
      .bind(id)
      .run();
    if (found.length) {
      await env.CONTROL_DB.prepare(
        'UPDATE production_import_qa_runs SET database_delete_attempted_at=? WHERE run_id=?',
      )
        .bind(Date.now(), id)
        .run();
      await json('/d1/database/' + r.database_id, { method: 'DELETE' });
      if (await json('/d1/database/' + r.database_id))
        throw Error('database_delete_unconfirmed');
    }
    await env.CONTROL_DB.prepare(
      'UPDATE production_import_qa_runs SET database_absent=1 WHERE run_id=?',
    )
      .bind(id)
      .run();
    await journal.clear();
    if (!(await journal.empty())) throw Error('setup_not_empty');
    const now = Date.now();
    await env.CONTROL_DB.batch([
      env.CONTROL_DB.prepare(
        'UPDATE retired_platform_workspaces SET worker_deleted_at=?,database_deleted_at=? WHERE workspace_id=? AND manifest_sha256=?',
      ).bind(now, now, r.workspace_id, r.manifest_sha256),
      env.CONTROL_DB.prepare(
        "UPDATE production_import_qa_runs SET state='complete',setup_erased=1,completed_at=?,last_error=NULL WHERE run_id=?",
      ).bind(now, id),
    ]);
    for (const key of [
      'email:' + r.email,
      'provision:' + r.workspace_id,
      'api:' + r.workspace_id,
    ])
      await env.CONTROL_DB.prepare(
        'DELETE FROM rate_limits WHERE substr(key,1,65)=?',
      )
        .bind((await tokenHash(key)) + ':')
        .run();
    return {
      complete: true,
      runId: id,
      workers: 0,
      databases: 0,
      setupKeys: 0,
    };
  } catch (error) {
    const blocked = error instanceof QaHold || error instanceof z.ZodError;
    await env.CONTROL_DB.prepare(
      "UPDATE production_import_qa_runs SET state=?,last_error=?,next_cleanup_at=? WHERE run_id=? AND state<>'complete'",
    )
      .bind(
        blocked || r.attempts >= 3 ? 'blocked' : 'retry',
        blocked
          ? 'identity_or_data_changed'
          : 'provider_or_inspection_unavailable',
        Date.now() + 120000,
        id,
      )
      .run();
    throw error;
  }
}
export async function cleanupExpiredProductionImportQa(
  env: ProvisioningEnv,
  now = Date.now(),
) {
  const rows = await env.CONTROL_DB.prepare(
    "SELECT run_id,workspace_id FROM production_import_qa_runs WHERE state IN ('active','cleaning','retry') AND (expires_at<=? OR cleanup_started_at IS NOT NULL) AND next_cleanup_at<=? AND attempts<3 ORDER BY expires_at LIMIT 1",
  )
    .bind(now, now)
    .all<{ run_id: string; workspace_id: string }>();
  for (const r of rows.results) {
    if (!qaIdSchema.safeParse(r.run_id).success) {
      await env.CONTROL_DB.prepare(
        "UPDATE production_import_qa_runs SET state='blocked',last_error='invalid_run_marker' WHERE run_id=?",
      )
        .bind(r.run_id)
        .run();
      continue;
    }
    try {
      await env.SETUPS.get(env.SETUPS.idFromName(r.workspace_id)).cleanupQa(
        r.run_id,
        'expiry',
      );
    } catch {
      console.error('Production import QA cleanup needs attention', {
        runId: r.run_id,
      });
    }
  }
}
