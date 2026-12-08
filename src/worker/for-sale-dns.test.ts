import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureStore, hydrateStores } from '../core/storage/namespace';
import { MemoryDocStore } from '../core/storage/doc-store';
import { createAccount } from '../core/services/accounts';
import { sourcePriceFingerprint } from '../core/publication/sales';
import { emptySale } from '../shared/hosted-sales';
import type { NativeDnsRecord } from '../shared/lander-connection';
import { ForSaleDns } from './for-sale-dns';
import { SalesStore } from './sales-store';
import { openTenantDocuments } from './storage/d1-doc-store';

const domain = 'working.io';
const name = '_for-sale.' + domain;
const value = 'v=FORSALE1;furi=https://domains.domains/' + domain;
const origin = 'https://domains.domains/w/fixture';
const providerAccount = 'a'.repeat(32);
const zone = 'b'.repeat(32);
const nameservers = ['a.ns.cloudflare.com', 'b.ns.cloudflare.com'];
const existing = [
  {
    id: 'c'.repeat(32),
    name: domain,
    type: 'A',
    content: '192.0.2.3',
    ttl: 3600,
  },
  {
    id: 'd'.repeat(32),
    name,
    type: 'TXT',
    content: '"unrelated-verification"',
    ttl: 600,
  },
];
const dynadotNameservers = ['ns1.dynadot.com', 'ns2.dynadot.com'];
const observe = () => ({
  available: true,
  price: null,
  reason: null,
  ownershipFingerprint: 'fixture-ownership',
  controlExpiresAt: Date.now() + 3600_000,
});

let miniflare: Miniflare;
let db: D1Database;
let store: SalesStore;
let id: string;
let records: NativeDnsRecord[];
let publicRecords: string[];
let delegation: string[];
let writes: string[];
let uncertain: boolean;
let dnsUnavailable: boolean;
let dynadot: boolean;

const native = (result: unknown, result_info?: object) =>
  Response.json({ success: true, result, result_info });

const transport: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname === 'cloudflare-dns.com') {
    if (url.searchParams.get('type') === 'NS')
      return Response.json({
        Status: 0,
        Answer: delegation.map((data) => ({ type: 2, data })),
      });
    return Response.json({
      Status: dnsUnavailable ? 2 : 0,
      Answer: publicRecords.map((data) => ({
        type: 16,
        name: name + '.',
        data: JSON.stringify(data),
        TTL: 600,
      })),
    });
  }

  if (url.hostname === 'api.dynadot.com' && dynadot) {
    const answer = (data: unknown) => Response.json({ code: 200, data });
    if (url.pathname.endsWith('/records') && request.method === 'GET') {
      return answer({
        glue_info: {
          glue_type: 'DNS',
          ttl: 600,
          dns_main_list: records
            .filter((r) => r.name === domain)
            .map((r) => ({
              record_type: r.type.toLowerCase(),
              record_value1: r.content,
            })),
          dns_sub_list: records
            .filter((r) => r.name === name)
            .map((r) => ({
              sub_host: '_for-sale',
              record_type: r.type.toLowerCase(),
              record_value1: r.content.replace(/^"(.*)"$/, '$1'),
            })),
        },
      });
    }
    if (url.pathname.endsWith('/nameservers'))
      return answer({
        nameserver_list: dynadotNameservers.map((server_name) => ({
          server_name,
        })),
      });
    if (url.pathname.endsWith('/dnssec'))
      return answer({ dnssec_info_list: [] });
    expect(request.method).toBe('POST');
    expect(url.pathname).toBe('/restful/v2/domains/working.io/records');
    expect(await request.json()).toEqual({
      ttl: 600,
      add_dns_to_current_setting: true,
      dns_sub_list: [
        { sub_host: '_for-sale', record_type: 'txt', record_value1: value },
      ],
    });
    writes.push(request.method);
    records.push({ id: 'new', type: 'TXT', name, ttl: 600, content: value });
    return answer({});
  }

  if (url.pathname === '/client/v4/zones')
    return native(
      [
        {
          id: zone,
          name: domain,
          status: 'active',
          type: 'full',
          account: { id: providerAccount },
          name_servers: nameservers,
        },
      ],
      { page: 1, per_page: 50, total_pages: 1, total_count: 1 },
    );

  expect(url.pathname).toBe(`/client/v4/zones/${zone}/dns_records`);
  if (request.method === 'GET') {
    return native(records, {
      page: 1,
      per_page: 100,
      total_pages: 1,
      total_count: records.length,
    });
  }

  writes.push(request.method);
  const body = (await request.json()) as NativeDnsRecord;
  expect(body).toEqual({
    type: 'TXT',
    name,
    content: JSON.stringify(value),
    ttl: 600,
  });
  if (uncertain) throw new Error('Provider response lost');
  records.push({ ...body, id: 'e'.repeat(32) });
  return native({});
};

