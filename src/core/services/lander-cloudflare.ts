import { z } from 'zod';
import {
  landerDnsConnection,
  LanderDnsError,
  type LanderDnsGuard,
} from './lander-dns-connection';
import { resolveNameservers } from '../dns';
import { canonicalDomain } from '../../shared/publication';
import {
  canonicalJson,
  dnsRecordSchema,
  dnsSnapshotSchema,
  type DnsSnapshot,
  type DnsChange,
  type NativeDnsRecord,
} from '../../shared/lander-connection';
import { readBoundedUtf8 } from '../../shared/bounded-utf8';

const idSchema = z.string().regex(/^[a-f0-9]{32}$/);
const normalize = (s: string) => s.toLowerCase().replace(/\.$/, '');
const writableKeys = [
  'type',
  'name',
  'content',
  'ttl',
  'proxied',
  'priority',
  'data',
  'settings',
  'comment',
  'tags',
] as const;
export function writableRecord(record: Record<string, unknown>) {
  return Object.fromEntries(
    writableKeys
      .filter((k) => record[k] !== undefined)
      .map((k) => [k, record[k]]),
  );
}
export function sameRecord(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
) {
  const comparable = (record: Record<string, unknown>) => {
    const value = writableRecord(record);
    value.proxied = value.proxied ?? false;
    value.settings = value.settings ?? {};
    value.tags = Array.isArray(value.tags) ? [...value.tags].sort() : [];
    if (value.comment === null || value.comment === undefined)
      delete value.comment;
    return value;
  };
  return canonicalJson(comparable(a)) === canonicalJson(comparable(b));
}

/** Native record operations only. No SDK replacement method and no write retry. */
export class LanderCloudflare {
  private readonly connection: ReturnType<typeof landerDnsConnection>;

