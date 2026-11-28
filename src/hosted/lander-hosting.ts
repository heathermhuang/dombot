import { z } from 'zod';
import {
  SalesHostnames,
  salesDns,
  salesHostnameDetachStarted,
  type HostBinding,
} from './sales-hostnames';
import { certificateInstructions } from './portfolio-domain-provider';
import { canonicalDomain } from '../shared/publication';
import { type LanderHostingPlan } from '../shared/lander-connection';
import {
  claimHostname,
  finishAcknowledgedSalesDetach,
  holdLanderCleanupClaim,
  rememberHostnameProvider,
  requireLanderCleanupClaim,
  salesHostnameCreateIntentPath,
} from './hostname-claims';
import { workspaceSchema } from './workspaces';
import { salesHostingProvider } from './sales-hosting-provider';
import {
  dynadotDnsSetupScope,
  dynadotDnsSetupScopeSchema,
} from '../shared/dynadot-dns-setup';
import { sendCloudflareZoneRequest } from './cloudflare-zone-transport';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import {
  readCloudflareCustomHostnameDeletion,
  readCloudflareCustomHostnameFailure,
} from './cloudflare-custom-hostname-outcomes';
import {
  readCloudflareWorkerRouteReceipt,
  readCloudflareWorkerRoutes,
  removeCloudflareWorkerRoute,
} from './cloudflare-worker-route-receipt';

interface ConnectionHost extends HostBinding {
  connection_key: string | null;
  connection_route_id: string | null;
  connection_intent: string | null;
}
interface ZoneOperation {
  releaseIntent?: () => Promise<unknown>;
  authorize?: () => Promise<void>;
}
const providerSchema = z
  .object({
    id: z.string().uuid(),
    hostname: z.string(),
    status: z.string(),
    ssl: z
      .object({
        status: z.string(),
        validation_records: z
          .array(
            z
              .object({
                txt_name: z.string().optional(),
                txt_value: z.string().optional(),
              })
              .passthrough(),
          )
          .optional(),
      })
      .passthrough(),
    ownership_verification: z
      .object({ type: z.string(), name: z.string(), value: z.string() })
      .optional(),
    custom_metadata: z.record(z.string(), z.string()).optional(),
  })
  .passthrough();
class HostingProviderReplyError extends Error {
  constructor(readonly providerStatus: number) {
    super('The hosting provider reply is unavailable or invalid.');
  }
}
export class LanderPreparationPending extends Error {}
export class LanderCertificatePlanChanged extends Error {}

/** Controlled hosting preparation is separate from the read-only DNS planner.
 * It never changes DNS, publications, delegation or existing active bindings. */