beforeAll(async () => {
  miniflare = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'for-sale-dns-test',
          modules: true,
          script: 'export default {fetch(){return new Response("ok")}}',
          compatibilityDate: '2026-10-08',
          d1Databases: ['DB'],
        },
      ],
    }),
  );
  db = await miniflare.getD1Database('DB');
  for (const file of readdirSync('migrations').sort())
    await db.exec(
      readFileSync('migrations/' + file, 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
  store = await SalesStore.from({
    DB: db,
    DOMBOT_SECRET: btoa(String.fromCharCode(...new Uint8Array(32).fill(8))),
  });
}, 30_000);

afterAll(async () => miniflare?.dispose());

beforeEach(async () => {
  configureStore(new MemoryDocStore());
  await hydrateStores();
  await db.batch([
    db.prepare('DELETE FROM sale_dns_attempts'),
    db.prepare('DELETE FROM sale_drafts'),
  ]);
  const draft = emptySale(domain, sourcePriceFingerprint(null));
  id = draft.id;
  const revision = await store.save(draft, null);
  const review = await store.prepare([{ id, revision }], observe);
  await store.publish(review.id, observe);
  await createAccount(
    'cloudflare',
    'Cloudflare fixture',
    {
      apiToken: 'fixture-only',
      accountId: providerAccount,
    },
    undefined,
    'cloudflare',
  );
  records = structuredClone(existing);
  publicRecords = [];
  delegation = nameservers;
  writes = [];
  uncertain = false;
  dnsUnavailable = false;
  dynadot = false;
});

const service = (providers = '["cloudflare"]') =>
  new ForSaleDns(store, origin, providers, transport);