  constructor(
    readonly accountId: string,
    readonly fetcher: typeof fetch = fetch,
    admission?: LanderDnsGuard,
  ) {
    // Worker fetch rejects an unrelated class instance as its receiver.
    this.fetcher = (input, init) => fetcher(input, init);
    this.connection = landerDnsConnection(
      accountId,
      'cloudflare',
      (credentials) =>
        Boolean(credentials.apiToken) &&
        idSchema.safeParse(credentials.accountId).success,
      'Connect an enabled Cloudflare DNS account with its exact account ID.',
      fetcher,
      admission,
    );
  }
  async call(path: string, method = 'GET', body?: unknown) {
    const { credentials } = await this.connection.capture();
    let response: Response;
    try {
      const url = 'https://api.cloudflare.com/client/v4' + path;
      const init: RequestInit = {
        method,
        headers: {
          Authorization: `Bearer ${credentials.apiToken}`,
          'Content-Type': 'application/json',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      };
      response = await this.connection.send(url, init);
    } catch (error) {
      if (error instanceof LanderDnsError) throw error;
      throw new LanderDnsError(
        'DNS_UNAVAILABLE',
        'DNS provider response is unavailable. Reconcile submitted writes before retrying.',
        method !== 'GET',
      );
    }
    // Bound all provider replies, including error bodies. Never expose them.
    let raw: string;
    try {
      raw = await readBoundedUtf8(response.body, 4 * 1024 * 1024);
    } catch {
      throw new LanderDnsError(
        'DNS_REPLY',
        'DNS provider returned an unreadable reply.',
        method !== 'GET',
      );
    }
    if (method === 'GET') await this.connection.requireCurrent();
    if (!response.ok)
      throw new LanderDnsError(
        response.status === 429 ? 'DNS_RATE_LIMIT' : 'DNS_ACCESS',
        'The DNS provider refused this operation. Check permissions and retry after review.',
        method !== 'GET' && (response.status >= 500 || response.status === 429),
      );
    let value;
    try {
      value = z
        .object({
          success: z.literal(true),
          result: z.unknown(),
          result_info: z
            .object({
              page: z.number().int(),
              per_page: z.number().int(),
              total_pages: z.number().int(),
              total_count: z.number().int(),
            })
            .optional(),
        })
        .parse(JSON.parse(raw));
    } catch {
      throw new LanderDnsError(
        'DNS_REPLY',
        'The DNS provider reply could not be validated.',
        method !== 'GET',
      );
    }
    return value;
  }
  async records(zoneId: string): Promise<NativeDnsRecord[]> {
    idSchema.parse(zoneId);
    const rows: NativeDnsRecord[] = [];
    let bytes = 0;
    let page = 1,
      total: number | undefined;
    for (;;) {
      const r = await this.call(
          `/zones/${zoneId}/dns_records?per_page=100&page=${page}&order=name&direction=asc`,
        ),
        info = r.result_info;
      if (
        !info ||
        info.page !== page ||
        info.per_page !== 100 ||
        (info.total_pages < 1 &&
          !(page === 1 && info.total_count === 0 && info.total_pages === 0)) ||
        (total !== undefined && total !== info.total_count)
      )
        throw new LanderDnsError(
          'DNS_PAGINATION',
          'The complete DNS zone could not be read consistently.',
        );
      total = info.total_count;
      const part = z.array(dnsRecordSchema).max(100).parse(r.result);
      if (page === 1 && info.total_count === 0 && !part.length) return [];
      bytes += new TextEncoder().encode(JSON.stringify(part)).length;
      if (bytes > 500000)
        throw new LanderDnsError(
          'DNS_SNAPSHOT_LIMIT',
          'The complete zone exceeds the encrypted snapshot limit. No records were truncated or changed.',
        );
      rows.push(...part);
      if (
        rows.length > 100000 ||
        new Set(rows.map((v) => v.id)).size !== rows.length
      )
        throw new LanderDnsError(
          'DNS_PAGINATION',
          'DNS record pagination is inconsistent or exceeds the explicit safety limit.',
        );
      if (page === info.total_pages) {
        if (rows.length !== total)
          throw new LanderDnsError(
            'DNS_PAGINATION',
            'DNS records changed during pagination.',
          );
        return rows;
      }
      if (!part.length || page >= 1000)
        throw new LanderDnsError(
          'DNS_PAGINATION',
          'The DNS zone read was incomplete.',
        );
      page++;
    }
  }
  /** Read the exact authoritative zone without asking for unrelated web routing permissions. */
  async recordSnapshot(domain: string, zoneId?: string): Promise<DnsSnapshot> {
    domain = canonicalDomain(domain);
    const { credentials } = await this.connection.capture();
    const providerAccountId = idSchema.parse(credentials.accountId);
    const zoneSchema = z
      .object({
        id: idSchema,
        name: z.string(),
        status: z.literal('active'),
        type: z.literal('full'),
        account: z.object({ id: idSchema }),
        name_servers: z.array(z.string()).min(1),
      })
      .passthrough();
    let zone;
    if (zoneId)
      zone = zoneSchema.parse(
        (await this.call(`/zones/${idSchema.parse(zoneId)}`)).result,
      );
    else {
      const r = await this.call(
        `/zones?name=${encodeURIComponent(domain)}&account.id=${providerAccountId}&per_page=50&page=1`,
      );
      const rows = z.array(zoneSchema).max(50).parse(r.result);
      if (r.result_info?.total_count !== 1 || rows.length !== 1)
        throw new LanderDnsError(
          'DNS_ZONE',
          'An exact, unique authoritative zone is required.',
        );
      zone = rows[0];
    }
    const ns = (await resolveNameservers(domain, this.fetcher))
      .map(normalize)
      .sort();
    if (
      zone.name !== domain ||
      zone.account.id !== providerAccountId ||
      !ns.length ||
      canonicalJson(ns) !==
        canonicalJson(zone.name_servers.map(normalize).sort())
    )
      throw new LanderDnsError(
        'DNS_AUTHORITY',
        'Current nameservers must match this exact DNS account and zone. Empty evidence cannot authorize changes.',
      );
    return dnsSnapshotSchema.parse({
      provider: 'cloudflare',
      accountId: this.accountId,
      providerAccountId,
      zoneId: zone.id,
      domain,
      observedAt: Date.now(),
      nameservers: ns,
      records: await this.records(zone.id),
      dnssec: {},
      settings: {},
    });
  }

  async snapshot(domain: string, zoneId?: string): Promise<DnsSnapshot> {
    const snapshot = await this.recordSnapshot(domain, zoneId);
    // Complete provider-side routing inspection is mandatory. Missing read
    // permission is a hold, never interpreted as an empty rule set.
    const rules = await this.call(`/zones/${snapshot.zoneId}/rulesets`);
    const pageRules = await this.call(`/zones/${snapshot.zoneId}/pagerules`);
    const ruleRows = z
      .array(z.object({ phase: z.string() }).passthrough())
      .parse(rules.result);
    if (
      ruleRows.some((r) =>
        [
          'http_request_dynamic_redirect',
          'http_request_redirect',
          'http_request_origin',
        ].includes(r.phase),
      ) ||
      z.array(z.unknown()).parse(pageRules.result).length
    )
      throw new LanderDnsError(
        'DNS_ROUTING',
        'Review existing provider forwarding and origin rules before connecting.',
      );
    const dnssec = z
      .record(z.string(), z.unknown())
      .parse((await this.call(`/zones/${snapshot.zoneId}/dnssec`)).result);
    const settings = z
      .record(z.string(), z.unknown())
      .parse(
        (await this.call(`/zones/${snapshot.zoneId}/settings/cname_flattening`))
          .result,
      );
    if (
      settings.value !== 'flatten_at_root' &&
      settings.value !== 'flatten_all'
    )
      throw new LanderDnsError(
        'DNS_APEX',
        'A qualified root-domain flattening configuration is required.',
      );
    return { ...snapshot, dnssec, settings };
  }
  async write(snapshot: DnsSnapshot, change: DnsChange): Promise<void> {
    const { credentials } = await this.connection.capture();
    if (credentials.accountId !== snapshot.providerAccountId)
      throw new LanderDnsError(
        'DNS_CONNECTION',
        'The approved Cloudflare account identity changed.',
      );
    if (change.before) {
      const path = `/zones/${snapshot.zoneId}/dns_records/${idSchema.parse(change.before.id)}`;
      if (!change.after) await this.call(path, 'DELETE');
      else await this.call(path, 'PATCH', writableRecord(change.after));
    } else if (change.after)
      await this.call(
        `/zones/${snapshot.zoneId}/dns_records`,
        'POST',
        writableRecord(change.after),
      );
  }
}