export class LanderHosting {
  constructor(
    readonly env: HostedEnv,
    readonly fetcher: typeof fetch = fetch,
    readonly fence: () => Promise<void> = async () => {},
  ) {
    // Worker fetch rejects an unrelated class instance as its receiver.
    // Keep injected transports callable through this property as well.
    this.fetcher = (input, init) => fetcher(input, init);
  }
  qualified(workspace: string, domain: string) {
    if (
      this.env.LANDER_CONNECTIONS_ENABLED !== 'true' ||
      !z
        .array(z.string().uuid())
        .parse(JSON.parse(this.env.LANDER_CONNECTION_WORKSPACES ?? '[]'))
        .includes(workspace) ||
      this.env.SALES_CUSTOM_HOSTS_ENABLED !== 'true'
    )
      throw Error(
        'Automatic lander connections are not enabled for this qualified account.',
      );
    if (
      !workspaceSchema
        .parse(JSON.parse(this.env.WORKSPACES))
        .some((w) => w.id === workspace) ||
      !z
        .record(z.string(), z.string().min(32))
        .parse(JSON.parse(this.env.SALES_EDGE_KEYS ?? '{}'))[workspace]
    )
      throw Error('The public edge is not qualified for this account.');
    const allow = new Set((this.env.SALES_HOST_ALLOWLIST ?? '').split(','));
    const fixture = dynadotDnsSetupScope(
      this.env.DYNDNS_SETUP_FIXTURE,
      workspace,
    );
    const admitted = z
      .array(z.string().uuid())
      .parse(JSON.parse(this.env.LANDER_CONNECTION_WORKSPACES ?? '[]'));
    const qualificationOnly =
      fixture?.qualifyConnection === true &&
      fixture.domain === domain &&
      admitted.length === 1 &&
      admitted[0] === workspace &&
      Number(this.env.LANDER_QUALIFIED_HOST_CAP) === 2;
    if (
      !allow.has(domain) ||
      !allow.has(`www.${domain}`) ||
      !this.env.LANDER_QUALIFIED_CNAME_TARGET ||
      this.env.LANDER_QUALIFIED_CNAME_TARGET !==
        salesHostingProvider(this.env).target ||
      (this.env.LANDER_APEX_FLATTENING_QUALIFIED !== 'true' &&
        !qualificationOnly)
    )
      throw Error(
        'Root and www routing need controlled provider and endpoint qualification.',
      );
    canonicalDomain(this.env.LANDER_QUALIFIED_CNAME_TARGET);
  }
  private async sendZoneRequest(
    path: string,
    method: string,
    body?: unknown,
    operation?: ZoneOperation,
  ) {
    const provider = salesHostingProvider(this.env);
    if (method !== 'GET') {
      try {
        await this.fence();
        await operation?.authorize?.();
      } catch (error) {
        await operation?.releaseIntent?.();
        throw error;
      }
    }
    return sendCloudflareZoneRequest(this.fetcher, provider, path, method, {
      body,
    });
  }
  async zoneCall(
    path: string,
    method = 'GET',
    body?: unknown,
    operation?: ZoneOperation,
  ): Promise<{
    result: unknown;
    result_info?: { total_count: number };
    responseStatus: number;
  }> {
    const r = await this.sendZoneRequest(path, method, body, operation);
    if (method === 'POST' && path === '/custom_hostnames' && !r.ok) {
      if ((await readCloudflareCustomHostnameFailure(r)) === 'rejected')
        await operation?.releaseIntent?.();
      throw new HostingProviderReplyError(r.status);
    }
    if (method === 'POST' && path === '/workers/routes') {
      const route = await readCloudflareWorkerRouteReceipt(r);
      if (!route) throw new HostingProviderReplyError(r.status);
      return {
        result: route,
        result_info: undefined,
        responseStatus: r.status,
      };
    }
    const retainedId = /^\/custom_hostnames\/([a-f0-9-]+)$/.exec(path)?.[1];
    if (retainedId && method === 'DELETE') {
      const outcome = await readCloudflareCustomHostnameDeletion(r, retainedId);
      if (
        outcome === 'removed' ||
        (outcome === 'verify' && (await this.zoneCall(path)).result === null)
      )
        return { result: null, responseStatus: r.status };
      throw new HostingProviderReplyError(r.status);
    }
    if (retainedId && method === 'GET' && r.status !== 200) {
      if (
        r.status === 404 &&
        (await readCloudflareCustomHostnameFailure(r)) === 'missing'
      )
        return { result: null, responseStatus: r.status };
      throw new HostingProviderReplyError(r.status);
    }
    const text = await readBoundedUtf8(
      r.body,
      1000000,
      'Hosting reply exceeded its safety limit.',
    );
    let decoded: unknown;
    try {
      decoded = JSON.parse(text);
    } catch {
      throw new HostingProviderReplyError(r.status);
    }
    const value = z
      .object({
        success: z.literal(true),
        result: z.unknown(),
        result_info: z.object({ total_count: z.number() }).optional(),
      })
      .safeParse(decoded);
    if (!r.ok || !value.success) throw new HostingProviderReplyError(r.status);
    if (retainedId && method === 'GET' && value.data.result == null)
      throw new HostingProviderReplyError(r.status);
    return { ...value.data, responseStatus: r.status };
  }
  private async workerRoutes() {
    const response = await this.sendZoneRequest('/workers/routes', 'GET');
    const routes = await readCloudflareWorkerRoutes(response);
    if (!routes) throw new HostingProviderReplyError(response.status);
    return routes;
  }
  /** Fixed current-fixture inspection only; no credentials, IDs, proofs or mutations. */
  async inspectQualification() {
    let value: unknown;
    try {
      value = JSON.parse(this.env.DYNDNS_SETUP_FIXTURE ?? 'null');
    } catch {
      return { enabled: false };
    }
    const parsed = dynadotDnsSetupScopeSchema.safeParse(value);
    if (!parsed.success) return { enabled: false };
    const fixture = dynadotDnsSetupScope(
      this.env.DYNDNS_SETUP_FIXTURE,
      parsed.data.workspace,
    );
    if (
      !fixture?.qualifyConnection ||
      Number(this.env.LANDER_QUALIFIED_HOST_CAP) !== 2
    )
      return { enabled: false };
    this.qualified(fixture.workspace, fixture.domain);
    const rows = await this.env.CONTROL_DB.prepare(
      'SELECT * FROM sales_hostnames WHERE workspace_id=? AND domain=? AND hostname IN (?,?) ORDER BY hostname',
    )
      .bind(
        fixture.workspace,
        fixture.domain,
        fixture.domain,
        `www.${fixture.domain}`,
      )
      .all<ConnectionHost>();
    const slots = [];
    for (const row of rows.results) {
      if (!row.provider_id) {
        slots.push({
          slot: row.hostname === fixture.domain ? 'root' : 'www',
          recorded: false,
        });
        continue;
      }
      const read = async (path: string) => {
        try {
          return { ok: true as const, ...(await this.zoneCall(path)) };
        } catch (error) {
          return {
            ok: false as const,
            responseStatus:
              error instanceof HostingProviderReplyError
                ? error.providerStatus
                : null,
          };
        }
      };
      const byId = await read(`/custom_hostnames/${row.provider_id}`);
      const list = await read(
        `/custom_hostnames?hostname=${encodeURIComponent(row.hostname)}&per_page=100`,
      );
      const one = providerSchema.safeParse(byId.ok ? byId.result : null),
        many = z
          .array(providerSchema)
          .max(100)
          .safeParse(list.ok ? list.result : null);
      const exact = many.success
        ? many.data.filter(
            (p) => p.id === row.provider_id && p.hostname === row.hostname,
          )
        : [];
      let planValid = false;
      try {
        const plan = JSON.parse(row.plan);
        planValid = typeof plan?.proof?.value === 'string';
      } catch {
        /* No private plan data is exposed. */
      }
      slots.push({
        slot: row.hostname === fixture.domain ? 'root' : 'www',
        recorded: true,
        planValidated: planValid,
        byIdRead: byId.ok,
        byIdStatus: byId.responseStatus,
        byIdObject: one.success,
        byIdMatches:
          one.success &&
          one.data.id === row.provider_id &&
          one.data.hostname === row.hostname,
        listRead: list.ok,
        listStatus: list.responseStatus,
        listValidated: many.success,
        listedCount: many.success ? many.data.length : null,
        hostnameMatches: many.success
          ? many.data.filter((p) => p.hostname === row.hostname).length
          : null,
        caseInsensitiveIdMatches: many.success
          ? many.data.filter(
              (p) =>
                p.id.toLowerCase() === row.provider_id!.toLowerCase() &&
                p.hostname === row.hostname,
            ).length
          : null,
        exactListedIds: exact.length,
        listedProviderStatus: exact[0]?.status.slice(0, 80) ?? null,
        listedTlsStatus: exact[0]?.ssl.status.slice(0, 80) ?? null,
        certificateRecords: exact[0]?.ssl.validation_records?.length ?? null,
      });
    }
    return { enabled: true, slots };
  }
  async preparationProvider(
    row: ConnectionHost,
    id: string,
    justCreated = false,
  ) {
    const value = await this.zoneCall(`/custom_hostnames/${id}`).then(
      (reply) => reply.result,
      (error: unknown) => {
        // Preparation can recover a positive, exact match from the list.
        // These by-ID replies do not confirm absence for cleanup.
        if (
          error instanceof HostingProviderReplyError &&
          [200, 404].includes(error.providerStatus)
        )
          return null;
        throw error;
      },
    );
    if (value === null) {
      const listed = z
        .array(providerSchema)
        .max(100)
        .safeParse(
          (
            await this.zoneCall(
              `/custom_hostnames?hostname=${encodeURIComponent(row.hostname)}&per_page=100`,
            )
          ).result,
        );
      if (!listed.success)
        throw Error('The retained hostname listing could not be validated.');
      const exact = listed.data.filter(
        (p) => p.id === id && p.hostname === row.hostname,
      );
      if (exact.length === 1) return exact[0];
      if (exact.length > 1)
        throw Error(
          'The retained hostname listing is ambiguous and needs reconciliation.',
        );
      // An accepted create can precede visibility on a provider read replica.
      // Retain its exact ID and poll reads only; never replay the creation.
      const age = Date.now() - row.updated_at;
      if (
        row.status === 'pending-proof' &&
        !row.connection_route_id &&
        (justCreated || row.connection_intent === 'create-hostname') &&
        age >= 0 &&
        age <= 600000
      )
        throw new LanderPreparationPending(
          'The created hostname is still becoming visible.',
        );
      throw Error(
        'The retained provider hostname is unavailable and needs reconciliation.',
      );
    }
    const parsed = providerSchema.safeParse(value);
    if (!parsed.success)
      throw Error(
        'The provider returned an invalid retained hostname response.',
      );
    return parsed.data;
  }
  async prepare(
    workspace: string,
    listing: string,
    domain: string,
    generation: string,
  ): Promise<LanderHostingPlan[]> {
    this.qualified(workspace, domain);
    const correlated = this.env.LANDER_CUSTOM_METADATA_QUALIFIED === 'true';
    const controller = new SalesHostnames(this.env, this.fetcher, this.fence),
      plans: LanderHostingPlan[] = [];
    for (const hostname of [domain, `www.${domain}`]) {
      let row = await this.env.CONTROL_DB.prepare(
        'SELECT * FROM sales_hostnames WHERE hostname=?',
      )
        .bind(hostname)
        .first<ConnectionHost>();
      if (row && row.connection_key !== generation && row.status !== 'detached')
        throw Error(
          'An existing hostname setup is preserved. Review or detach it before a new connection.',
        );
      if (row?.status === 'detaching')
        throw Error('Hostname revocation is still in progress.');
      if (!row || row.connection_key !== generation) {
        const plan = await controller.plan(
          workspace,
          listing,
          hostname,
          domain,
          'lander',
        );
        row = await this.env.CONTROL_DB.prepare(
          `UPDATE sales_hostnames SET connection_key=?,connection_route_id=NULL,connection_intent=NULL,connection_receipt=NULL WHERE hostname=? AND workspace_id=? AND listing_id=? AND epoch=? AND status='pending-proof' AND json_type(plan,'${salesHostnameCreateIntentPath}') IS NULL RETURNING *`,
        )
          .bind(generation, hostname, workspace, listing, plan.epoch)
          .first<ConnectionHost>();
      }
      if (
        !row ||
        row.workspace_id !== workspace ||
        row.listing_id !== listing ||
        row.connection_key !== generation
      )
        throw Error('Hostname generation changed.');
      const claim = `${workspace}:${listing}:${row.epoch}`;
      await this.fence();
      await claimHostname(
        this.env.CONTROL_DB,
        hostname,
        'sales',
        workspace,
        claim,
      );
      let provider: z.infer<typeof providerSchema>,
        justCreated = false;
      if (row.provider_id)
        provider = await this.preparationProvider(row, row.provider_id);
      else {
        const candidates = z
          .array(providerSchema)
          .max(100)
          .parse(
            (
              await this.zoneCall(
                `/custom_hostnames?hostname=${encodeURIComponent(hostname)}&per_page=100`,
              )
            ).result,
          );
        const exact = candidates.filter(
          (p) =>
            correlated &&
            p.hostname === hostname &&
            p.custom_metadata?.domains_connection === generation,
        );
        if (
          exact.length > 1 ||
          candidates.some(
            (p) =>
              p.hostname === hostname &&
              (!correlated ||
                p.custom_metadata?.domains_connection !== generation),
          )
        )
          throw Error(
            'An existing provider hostname belongs to another setup and was not adopted.',
          );
        if (exact.length) provider = exact[0];
        else {
          if (row.connection_intent)
            throw Error(
              'Hostname creation has an unknown outcome. It was not replayed. Reconcile the provider resource.',
            );
          const count = (await this.zoneCall('/custom_hostnames?per_page=1'))
            .result_info?.total_count;
          if (
            count === undefined ||
            count >= Number(this.env.LANDER_QUALIFIED_HOST_CAP ?? 0)
          )
            throw Error(
              'Qualified hostname capacity is unavailable. No paid entitlement was added.',
            );
          await this.fence();
          const epoch = row.epoch;
          const admitted = await this.env.CONTROL_DB.prepare(
            "UPDATE sales_hostnames SET connection_intent='create-hostname' WHERE hostname=? AND epoch=? AND connection_key=? AND connection_intent IS NULL RETURNING hostname",
          )
            .bind(hostname, row.epoch, generation)
            .first();
          if (!admitted)
            throw Error('Hostname creation is already in progress.');
          provider = providerSchema.parse(
            (
              await this.zoneCall(
                '/custom_hostnames',
                'POST',
                {
                  hostname,
                  ...(correlated
                    ? { custom_metadata: { domains_connection: generation } }
                    : {}),
                  ssl: {
                    method: 'txt',
                    type: 'dv',
                    settings: { min_tls_version: '1.2' },
                  },
                },
                {
                  releaseIntent: () =>
                    this.env.CONTROL_DB.prepare(
                      "UPDATE sales_hostnames SET connection_intent=NULL WHERE hostname=? AND epoch=? AND connection_key=? AND connection_intent='create-hostname' AND provider_id IS NULL",
                    )
                      .bind(hostname, epoch, generation)
                      .run(),
                },
              )
            ).result,
          );
          justCreated = true;
        }
      }
      if (
        provider.hostname !== hostname ||
        ((correlated ||
          provider.custom_metadata?.domains_connection !== undefined) &&
          provider.custom_metadata?.domains_connection !== generation)
      )
        throw Error('Hosting provider identity changed.');
      if (
        !(await this.env.CONTROL_DB.prepare(
          'UPDATE sales_hostnames SET provider_id=? WHERE hostname=? AND epoch=? AND connection_key=? RETURNING hostname',
        )
          .bind(provider.id, hostname, row.epoch, generation)
          .first())
      )
        throw Error('Hostname generation changed.');
      // Certificate instructions are asynchronous. Do not freeze a DNS review
      // from the incomplete response returned by hostname creation.
      const hasCertificateProof = () =>
        provider.ssl.validation_records?.some(
          (r) => !!r.txt_name && !!r.txt_value,
        );
      if (provider.ssl.status !== 'active' && !hasCertificateProof()) {
        provider = await this.preparationProvider(
          row,
          provider.id,
          justCreated,
        );
        if (
          provider.hostname !== hostname ||
          ((correlated ||
            provider.custom_metadata?.domains_connection !== undefined) &&
            provider.custom_metadata?.domains_connection !== generation)
        )
          throw Error('Hosting provider identity changed.');
        if (provider.ssl.status !== 'active' && !hasCertificateProof())
          throw new LanderPreparationPending(
            'Certificate validation instructions are still being prepared.',
          );
      }
      const proof = z
        .object({ proof: z.object({ value: z.string() }) })
        .passthrough()
        .parse(JSON.parse(row.plan)).proof;
      const records = [
        {
          type: 'TXT' as const,
          name: `_domains-sales.${hostname}`,
          value: proof.value,
        },
        ...certificateInstructions(provider, hostname).map((r) => {
          if (r.type !== 'TXT') throw Error('Unsupported certificate proof.');
          return { ...r, type: 'TXT' as const };
        }),
      ];
      // Install only exact routes. Existing routes, even for our Worker, must
      // already belong to this retained intent; never adopt foreign resources.
      let routeId = row.connection_route_id;
      if (!routeId) {
        const routes = await this.workerRoutes();
        if (routes.some((r) => r.pattern === hostname + '/*'))
          throw Error('An existing edge route needs ownership reconciliation.');
        await this.fence();
        const epoch = row.epoch;
        const admitted = await this.env.CONTROL_DB.prepare(
          "UPDATE sales_hostnames SET connection_intent='create-route' WHERE hostname=? AND epoch=? AND connection_key=? AND connection_intent!='create-route' RETURNING hostname",
        )
          .bind(hostname, row.epoch, generation)
          .first();
        if (!admitted) throw Error('Edge route creation needs reconciliation.');
        const route = z
          .object({
            id: z.string(),
            pattern: z.literal(hostname + '/*'),
            script: z.literal('domains-sales-lander'),
          })
          .parse(
            (
              await this.zoneCall(
                '/workers/routes',
                'POST',
                {
                  pattern: hostname + '/*',
                  script: 'domains-sales-lander',
                },
                {
                  releaseIntent: () =>
                    this.env.CONTROL_DB.prepare(
                      "UPDATE sales_hostnames SET connection_intent='prepared-hostname' WHERE hostname=? AND epoch=? AND connection_key=? AND connection_intent='create-route' AND connection_route_id IS NULL",
                    )
                      .bind(hostname, epoch, generation)
                      .run(),
                },
              )
            ).result,
          );
        routeId = route.id;
      }
      const updated = await this.env.CONTROL_DB.prepare(
        "UPDATE sales_hostnames SET provider_id=?,connection_route_id=?,connection_intent='prepared',provider_status=?,ssl_status=? WHERE hostname=? AND epoch=? AND connection_key=? RETURNING hostname",
      )
        .bind(
          provider.id,
          routeId,
          provider.status,
          provider.ssl.status,
          hostname,
          row.epoch,
          generation,
        )
        .first();
      if (!updated)
        throw Error('Hostname generation changed during preparation.');
      await rememberHostnameProvider(
        this.env.CONTROL_DB,
        hostname,
        'sales',
        claim,
        provider.id,
      );
      plans.push({
        hostname,
        epoch: row.epoch,
        challenge: proof.value.replace(/^domains-sales=/, ''),
        records,
        target: this.env.LANDER_QUALIFIED_CNAME_TARGET!,
      });
    }
    return plans;
  }
  async verify(
    workspace: string,
    listing: string,
    domain: string,
    generation: string,
    hosts: LanderHostingPlan[],
    revision: string,
  ) {
    this.qualified(workspace, domain);
    const controller = new SalesHostnames(this.env, this.fetcher, this.fence);
    let ready = true,
      certificates = true;
    for (const host of hosts) {
      const row = await this.env.CONTROL_DB.prepare(
        'SELECT * FROM sales_hostnames WHERE hostname=? AND workspace_id=? AND listing_id=? AND epoch=? AND connection_key=?',
      )
        .bind(host.hostname, workspace, listing, host.epoch, generation)
        .first<ConnectionHost>();
      if (!row?.provider_id || salesHostnameDetachStarted(row.status))
        throw Error('Hostname generation changed.');
      const provider = providerSchema.parse(
        (await this.zoneCall('/custom_hostnames/' + row.provider_id)).result,
      );
      if (
        provider.hostname !== host.hostname ||
        ((this.env.LANDER_CUSTOM_METADATA_QUALIFIED === 'true' ||
          provider.custom_metadata?.domains_connection !== undefined) &&
          provider.custom_metadata?.domains_connection !== generation)
      )
        throw Error('Provider resource is outside this connection.');
      const changedCertificate = provider.ssl.validation_records?.some(
        (v) =>
          v.txt_name &&
          v.txt_value &&
          !host.records.some(
            (r) =>
              r.name === v.txt_name!.replace(/\.$/, '').toLowerCase() &&
              r.value === v.txt_value,
          ),
      );
      if (provider.ssl.status !== 'active' && changedCertificate)
        throw new LanderCertificatePlanChanged(
          'Certificate validation changed; review the updated DNS records.',
        );
      const certificateValidation = await controller.recheckCertificate(
        row,
        provider,
      );
      await this.env.CONTROL_DB.prepare(
        'UPDATE sales_hostnames SET connection_receipt=? WHERE hostname=? AND epoch=? AND connection_key=?',
      )
        .bind(
          JSON.stringify({
            providerStatus: provider.status,
            sslStatus: provider.ssl.status,
            ...(certificateValidation ? { certificateValidation } : {}),
            checkedAt: Date.now(),
          }),
          host.hostname,
          host.epoch,
          generation,
        )
        .run();
      if (provider.ssl.status !== 'active') certificates = false;
      if (provider.status !== 'active' || provider.ssl.status !== 'active') {
        ready = false;
        continue;
      }
      // Current public DNS is independently required for each requested host.
      const cname = await salesDns(host.hostname, 'CNAME', this.fetcher);
      if (
        host.hostname !== domain &&
        !cname.answers.some(
          (a) =>
            a.type === 5 &&
            a.data.toLowerCase().replace(/\.$/, '') === host.target,
        )
      ) {
        ready = false;
        continue;
      }
      if (host.hostname === domain) {
        const actual = await salesDns(host.hostname, 'A', this.fetcher),
          target = await salesDns(host.target, 'A', this.fetcher);
        const wanted = new Set(
          target.answers.filter((a) => a.type === 1).map((a) => a.data),
        );
        if (
          !wanted.size ||
          !actual.answers.some((a) => a.type === 1 && wanted.has(a.data))
        ) {
          ready = false;
          continue;
        }
      }
      const result = await controller.activate(
        workspace,
        listing,
        host.hostname,
        host.epoch,
        host.challenge,
        revision,
      );
      if (result.status !== 'active') {
        ready = false;
        continue;
      }
      // Ordinary HTTPS carries no signed controller admission. A successful
      // internal probe alone never produces the connection's live receipt.
      const response = await this.fetcher(`https://${host.hostname}/`, {
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
      });
      const exact =
        response.ok &&
        response.headers.get('X-Domains-Sales-Revision') === revision;
      await response.body?.cancel();
      if (!exact) ready = false;
      else
        await this.env.CONTROL_DB.prepare(
          'UPDATE sales_hostnames SET connection_receipt=? WHERE hostname=? AND epoch=? AND connection_key=?',
        )
          .bind(
            JSON.stringify({
              providerStatus: provider.status,
              sslStatus: provider.ssl.status,
              dnsAt: Date.now(),
              ordinaryHttpsAt: Date.now(),
              revision,
            }),
            host.hostname,
            host.epoch,
            generation,
          )
          .run();
    }
    return ready ? 'live' : certificates ? 'tls-ready' : 'waiting';
  }
  async finishPreparation(
    workspace: string,
    listing: string,
    domain: string,
    generation: string,
  ) {
    const rows = await this.env.CONTROL_DB.prepare(
      'SELECT * FROM sales_hostnames WHERE workspace_id=? AND listing_id=? AND connection_key=?',
    )
      .bind(workspace, listing, generation)
      .all<ConnectionHost>();
    for (const row of rows.results) {
      if (
        ![domain, `www.${domain}`].includes(row.hostname) ||
        row.domain !== domain
      )
        throw Error('Preparation cleanup hostname changed.');
      if (!row.provider_id && row.connection_intent === 'create-hostname') {
        const candidates = z
          .array(providerSchema)
          .max(100)
          .parse(
            (
              await this.zoneCall(
                `/custom_hostnames?hostname=${encodeURIComponent(row.hostname)}&per_page=100`,
              )
            ).result,
          );
        const own = candidates.filter(
          (p) =>
            p.hostname === row.hostname &&
            p.custom_metadata?.domains_connection === generation,
        );
        if (
          own.length !== 1 ||
          this.env.LANDER_CUSTOM_METADATA_QUALIFIED !== 'true'
        )
          throw Error(
            'An unknown hostname creation must reconcile before preparation cleanup.',
          );
        row.provider_id = own[0].id;
        await this.env.CONTROL_DB.prepare(
          "UPDATE sales_hostnames SET provider_id=?,connection_intent='prepared-hostname' WHERE hostname=? AND connection_key=? AND epoch=? AND provider_id IS NULL",
        )
          .bind(row.provider_id, row.hostname, generation, row.epoch)
          .run();
      }
      if (!row.connection_route_id && row.connection_intent === 'create-route')
        throw Error(
          'An unknown edge-route creation must reconcile before preparation cleanup.',
        );
      const base =
        row.status === 'control-lost' || salesHostnameDetachStarted(row.status)
          ? row.epoch - 1
          : row.epoch;
      await this.finishRestore(workspace, listing, generation, [
        { hostname: row.hostname, epoch: base },
      ]);
    }
    return 'detached';
  }
  async finishRestore(
    workspace: string,
    listing: string,
    generation: string,
    hosts: Pick<LanderHostingPlan, 'hostname' | 'epoch'>[],
  ) {
    const controller = new SalesHostnames(this.env, this.fetcher, this.fence);
    for (const host of hosts) {
      const row = await this.env.CONTROL_DB.prepare(
        'SELECT * FROM sales_hostnames WHERE hostname=? AND workspace_id=? AND listing_id=? AND connection_key=?',
      )
        .bind(host.hostname, workspace, listing, generation)
        .first<ConnectionHost>();
      if (
        !row ||
        !(
          row.epoch === host.epoch ||
          (row.status === 'control-lost' && row.epoch === host.epoch + 1) ||
          (salesHostnameDetachStarted(row.status) &&
            [host.epoch + 1, host.epoch + 2].includes(row.epoch))
        )
      )
        throw Error('Restore hostname generation changed.');
      const revoked = await controller.revokeBinding(
        workspace,
        listing,
        host.hostname,
        row.epoch,
        generation,
      );
      const retained = {
        hostname: host.hostname,
        listing_id: listing,
        epoch: revoked.epoch,
        connection_key: generation,
        provider_id: revoked.provider_id,
        connection_route_id: revoked.connection_route_id ?? null,
      };
      if (
        (!retained.provider_id &&
          revoked.connection_intent === 'create-hostname') ||
        (!retained.connection_route_id &&
          revoked.connection_intent === 'create-route')
      )
        throw Error(
          'An unknown provider creation must reconcile before cleanup.',
        );
      const hasResources =
        retained.provider_id !== null || retained.connection_route_id !== null;
      const db = this.env.CONTROL_DB;
      if (hasResources) {
        await this.fence();
        await holdLanderCleanupClaim(db, workspace, retained);
      }
      const cleanup = {
        authorize: () => requireLanderCleanupClaim(db, workspace, retained),
      };
      if (retained.connection_route_id) {
        const outcome = await removeCloudflareWorkerRoute(
          {
            id: retained.connection_route_id,
            pattern: host.hostname + '/*',
            script: 'domains-sales-lander',
          },
          () => this.workerRoutes(),
          (path) => this.sendZoneRequest(path, 'DELETE', undefined, cleanup),
        );
        if (outcome === 'mismatch')
          throw Error('Restore route identity changed.');
        if (outcome === 'unknown')
          throw Error('Restore route deletion awaits provider confirmation.');
      }
      if (retained.provider_id) {
        const value = (
          await this.zoneCall('/custom_hostnames/' + retained.provider_id)
        ).result;
        if (value !== null) {
          const provider = providerSchema.parse(value);
          if (
            provider.id !== retained.provider_id ||
            provider.hostname !== host.hostname ||
            ((this.env.LANDER_CUSTOM_METADATA_QUALIFIED === 'true' ||
              provider.custom_metadata?.domains_connection !== undefined) &&
              provider.custom_metadata?.domains_connection !== generation)
          )
            throw Error('Restore provider identity changed.');
          await this.zoneCall(
            '/custom_hostnames/' + retained.provider_id,
            'DELETE',
            undefined,
            cleanup,
          );
        }
      }
      await this.fence();
      if (hasResources)
        await requireLanderCleanupClaim(db, workspace, retained);
      const [completed] = await finishAcknowledgedSalesDetach(db, workspace, {
        kind: 'lander',
        binding: retained,
      });
      if (!completed) throw Error('Lander cleanup ownership changed.');
    }
    return 'detached';
  }
}
