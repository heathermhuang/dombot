import {
  hold,
  QaHold,
  qaIdSchema,
  qaManifestSha,
  validateQaRun,
  type QaRun,
  type QaTemplate,
} from './production-import-qa-contract';
import {
  assertQaDatabaseUnclaimed,
  blockInvalidQaMarker,
  checkQaControl,
  completeQaControl,
  listDueQaRuns,
  markQaCleanupAttempt,
  markQaRemovalAttempt,
  markQaResourceAbsent,
  readQaPlatformRegistration,
  recordQaCleanupFailure,
  saveQaResourceIds,
  freezeQaControl,
  insertQaControlRows,
  readQaRun,
  retireQaControl,
} from './production-import-qa-control';
import { inspectQaTenant } from './production-import-qa-tenant';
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
    await markQaCleanupAttempt(env.CONTROL_DB, r);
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
      await assertQaDatabaseUnclaimed(
        env.CONTROL_DB,
        r.database_id,
        r.workspace_id,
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
    const registered = await readQaPlatformRegistration(
      env.CONTROL_DB,
      r.workspace_id,
    );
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
    await saveQaResourceIds(env.CONTROL_DB, r);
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
      await inspectQaTenant(
        r,
        Boolean(content),
        sql,
        content && state
          ? async (method) => {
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
                  r!.workspace_id,
                  r!.user_id,
                  request,
                ),
              );
              const response = await env.DISPATCHER.get(name).fetch(request);
              if (!response.ok) throw Error('inspection_unavailable');
              return ((await response.json()) as { result: unknown }).result;
            }
          : undefined,
      );
    }
    await retireQaControl(
      env.CONTROL_DB,
      r,
      env.CF_DISPATCH_NAMESPACE,
      registered,
    );
    if (content) {
      await markQaRemovalAttempt(env.CONTROL_DB, id, 'worker');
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
    await markQaResourceAbsent(env.CONTROL_DB, id, 'worker');
    if (found.length) {
      await markQaRemovalAttempt(env.CONTROL_DB, id, 'database');
      await json('/d1/database/' + r.database_id, { method: 'DELETE' });
      if (await json('/d1/database/' + r.database_id))
        throw Error('database_delete_unconfirmed');
    }
    await markQaResourceAbsent(env.CONTROL_DB, id, 'database');
    await journal.clear();
    if (!(await journal.empty())) throw Error('setup_not_empty');
    await completeQaControl(env.CONTROL_DB, r);
    return {
      complete: true,
      runId: id,
      workers: 0,
      databases: 0,
      setupKeys: 0,
    };
  } catch (error) {
    const blocked = error instanceof QaHold || error instanceof z.ZodError;
    await recordQaCleanupFailure(env.CONTROL_DB, r, blocked);
    throw error;
  }
}
export async function cleanupExpiredProductionImportQa(
  env: ProvisioningEnv,
  now = Date.now(),
) {
  for (const r of await listDueQaRuns(env.CONTROL_DB, now)) {
    if (!qaIdSchema.safeParse(r.run_id).success) {
      await blockInvalidQaMarker(env.CONTROL_DB, r.run_id);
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