describe('sale DNS discovery', () => {
  it('observes public discovery with writes disabled and never writes during a check', async () => {
    publicRecords = [value];
    expect(await service('[]').check(id)).toMatchObject({
      state: 'verified',
      observedLinks: ['https://domains.domains/' + domain],
    });
    publicRecords.push('v=FORSALE1;furi=https://example.net/other-page');
    expect(await service('[]').check(id)).toMatchObject({ state: 'multiple' });
    expect(writes).toEqual([]);
  });

  it('appends only the exact Cloudflare TXT, keeps existing records and verifies through public DNS', async () => {
    // Workers fetch rejects calls with the DNS service as its receiver.
    const fetcher: typeof fetch = function (this: unknown, input, init) {
      if (this !== undefined) throw new TypeError('Illegal invocation');
      return transport(input, init);
    };
    const dns = new ForSaleDns(store, origin, '["cloudflare"]', fetcher);
    const { plan } = await dns.check(id);
    expect(plan?.provider).toBe('cloudflare');
    expect(writes).toEqual([]);
    expect(await dns.add(id, plan!.token)).toMatchObject({
      state: 'pending',
    });
    expect(writes).toEqual(['POST']);
    expect(records.slice(0, 2)).toEqual(existing);
    expect(await dns.add(id, plan!.token)).toMatchObject({
      state: 'pending',
    });
    publicRecords = [value];
    expect(await dns.check(id)).toMatchObject({ state: 'verified' });
    expect(writes).toEqual(['POST']);
  });

  it.each(['cloudflare', 'dynadot'] as const)(
    'admits a %s TXT append through the hosted D1 credential store',
    async (provider) => {
      const { store: documents } = await openTenantDocuments(
        db,
        new Uint8Array(32).fill(8),
      );
      configureStore(documents);
      await hydrateStores();
      await createAccount(
        provider,
        'Hosted credential fixture',
        provider === 'cloudflare'
          ? { apiToken: 'hosted-fixture-only', accountId: providerAccount }
          : { apiKey: 'hosted-fixture-key', apiSecret: 'hosted-fixture-secret' },
        undefined,
        provider,
      );
      if (provider === 'dynadot') {
        dynadot = true;
        delegation = dynadotNameservers;
      }

      const dns = service(JSON.stringify([provider]));
      const preview = await dns.check(id);
      expect(preview.plan?.provider).toBe(provider);
      await dns.add(id, preview.plan!.token);
      expect(writes).toEqual(['POST']);
      expect(
        await db
          .prepare('SELECT state FROM sale_dns_attempts WHERE listing_id=?')
          .bind(id)
          .first(),
      ).toEqual({ state: 'accepted' });
    },
    25_000,
  );

  it('limits native provider qualification to the authorized domain and expiry', async () => {
    const scope = {
      provider: 'cloudflare',
      domain,
      expiresAt: Date.now() + 60_000,
    };
    for (const setting of [
      { ...scope, domain: 'other.example' },
      { ...scope, expiresAt: Date.now() - 1 },
    ]) {
      const blocked = service(JSON.stringify(setting));
      expect(await blocked.check(id)).toMatchObject({ state: 'missing' });
      expect((await blocked.check(id)).plan).toBeUndefined();
      expect(await blocked.add(id, 'unused')).toMatchObject({ state: 'missing' });
    }
    expect(writes).toEqual([]);

    const scoped = service(JSON.stringify(scope));
    const { plan } = await scoped.check(id);
    expect(plan?.provider).toBe('cloudflare');
    expect(await scoped.add(id, plan!.token)).toMatchObject({ state: 'pending' });
    expect(writes).toEqual(['POST']);
  });

  it('claims only one provider write when two requests submit the same plan', async () => {
    const { plan } = await service().check(id);
    const results = await Promise.all([
      service().add(id, plan!.token),
      service().add(id, plan!.token),
    ]);
    expect(results.map((result) => result.state)).toEqual([
      'pending',
      'pending',
    ]);
    expect(writes).toEqual(['POST']);
  });

  it('uses the native Dynadot append and keeps the zone TTL', async () => {
    await createAccount(
      'dynadot',
      'Dynadot fixture',
      {
        apiKey: 'fixture-key',
        apiSecret: 'fixture-signing-secret',
      },
      undefined,
      'dynadot',
    );
    dynadot = true;
    delegation = dynadotNameservers;
    const dns = service('["dynadot"]');
    const { plan } = await dns.check(id);
    expect(plan?.provider).toBe('dynadot');
    expect(await dns.add(id, plan!.token)).toMatchObject({ state: 'pending' });
    expect(writes).toEqual(['POST']);
    expect(records.slice(0, 2)).toEqual(existing);
  }, 25000);

  it('holds an unknown provider result across retries and a disabled write setting', async () => {
    const { plan } = await service().check(id);
    uncertain = true;
    expect(await service().add(id, plan!.token)).toMatchObject({
      state: 'pending',
    });
    expect(await service('[]').check(id)).toMatchObject({ state: 'pending' });
    expect(await service().add(id, plan!.token)).toMatchObject({
      state: 'pending',
    });
    expect(writes).toEqual(['POST']);
  });

  it('rejects a stale plan after DNS TTL changes', async () => {
    const { plan } = await service().check(id);
    records[1].ttl = 1200;
    await expect(service().add(id, plan!.token)).rejects.toMatchObject({
      code: 'DNS_PLAN_CHANGED',
    });
    expect(writes).toEqual([]);
  });

  it('does not write for conflicts, missing authority, unavailable DNS, or a paused listing', async () => {
    const { plan } = await service().check(id);
    records.push({
      id: 'f'.repeat(32),
      name,
      type: 'TXT',
      ttl: 600,
      content: '"v=FORSALE1;furi=https://example.net/other-page"',
    });
    expect(await service().add(id, plan!.token)).toMatchObject({
      state: 'conflict',
    });
    records.pop();
    delegation = ['ns1.example.net', 'ns2.example.net'];
    expect((await service().check(id)).plan).toBeUndefined();
    dnsUnavailable = true;
    expect(await service().check(id)).toMatchObject({ state: 'unavailable' });
    const listing = await store.get(id);
    await store.availability(id, listing.operationalRevision, 'paused');
    expect(await service().add(id, plan!.token)).toMatchObject({
      state: 'ineligible',
    });
    expect(writes).toEqual([]);
  });
});
