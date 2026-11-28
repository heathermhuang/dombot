import { hasSqliteTable } from '../shared/sqlite-schema';
import {
  claimHostname,
  canWriteSalesHostname,
  finishAcknowledgedSalesDetach,
  openHostingWorkspace,
  rememberHostnameProvider,
  salesHostnameCreateIntentKey,
  salesHostnameCreateIntentPath,
  unresolvedSalesHostnameCreation,
} from './hostname-claims';
import { managedHosts, operatorHosts } from '../shared/sales-managed-control';
import { z } from 'zod';
import { createHash, randomBytes } from 'node:crypto';
import { canonicalDomain } from '../shared/publication';
import { PROOF_HEADER, signGatewayRequest } from '../shared/gateway-proof';
import { workspaceKey, workspaceFor, workspaceService } from './workspaces';
import {
  salesHostingProvider,
  salesHostingTarget,
} from './sales-hosting-provider';
import { sendCloudflareZoneRequest } from './cloudflare-zone-transport';
import { readCloudflareCustomHostnameFailure } from './cloudflare-custom-hostname-outcomes';

export interface HostBinding {
  hostname: string;
  workspace_id: string;
  listing_id: string;
  domain: string;
  epoch: number;
  status: string;
  challenge_hash: string;
  provider_id: string | null;
  connection_key?: string | null;
  connection_route_id?: string | null;
  connection_intent?: string | null;
  plan: string;
  updated_at: number;
  control_expires_at: number;
  observed_revision: string | null;
  provider_status: string | null;
  ssl_status: string | null;
  next_check_at: number;
}

export function salesHostnameDetachStarted(status: string) {
  return status === 'detaching' || status === 'detached';
}

const salesProviderHostnameSchema = z
  .object({
    id: z.string().min(1),
    hostname: z.string(),
    status: z.string(),
    ssl: z.object({ status: z.string() }).passthrough(),
  })
  .passthrough();
const pendingHostnameCreation =
  'Hostname creation is awaiting provider reconciliation. Refresh the hostname status before retrying.';
const detachedCreateReadbackKey = 'hostnameCreateDetachedReadback';
const detachedCreateReadbackPath = '$.' + detachedCreateReadbackKey;
class SalesHostnameMissing extends Error {}

function storedCreateIntent(plan: Record<string, unknown> | null) {
  const intent = plan?.[salesHostnameCreateIntentKey];
  return typeof intent === 'string' ? intent : null;
}

/** Renew existing approved bindings and reconcile retained revocations. */
export async function refreshSalesHostnames(
  env: HostedEnv,
  fetcher?: typeof fetch,
) {
  if (env.SALES_CUSTOM_HOSTS_ENABLED !== 'true') return;
  const legacy = new Set(
    managedHosts(env.SALES_MANAGED_HOSTS).map((h) => h.hostname),
  );
  const policies = new Set(
    operatorHosts(env.SALES_OPERATOR_HOSTS).map((h) => h.hostname),
  );
  const names = (env.SALES_HOST_ALLOWLIST ?? '')
    .split(',')
    .filter((name) => !!name && (!legacy.has(name) || policies.has(name)));
  const now = Date.now(),
    rows = await env.CONTROL_DB.prepare(
      `SELECT s.* FROM sales_hostnames s JOIN workspaces w ON w.id=s.workspace_id
       WHERE (s.status='detaching'
         OR (s.status='detached' AND ${unresolvedSalesHostnameCreation})
         OR (s.hostname IN (SELECT value FROM json_each(?)) AND s.status IN ('active','checking-page','pending-dns','pending-tls')))
       AND s.next_check_at<=? AND ${openHostingWorkspace}
       ORDER BY s.next_check_at LIMIT 20`,
    )
      .bind(JSON.stringify(names), now)
      .all<HostBinding>();
  const controller = new SalesHostnames(env, fetcher);
  for (const queued of rows.results) {
    const row = await env.CONTROL_DB.prepare(
      `UPDATE sales_hostnames AS s SET next_check_at=?
       WHERE s.hostname=? AND s.epoch=? AND s.next_check_at<=?
       AND EXISTS(SELECT 1 FROM workspaces w WHERE w.id=s.workspace_id AND ${openHostingWorkspace})
       RETURNING *`,
    )
      .bind(now + 120_000, queued.hostname, queued.epoch, now)
      .first<HostBinding>();
    if (!row) continue;
    try {
      if (row.status === 'detached') {
        await controller.reconcileDetachedCreation(row);
        continue;
      }
      if (row.status === 'detaching') {
        if (row.connection_key)
          await controller.revokeBinding(
            row.workspace_id,
            row.listing_id,
            row.hostname,
            row.epoch,
            row.connection_key,
          );
        else
          await controller.detach(
            row.workspace_id,
            row.listing_id,
            row.hostname,
            row.epoch,
          );
        continue;
      }
      const configured = await workspaceFor(env, row.workspace_id);
      if (!configured) throw Error('Account unavailable');
      const request = new Request(
        new URL(
          `/sales-internal/host-state?listing=${row.listing_id}`,
          env.CANONICAL_ORIGIN,
        ),
      );
      request.headers.set(
        PROOF_HEADER,
        await signGatewayRequest(
          await workspaceKey(env, row.workspace_id),
          row.workspace_id,
          null,
          request,
          { purpose: 'sales-hostnames' },
        ),
      );
      const response = await workspaceService(env, configured.binding).fetch(
        request,
      );
      if (!response.ok) throw Error('Publication unavailable');
      const value = z
        .object({
          published: z
            .object({ domain: z.string(), revision: z.string() })
            .nullable(),
        })
        .parse(await response.json());
      if (!value.published || value.published.domain !== row.domain) {
        await controller.detach(
          row.workspace_id,
          row.listing_id,
          row.hostname,
          row.epoch,
        );
        continue;
      }
      const plan = z
        .object({ proof: z.object({ value: z.string() }) })
        .passthrough()
        .parse(JSON.parse(row.plan));
      const challenge = plan.proof.value.replace(/^domains-sales=/, '');
      await controller.activate(
        row.workspace_id,
        row.listing_id,
        row.hostname,
        row.epoch,
        challenge,
        value.published.revision,
      );
    } catch {
      await env.CONTROL_DB.prepare(
        'UPDATE sales_hostnames SET next_check_at=? WHERE hostname=? AND epoch=?',
      )
        .bind(Date.now() + 120_000, row.hostname, row.epoch)
        .run();
    }
  }
}
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const dnsSchema = z.object({
  Status: z.number(),
  AD: z.boolean().optional(),
  Answer: z
    .array(
      z.object({
        name: z.string(),
        type: z.number(),
        TTL: z.number(),
        data: z.string(),
      }),
    )
    .optional(),
});
export async function salesDns(
  host: string,
  type: string,
  fetcher: typeof fetch = fetch,
) {
  const prefix = [
    '_domains-sales.',
    '_domains-inquiry.',
    '_acme-challenge.',
  ].find((p) => host.startsWith(p));
  host = prefix
    ? prefix + canonicalDomain(host.slice(prefix.length))
    : canonicalDomain(host);
  const url = new URL('https://cloudflare-dns.com/dns-query');
  url.search = new URLSearchParams({ name: host, type, do: 'true' }).toString();
  const r = await fetcher(url, {
    headers: { Accept: 'application/dns-json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error('DNS observation unavailable');
  const data = dnsSchema.parse(await r.json());
  if (![0, 3].includes(data.Status))
    throw new Error('DNS validation failed. Check delegation and DNSSEC.');
  return {
    type,
    status: data.Status,
    authenticated: data.AD ?? false,
    answers: data.Answer ?? [],
  };
}
async function bindingWrite(
  env: HostedEnv,
  workspace: string,
  hostname: string,
  listing: string,
  epoch: number,
  enabled: boolean,
  fence?: () => Promise<void>,
) {
  const configured = await workspaceFor(env, workspace);
  if (!configured) throw new Error('Workspace not configured');
  const r = new Request(
    new URL('/sales-internal/host-binding', env.CANONICAL_ORIGIN),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hostname, listing, epoch, enabled }),
    },
  );
  r.headers.set(
    PROOF_HEADER,
    await signGatewayRequest(
      await workspaceKey(env, workspace),
      workspace,
      null,
      r,
      {
        purpose: 'sales-hostnames',
      },
    ),
  );
  await fence?.();
  if (!(await workspaceService(env, configured.binding).fetch(r)).ok)
    throw new Error('Tenant binding update failed');
}
export class SalesHostnames {
  constructor(
    readonly env: HostedEnv,
    readonly fetcher: typeof fetch = (...args) => fetch(...args),
    readonly fence: () => Promise<void> = async () => {},
  ) {}
  private async requireCurrentBinding(row: HostBinding, createIntent?: string) {
    await this.fence();
    const { hostname, workspace_id, listing_id, epoch } = row;
    if (
      !(await canWriteSalesHostname(
        this.env.CONTROL_DB,
        hostname,
        workspace_id,
        `${workspace_id}:${listing_id}:${epoch}`,
        row.provider_id,
        createIntent,
      ))
    )
      throw Error('Hostname claim changed. Prepare a fresh plan.');
  }
  async list(workspace: string, listing: string) {
    const rows = await this.env.CONTROL_DB.prepare(
      'SELECT * FROM sales_hostnames WHERE workspace_id=? AND listing_id=? ORDER BY hostname LIMIT 10',
    )
      .bind(workspace, listing)
      .all<HostBinding>();
    return rows.results.map((row) => {
      const r: Partial<HostBinding> = { ...row };
      delete r.challenge_hash;
      const plan = JSON.parse(row.plan);
      if (plan && typeof plan === 'object') {
        delete plan[salesHostnameCreateIntentKey];
        delete plan[detachedCreateReadbackKey];
      }
      return { ...r, plan };
    });
  }
  async plan(
    workspace: string,
    listing: string,
    hostname: string,
    domain: string,
    source: 'sales' | 'lander' = 'sales',
  ) {
    hostname = canonicalDomain(hostname);
    domain = canonicalDomain(domain);
    if (hostname !== domain && hostname !== `www.${domain}`)
      throw new Error(
        'Only this listing’s exact domain or www alias can be claimed.',
      );
    const current = await this.env.CONTROL_DB.prepare(
      'SELECT * FROM sales_hostnames WHERE hostname=?',
    )
      .bind(hostname)
      .first<HostBinding>();
    if (
      current &&
      (current.workspace_id !== workspace || current.listing_id !== listing) &&
      current.status !== 'detached'
    )
      throw new Error('This hostname is already reserved.');
    if (
      current &&
      current.status !== 'detached' &&
      current.status !== 'pending-proof'
    )
      throw new Error(
        'Detach the existing binding before preparing a new claim.',
      );
    const policy = operatorHosts(this.env.SALES_OPERATOR_HOSTS).find(
      (v) => v.hostname === hostname,
    );
    if (policy && (policy.workspace !== workspace || policy.domain !== domain))
      throw Error('This hostname belongs to another account.');
    const managed = !policy
      ? managedHosts(this.env.SALES_MANAGED_HOSTS).find(
          (v) => v.hostname === hostname,
        )
      : undefined;
    if (
      managed &&
      (managed.workspace !== workspace || managed.domain !== domain)
    )
      throw new Error('This managed hostname belongs to another account.');
    if (
      managed &&
      (managed.observedAt > Date.now() || managed.expiresAt <= Date.now())
    )
      throw new Error(
        'The operator must renew the managed hostname observation.',
      );
    const storedPlan: Record<string, unknown> | null = current
      ? JSON.parse(current.plan)
      : null;
    const observedIntent = storedCreateIntent(storedPlan);
    const unresolved = observedIntent && !current?.provider_id;
    const sameBinding =
      current?.workspace_id === workspace &&
      current.listing_id === listing &&
      current.domain === domain;
    const retainedIntent =
      sameBinding &&
      source === 'sales' &&
      (unresolved ||
        current.status !== 'detached' ||
        storedPlan?.[detachedCreateReadbackKey] === current.provider_id)
        ? observedIntent
        : null;
    if (unresolved && source === 'lander')
      throw Error(
        'Review the retained Sales hostname setup before preparing a Lander connection.',
      );
    let providerId = retainedIntent ? (current?.provider_id ?? null) : null;
    if (unresolved) {
      if (!retainedIntent) throw Error(pendingHostnameCreation);
      providerId = (await this.findProviderHostname(hostname))?.id ?? null;
      if (!providerId) throw Error(pendingHostnameCreation);
    }
    const epoch = (current?.epoch ?? 0) + 1,
      challenge = randomBytes(32).toString('base64url');
    const before = await Promise.all(
      ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'CAA', 'NS', 'DS'].map((type) =>
        salesDns(hostname, type, this.fetcher),
      ),
    );
    const target = salesHostingTarget(this.env);
    const plan = {
      hostname,
      epoch,
      observedAt: Date.now(),
      before,
      proof: {
        type: 'TXT',
        name: `_domains-sales.${hostname}`,
        value: `domains-sales=${challenge}`,
      },
      changes: target
        ? [
            {
              type: 'CNAME',
              name: hostname,
              target,
              prerequisite:
                'Apex requires qualified ALIAS/CNAME flattening or separately entitled apex proxying. No A-record target is inferred.',
            },
          ]
        : [],
      preserve: ['MX', 'TXT', 'CAA', 'NS', 'DS'],
      automaticDnsWrites: false,
      controlMethod: managed
        ? 'managed-worker'
        : policy
          ? 'operator-worker'
          : 'dns-txt',
      rollback:
        'Detach this binding first, then restore only the exact A/AAAA/CNAME records in this snapshot if those records still equal your reviewed change. Keep unrelated later changes and mail/verification records.',
    };
    const resetConnection = (await hasSqliteTable(
      this.env.CONTROL_DB,
      'lander_workspaces',
    ))
      ? ',connection_key=NULL,connection_route_id=NULL,connection_intent=NULL,connection_receipt=NULL'
      : '';
    await this.fence();
    const row = await this.env.CONTROL_DB.prepare(
      `INSERT INTO sales_hostnames(hostname,workspace_id,listing_id,domain,epoch,status,challenge_hash,provider_id,plan,updated_at) VALUES(?,?,?,?,?,'pending-proof',?,?,?,?) ON CONFLICT(hostname) DO UPDATE SET workspace_id=excluded.workspace_id,listing_id=excluded.listing_id,domain=excluded.domain,epoch=excluded.epoch,status=excluded.status,challenge_hash=excluded.challenge_hash,provider_id=excluded.provider_id,plan=excluded.plan,updated_at=excluded.updated_at,control_expires_at=0,observed_revision=NULL${resetConnection} WHERE sales_hostnames.epoch=? AND sales_hostnames.status IS ? AND sales_hostnames.provider_id IS ? AND json_extract(sales_hostnames.plan,'${salesHostnameCreateIntentPath}') IS ? RETURNING hostname`,
    )
      .bind(
        hostname,
        workspace,
        listing,
        domain,
        epoch,
        digest(challenge),
        providerId,
        JSON.stringify(
          retainedIntent
            ? { ...plan, [salesHostnameCreateIntentKey]: retainedIntent }
            : plan,
        ),
        Date.now(),
        current?.epoch ?? 0,
        current?.status ?? null,
        current?.provider_id ?? null,
        observedIntent,
      )
      .first();
    if (!row) throw new Error('The binding changed. Prepare a fresh plan.');
    return { ...plan, challenge };
  }
  private async findProviderHostname(hostname: string) {
    const query = encodeURIComponent(hostname);
    const reply = await this.provider(
      `?hostname.exact=${query}&page=1&per_page=100`,
    );
    const candidates = z
      .array(salesProviderHostnameSchema)
      .parse(reply?.result);
    if (reply?.result_info !== undefined) {
      // total_count can include unfiltered hostnames.
      const page = z
        .object({
          page: z.literal(1).optional(),
          count: z.number().int().nonnegative().optional(),
          per_page: z.number().int().positive().optional(),
        })
        .parse(reply.result_info);
      if (
        (page.count !== undefined && page.count !== candidates.length) ||
        (page.per_page !== undefined && candidates.length > page.per_page)
      )
        throw Error('Provider hostname discovery needs reconciliation.');
    }
    if (
      candidates.length > 1 ||
      candidates.some((candidate) => candidate.hostname !== hostname)
    )
      throw Error('Provider hostname identity needs reconciliation.');
    return candidates[0];
  }
  async reconcileDetachedCreation(row: HostBinding) {
    if (row.status !== 'detached' || row.provider_id) return;
    const intent = storedCreateIntent(JSON.parse(row.plan));
    if (!intent) return;
    const provider = await this.findProviderHostname(row.hostname);
    if (!provider) return;
    await this.env.CONTROL_DB.prepare(
      `UPDATE sales_hostnames AS s SET provider_id=?,updated_at=?,plan=json_set(plan,'${detachedCreateReadbackPath}',?)
       WHERE s.hostname=? AND s.workspace_id=? AND s.listing_id=? AND s.epoch=?
       AND s.status='detached' AND ${unresolvedSalesHostnameCreation}
       AND json_extract(s.plan,'${salesHostnameCreateIntentPath}')=?
       AND EXISTS(SELECT 1 FROM workspaces w WHERE w.id=s.workspace_id AND ${openHostingWorkspace})`,
    )
      .bind(
        provider.id,
        Date.now(),
        provider.id,
        row.hostname,
        row.workspace_id,
        row.listing_id,
        row.epoch,
        intent,
      )
      .run();
  }
  /** One recheck per retained claim, including before routing cutover. */
  async recheckCertificate(
    row: HostBinding,
    provider: {
      id: string;
      hostname: string;
      status: string;
      ssl: { status: string };
    },
  ) {
    const {
      hostname,
      workspace_id: workspace,
      listing_id: listing,
      epoch,
    } = row;
    if (
      this.env.SALES_CUSTOM_HOSTS_ENABLED !== 'true' ||
      !(this.env.SALES_HOST_ALLOWLIST ?? '').split(',').includes(hostname) ||
      provider.hostname !== hostname ||
      (row.provider_id && provider.id !== row.provider_id) ||
      provider.status !== 'active' ||
      provider.ssl.status !== 'pending_validation'
    )
      return;
    if (
      Object.prototype.hasOwnProperty.call(JSON.parse(row.plan), 'dcvRecheckAt')
    )
      return { recheck: 'already-attempted' };
    const dcv = z
      .object({
        method: z.literal('txt'),
        type: z.literal('dv'),
        settings: z.record(z.string(), z.unknown()).nullable().optional(),
        validation_records: z
          .array(
            z.object({ txt_name: z.string(), txt_value: z.string().min(1) }),
          )
          .min(1)
          .max(10),
      })
      .safeParse(provider.ssl);
    if (
      !dcv.success ||
      !dcv.data.validation_records.every(
        (v) =>
          v.txt_name.replace(/\.$/, '').toLowerCase() ===
          `_acme-challenge.${hostname}`,
      )
    )
      return;
    const records = dcv.data.validation_records;
    const observed = await salesDns(
      `_acme-challenge.${hostname}`,
      'TXT',
      this.fetcher,
    ).catch(() => null);
    const visible = records.filter((v) =>
      observed?.answers.some(
        (a) => a.type === 16 && a.data.replaceAll('"', '') === v.txt_value,
      ),
    ).length;
    const progress = { required: records.length, visible };
    if (visible !== records.length) return progress;
    await this.fence();
    // Claim before sending, so concurrent callers and ambiguous responses
    // cannot replay a refresh. A new hostname epoch has a separate budget.
    const attempt = Date.now();
    const claimed = await this.env.CONTROL_DB.prepare(
      "UPDATE sales_hostnames SET plan=json_set(plan,'$.dcvRecheckAt',?) WHERE hostname=? AND workspace_id=? AND listing_id=? AND epoch=? AND provider_id IS ? AND status NOT IN ('detaching','detached') AND json_type(plan,'$.dcvRecheckAt') IS NULL RETURNING hostname",
    )
      .bind(attempt, hostname, workspace, listing, epoch, row.provider_id)
      .first();
    if (!claimed) return { ...progress, recheck: 'already-attempted' };
    const ssl = {
      method: dcv.data.method,
      type: dcv.data.type,
      ...(dcv.data.settings ? { settings: dcv.data.settings } : {}),
    };
    await this.provider(`/${encodeURIComponent(provider.id)}`, {
      row,
      method: 'PATCH',
      body: { ssl },
      // Keep normal polling if the request might have reached the provider.
      allowUnknownOutcome: true,
      releaseIntent: () =>
        this.env.CONTROL_DB.prepare(
          "UPDATE sales_hostnames SET plan=json_remove(plan,'$.dcvRecheckAt') WHERE hostname=? AND workspace_id=? AND listing_id=? AND epoch=? AND provider_id IS ? AND json_extract(plan,'$.dcvRecheckAt')=?",
        )
          .bind(hostname, workspace, listing, epoch, row.provider_id, attempt)
          .run(),
    });
    return { ...progress, recheck: 'attempted' };
  }
  async provider(
    path: string,
    mutation?: {
      row: HostBinding;
      body: unknown;
      releaseIntent: () => Promise<unknown>;
    } & (
      | { method: 'POST'; createIntent: string }
      | { method: 'PATCH'; allowUnknownOutcome: true }
    ),
  ) {
    let config: ReturnType<typeof salesHostingProvider>;
    try {
      config = salesHostingProvider(this.env);
      if (mutation)
        await this.requireCurrentBinding(
          mutation.row,
          mutation.method === 'POST' ? mutation.createIntent : undefined,
        );
    } catch (error) {
      await mutation?.releaseIntent();
      throw error;
    }
    try {
      const r = await sendCloudflareZoneRequest(
        this.fetcher,
        config,
        `/custom_hostnames${path}`,
        mutation?.method ?? 'GET',
        { body: mutation?.body },
      );
      if (!r.ok || (!mutation && r.status !== 200)) {
        const creation = mutation?.method === 'POST' && path === '';
        const outcome =
          creation || (r.status === 404 && !mutation)
            ? await readCloudflareCustomHostnameFailure(r)
            : 'unknown';
        if (!mutation && outcome === 'missing')
          throw new SalesHostnameMissing(
            'Custom hostname provider no longer has the retained ID.',
          );
        if (creation && outcome === 'rejected') await mutation.releaseIntent();
        throw new Error('Custom hostname provider refused the request.');
      }
      const result = (await r.json()) as {
        success?: boolean;
        result?: unknown;
        result_info?: unknown;
      };
      if (result.success !== true)
        throw new Error(
          'Custom hostname provider refused the request. Check provider access and certificate/DNS settings.',
        );
      return result;
    } catch (error) {
      if (mutation?.method !== 'PATCH' || !mutation.allowUnknownOutcome)
        throw error;
    }
  }
  private async recoverMissingProvider(row: HostBinding) {
    const candidate = await this.findProviderHostname(row.hostname);
    if (candidate?.id === row.provider_id)
      throw Error('Provider hostname identity needs reconciliation.');
    await this.requireCurrentBinding(row);
    const db = this.env.CONTROL_DB;
    const manualBinding = (await hasSqliteTable(db, 'lander_workspaces'))
      ? 'AND connection_key IS NULL'
      : '';
    const binding = await db
      .prepare(
        `
      UPDATE sales_hostnames SET provider_id=?,provider_status=NULL,ssl_status=NULL,
        status='pending-proof',observed_revision=NULL,control_expires_at=0,updated_at=?,
        plan=json_remove(plan,'${salesHostnameCreateIntentPath}','${detachedCreateReadbackPath}','$.dcvRecheckAt')
      WHERE hostname=? AND workspace_id=? AND listing_id=? AND epoch=? AND provider_id=?
        AND status NOT IN ('detaching','detached') ${manualBinding} RETURNING *
    `,
      )
      .bind(
        candidate?.id ?? null,
        Date.now(),
        row.hostname,
        row.workspace_id,
        row.listing_id,
        row.epoch,
        row.provider_id,
      )
      .first<HostBinding>();
    if (!binding)
      throw Error('Binding changed during provider reconciliation.');
    return { candidate, binding };
  }
  private async createProviderHostname(row: HostBinding) {
    const db = this.env.CONTROL_DB;
    const identity = [
      row.hostname,
      row.workspace_id,
      row.listing_id,
      row.epoch,
    ] as const;
    const intent = crypto.randomUUID();
    const manualBinding = (await hasSqliteTable(db, 'lander_workspaces'))
      ? 'AND connection_key IS NULL'
      : '';
    const armed = await db
      .prepare(
        `
      UPDATE sales_hostnames SET plan=json_set(plan,'${salesHostnameCreateIntentPath}',?)
      WHERE hostname=? AND workspace_id=? AND listing_id=? AND epoch=?
      AND status NOT IN ('detaching','detached') AND provider_id IS NULL
      AND json_type(plan,'${salesHostnameCreateIntentPath}') IS NULL ${manualBinding}
      RETURNING hostname
    `,
      )
      .bind(intent, ...identity)
      .first();
    if (!armed) {
      await this.requireCurrentBinding(row);
      throw Error(pendingHostnameCreation);
    }
    return this.provider('', {
      row,
      method: 'POST',
      createIntent: intent,
      body: {
        hostname: row.hostname,
        ssl: {
          method: 'txt',
          type: 'dv',
          settings: { min_tls_version: '1.2' },
        },
      },
      releaseIntent: () =>
        db
          .prepare(
            `
        UPDATE sales_hostnames SET plan=json_remove(plan,'${salesHostnameCreateIntentPath}')
        WHERE hostname=? AND workspace_id=? AND listing_id=? AND provider_id IS NULL
        AND json_extract(plan,'${salesHostnameCreateIntentPath}')=?
      `,
          )
          .bind(row.hostname, row.workspace_id, row.listing_id, intent)
          .run(),
    });
  }
  async activate(
    workspace: string,
    listing: string,
    hostname: string,
    epoch: number,
    challenge: string,
    revision: string,
  ) {
    if (
      this.env.SALES_CUSTOM_HOSTS_ENABLED !== 'true' ||
      !(this.env.SALES_HOST_ALLOWLIST ?? '').split(',').includes(hostname)
    )
      throw new Error(
        'This hostname has not been qualified for the controlled rollout.',
      );
    let r = await this.env.CONTROL_DB.prepare(
      'SELECT * FROM sales_hostnames WHERE hostname=? AND workspace_id=? AND listing_id=? AND epoch=?',
    )
      .bind(hostname, workspace, listing, epoch)
      .first<HostBinding>();
    if (
      !r ||
      salesHostnameDetachStarted(r.status) ||
      digest(challenge) !== r.challenge_hash
    )
      throw new Error('Hostname claim changed. Prepare a fresh plan.');
    const policy = operatorHosts(this.env.SALES_OPERATOR_HOSTS).find(
      (v) => v.hostname === hostname,
    );
    if (
      policy &&
      (policy.workspace !== workspace || policy.domain !== r.domain)
    )
      throw Error('This hostname belongs to another account.');
    const managed = !policy
      ? managedHosts(this.env.SALES_MANAGED_HOSTS).find(
          (v) => v.hostname === hostname,
        )
      : undefined;
    if (
      managed &&
      (managed.workspace !== workspace ||
        managed.domain !== r.domain ||
        managed.observedAt > Date.now() ||
        managed.expiresAt <= Date.now())
    )
      throw new Error(
        'The managed hostname observation is unavailable or expired.',
      );
    if (!managed) {
      const proof = await salesDns(
        `_domains-sales.${hostname}`,
        'TXT',
        this.fetcher,
      );
      if (
        !proof.answers.some(
          (a) =>
            a.type === 16 &&
            a.data.replaceAll('"', '') === `domains-sales=${challenge}`,
        )
      ) {
        if (r.status === 'active') {
          await this.fence();
          const lost = await this.env.CONTROL_DB.prepare(
            "UPDATE sales_hostnames SET status='control-lost',epoch=epoch+1,control_expires_at=0,updated_at=? WHERE hostname=? AND workspace_id=? AND listing_id=? AND epoch=? AND provider_id IS ? AND status='active' RETURNING epoch",
          )
            .bind(
              Date.now(),
              hostname,
              workspace,
              listing,
              epoch,
              r.provider_id,
            )
            .first<{ epoch: number }>();
          if (lost)
            await bindingWrite(
              this.env,
              workspace,
              hostname,
              listing,
              lost.epoch,
              false,
            );
        }
        throw new Error('The domain-control TXT proof is not visible yet.');
      }
    }
    await this.fence();
    await claimHostname(
      this.env.CONTROL_DB,
      hostname,
      'sales',
      workspace,
      `${workspace}:${listing}:${epoch}`,
    );
    let provider;
    if (managed || policy) {
      provider = {
        id: (managed ?? policy)!.providerId,
        hostname,
        status: 'active',
        ssl: { status: 'active' },
      };
    } else {
      // Continue readback after a possible earlier send, even if discovery is empty.
      if (r.provider_id) {
        try {
          provider = salesProviderHostnameSchema.parse(
            (await this.provider(`/${encodeURIComponent(r.provider_id)}`))
              ?.result,
          );
        } catch (error) {
          if (!(error instanceof SalesHostnameMissing) || r.connection_key)
            throw error;
          const recovered = await this.recoverMissingProvider(r);
          r = recovered.binding;
          provider = recovered.candidate;
        }
      } else provider = await this.findProviderHostname(hostname);
      provider ??= salesProviderHostnameSchema.parse(
        (await this.createProviderHostname(r))?.result,
      );
    }
    if (provider.hostname !== hostname)
      throw new Error('Provider hostname mismatch.');
    if (!managed && !policy) {
      if (r.provider_id && r.provider_id !== provider.id)
        throw Error('Provider hostname identity changed.');
      if (
        !r.provider_id &&
        !(await this.env.CONTROL_DB.prepare(
          "UPDATE sales_hostnames SET provider_id=? WHERE hostname=? AND workspace_id=? AND listing_id=? AND epoch=? AND status NOT IN ('detaching','detached') AND (provider_id IS NULL OR provider_id=?) RETURNING hostname",
        )
          .bind(provider.id, hostname, workspace, listing, epoch, provider.id)
          .first())
      )
        throw Error('Binding changed during provider reconciliation.');
      r = { ...r, provider_id: provider.id };
    }
    if (!managed && !policy) await this.recheckCertificate(r, provider);
    const ready =
      provider.status === 'active' && provider.ssl.status === 'active';
    const state = !ready
      ? provider.status === 'active'
        ? 'pending-tls'
        : 'pending-dns'
      : r.status === 'active' && r.control_expires_at > Date.now()
        ? 'active'
        : 'checking-page';
    await this.fence();
    if (
      !(await this.env.CONTROL_DB.prepare(
        'UPDATE sales_hostnames SET provider_id=?,provider_status=?,ssl_status=?,status=?,updated_at=?,control_expires_at=? WHERE hostname=? AND workspace_id=? AND listing_id=? AND epoch=? AND provider_id IS ? RETURNING hostname',
      )
        .bind(
          provider.id,
          provider.status,
          provider.ssl.status,
          state,
          Date.now(),
          state === 'active'
            ? r.control_expires_at
            : managed
              ? managed.expiresAt
              : Date.now() + 86400_000,
          hostname,
          workspace,
          listing,
          epoch,
          r.provider_id,
        )
        .first())
    )
      throw new Error('Binding changed during activation.');
    const bound = { ...r, provider_id: provider.id };
    await rememberHostnameProvider(
      this.env.CONTROL_DB,
      hostname,
      'sales',
      `${workspace}:${listing}:${epoch}`,
      provider.id,
    );
    if (!ready)
      return {
        status: state,
        providerStatus: provider.status,
        sslStatus: provider.ssl.status,
      };
    await bindingWrite(
      this.env,
      workspace,
      hostname,
      listing,
      epoch,
      true,
      () => this.requireCurrentBinding(bound),
    );
    // The edge allows checking-page only for a signed controller probe, handled by the registry status below.
    const probe = new Request(`https://${hostname}/`, {
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    const edgeKey = z
      .record(z.string(), z.string().min(32))
      .parse(JSON.parse(this.env.SALES_EDGE_KEYS ?? '{}'))[workspace];
    if (!edgeKey) throw new Error('Public edge admission is not configured.');
    probe.headers.set(
      PROOF_HEADER,
      await signGatewayRequest(edgeKey, workspace, null, probe, {
        purpose: 'sales-public',
        host: hostname,
        listing,
        epoch,
      }),
    );
    const served = await this.fetcher(probe);
    const observed = served.headers.get('X-Domains-Sales-Revision');
    await this.fence();
    if (!served.ok || observed !== revision) {
      await this.env.CONTROL_DB.prepare(
        "UPDATE sales_hostnames SET status='checking-page',control_expires_at=0,updated_at=? WHERE hostname=? AND workspace_id=? AND epoch=? AND provider_id=?",
      )
        .bind(Date.now(), hostname, workspace, epoch, provider.id)
        .run();
      return {
        status: 'checking-page',
        error: 'The exact published revision is not served yet.',
      };
    }
    const updated = await this.env.CONTROL_DB.prepare(
      "UPDATE sales_hostnames SET status='active',observed_revision=?,updated_at=?,control_expires_at=?,next_check_at=? WHERE hostname=? AND workspace_id=? AND epoch=? AND provider_id=? AND status IN ('checking-page','active') RETURNING hostname",
    )
      .bind(
        revision,
        Date.now(),
        managed ? managed.expiresAt : Date.now() + 86400_000,
        Date.now() + 6 * 3600_000,
        hostname,
        workspace,
        epoch,
        provider.id,
      )
      .first();
    if (!updated) throw new Error('Binding changed during page verification.');
    return { status: 'active', revision, epoch };
  }
  async revokeBinding(
    workspace: string,
    listing: string,
    hostname: string,
    epoch: number,
    generation?: string,
  ) {
    await this.fence();
    const identity = [hostname, workspace, listing] as const;
    const connection = generation !== undefined ? 'AND connection_key=?' : '';
    const scope = generation !== undefined ? [generation] : [];
    const revoked =
      (await this.env.CONTROL_DB.prepare(
        `UPDATE sales_hostnames SET status='detaching',epoch=epoch+1,challenge_hash='',control_expires_at=0,updated_at=?,next_check_at=0 WHERE hostname=? AND workspace_id=? AND listing_id=? AND epoch=? AND status NOT IN ('detaching','detached') ${connection} RETURNING *`,
      )
        .bind(Date.now(), ...identity, epoch, ...scope)
        .first<HostBinding>()) ??
      (await this.env.CONTROL_DB.prepare(
        `SELECT * FROM sales_hostnames WHERE hostname=? AND workspace_id=? AND listing_id=? AND epoch IN (?,?) AND status IN ('detaching','detached') ${connection}`,
      )
        .bind(...identity, epoch, epoch + 1, ...scope)
        .first<HostBinding>());
    if (!revoked) throw new Error('Binding changed. Reload before detaching.');
    // Replaying the same disabled epoch reconciles a lost response and
    // detached rows written by the former controller.
    await bindingWrite(
      this.env,
      workspace,
      hostname,
      listing,
      revoked.epoch,
      false,
    );
    return revoked;
  }
  async detach(
    workspace: string,
    listing: string,
    hostname: string,
    epoch: number,
  ) {
    const revoked = await this.revokeBinding(
      workspace,
      listing,
      hostname,
      epoch,
    );
    if (revoked.connection_key) {
      if (
        revoked.status === 'detached' &&
        !revoked.provider_id &&
        !revoked.connection_route_id &&
        !revoked.connection_intent
      )
        return { status: 'detached', epoch: revoked.epoch };
      throw Error(
        'Routing is disabled. Restore the Lander connection to finish detaching.',
      );
    }
    const [confirmed] = await finishAcknowledgedSalesDetach(
      this.env.CONTROL_DB,
      workspace,
      {
        kind: 'binding',
        binding: { hostname, listing_id: listing, epoch: revoked.epoch },
      },
    );
    if (!confirmed) throw new Error('Binding changed during detachment.');
    return { status: 'detached', epoch: confirmed.epoch };
  }
}
