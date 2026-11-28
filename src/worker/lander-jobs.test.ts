import {
  beforeAll,
  beforeEach,
  afterAll,
  describe,
  it,
  expect,
  vi,
} from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync, readdirSync } from 'node:fs';
import { MemoryDocStore } from '../core/storage/doc-store';
import {
  configureStore,
  getStore,
  hydrateStores,
} from '../core/storage/namespace';
import { createAccount } from '../core/services/accounts';
import { LanderCloudflare } from '../core/services/lander-cloudflare';
import { LanderDynadot } from '../core/services/lander-dynadot';
import { SalesStore } from './sales-store';
import { LanderJobs } from './lander-jobs';
import { D1ReadGuard, openTenantDocuments } from './storage/d1-doc-store';
import { SQLITE_NOW_MS } from './storage/sqlite-clock';
import { emptySale } from '../shared/hosted-sales';
import type {
  NativeDnsRecord,
  LanderHostingPlan,
} from '../shared/lander-connection';
import { exportSales, restoreSales } from './sales-backup';
import { signGatewayRequest } from '../shared/gateway-proof';
import { Hono } from 'hono';
import { createLanderRoutes } from './lander-routes';
import { landerRequest } from '../hosted/lander-connections';

let mf: Miniflare, db: D1Database, store: SalesStore, jobs: LanderJobs;
const account = 'a'.repeat(32),
  zone = 'b'.repeat(32),
  domain = 'fixture.example';
let records: NativeDnsRecord[],
  writes: number,
  fail: 'none' | 'before' | 'after',
  nameservers: string[],
  wrongAccount: boolean,
  malformed: boolean,
  proxy: boolean;
const observation = () => ({
  price: null,
  available: true,
  reason: null,
  ownershipFingerprint: 'exact-owner',
  controlExpiresAt: Date.now() + 86400000,
});
const hosts = (name = domain): LanderHostingPlan[] =>
  [name, `www.${name}`].map((hostname) => ({
    hostname,
    epoch: 1,
    challenge: 'c'.repeat(32),
    records: [
      {
        type: 'TXT',
        name: `_domains-sales.${hostname}`,
        value: 'domains-sales=' + 'c'.repeat(32),
      },
    ],
    target: 'fallback.example',
  }));
const fetcher: typeof fetch = async (input, init) => {
  const request = input instanceof Request ? input : new Request(input, init),
    url = new URL(request.url),
    path = url.pathname;
  if (url.hostname === 'cloudflare-dns.com')
    return Response.json({
      Status: 0,
      Answer: nameservers.map((data) => ({ type: 2, data })),
    });
  const result = (value: unknown, info?: unknown) =>
    Response.json({
      success: true,
      result: value,
      ...(info ? { result_info: info } : {}),
    });
  if (path === '/client/v4/zones')
    return result(
      [
        {
          id: zone,
          name: domain,
          status: 'active',
          type: 'full',
          account: { id: wrongAccount ? 'e'.repeat(32) : account },
          name_servers: ['a.ns.cloudflare.com', 'b.ns.cloudflare.com'],
        },
      ],
      { page: 1, per_page: 50, total_pages: 1, total_count: 1 },
    );
  if (path === `/client/v4/zones/${zone}`)
    return result({
      id: zone,
      name: domain,
      status: 'active',
      type: 'full',
      account: { id: wrongAccount ? 'e'.repeat(32) : account },
      name_servers: ['a.ns.cloudflare.com', 'b.ns.cloudflare.com'],
    });
  if (path.endsWith('/dns_records') && request.method === 'GET') {
    expect(url.searchParams.get('order')).toBe('name');
    if (malformed) return new Response('broken');
    const page = Number(url.searchParams.get('page'));
    return result(records.slice((page - 1) * 100, page * 100), {
      page,
      per_page: 100,
      total_pages: Math.ceil(records.length / 100),
      total_count: records.length,
    });
  }
  if (path.includes('/dns_records') && request.method !== 'GET') {
    writes++;
    if (fail === 'before') {
      fail = 'none';
      throw Error('timeout');
    }
    const body =
      request.method === 'DELETE'
        ? null
        : ((await request.json()) as NativeDnsRecord);
    if (request.method === 'POST')
      records.push({ ...body!, id: crypto.randomUUID().replaceAll('-', '') });
    if (request.method === 'PATCH')
      records = records.map((r) =>
        r.id === path.split('/').at(-1) ? { ...r, ...body } : r,
      );
    if (request.method === 'DELETE')
      records = records.filter((r) => r.id !== path.split('/').at(-1));
    if (fail === 'after') {
      fail = 'none';
      throw Error('timeout after apply');
    }
    return result(body ?? {});
  }
  if (path.endsWith('/rulesets') || path.endsWith('/pagerules'))
    return result([]);
  if (path.endsWith('/dnssec')) return result({ status: 'active' });
  if (path.endsWith('/settings/cname_flattening'))
    return result({ value: proxy ? 'flatten_none' : 'flatten_at_root' });
  throw Error('Unexpected fixture call ' + path);
};
beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'lander-jobs-test',
          modules: true,
          script: 'export default {fetch(){return new Response("ok")}}',
          compatibilityDate: '2026-10-08',
          d1Databases: ['DB'],
        },
      ],
    }),
  );
  db = await mf.getD1Database('DB');
  for (const f of readdirSync('migrations').sort())
    await db.exec(
      readFileSync('migrations/' + f, 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
  store = await SalesStore.from({
    DB: db,
    DOMBOT_SECRET: btoa(String.fromCharCode(...new Uint8Array(32).fill(8))),
  });
}, 30000);
afterAll(async () => mf?.dispose());
beforeEach(async () => {
  vi.restoreAllMocks();
  configureStore(new MemoryDocStore());
  await hydrateStores();
  for (const table of [
    'lander_domain_locks',
    'lander_jobs',
    'lander_recovery_archive',
    'sales_events',
    'sales_reviews',
    'sales_shop',
    'sale_drafts',
  ])
    await db.prepare(`DELETE FROM ${table}`).run();
  await createAccount(
    'cloudflare',
    'DNS only',
    { apiToken: 'fixture-secret', accountId: account },
    undefined,
    'cloudflare',
  );
  records = [
    {
      id: 'd'.repeat(32),
      type: 'A',
      name: domain,
      content: '192.0.2.1',
      ttl: 3600,
      proxied: false,
      comment: 'keep',
      tags: ['owner:test'],
      settings: { ipv4_only: false },
    },
  ];
  writes = 0;
  fail = 'none';
  nameservers = ['a.ns.cloudflare.com.', 'b.ns.cloudflare.com.'];
  wrongAccount = false;
  malformed = false;
  proxy = false;
  jobs = new LanderJobs(store, observation, fetcher);
});
async function prepared() {
  const id = crypto.randomUUID();
  await jobs.create({ kind: 'domains', domains: [domain] }, id, async () => [
    domain,
  ]);
  const work = (await jobs.work())!;
  await jobs.step(work, hosts());
  const review = await jobs.get(id);
  expect(review.state).toBe('awaiting-review');
  expect(review.counts).toEqual([{ state: 'ready', count: 1 }]);
  return { id, work, review };
}
async function tick(state = 'tls-ready') {
  await db.prepare('UPDATE lander_items SET due_at=0').run();
  const work = await jobs.work();
  if (work) await jobs.step(work, undefined, state);
  return work;
}

it.each(['removed listing', 'reused listing ID', 'wrong domain'] as const)(
  'retires preparing hosted authority after a %s while preserving cleanup',
  async (mode) => {
    const id = crypto.randomUUID();
    await jobs.create({ kind: 'domains', domains: [domain] }, id, async () => [
      domain,
    ]);
    const forward = (await jobs.work())!;
    expect(forward.state).toBe('preparing');
    expect(await jobs.isWorkCurrent(forward)).toBe(true);
    if (mode === 'wrong domain') {
      await db
        .prepare(
          "UPDATE sale_drafts SET domain_hash='unrelated-domain' WHERE id=?",
        )
        .bind(forward.listing)
        .run();
    } else {
      await store.removeNames([domain]);
      expect(
        await db
          .prepare(
            'SELECT listing_id FROM lander_listing_retirements WHERE job_id=?',
          )
          .bind(id)
          .first(),
      ).toEqual({ listing_id: forward.listing });
      if (mode === 'reused listing ID') {
        const replacement = emptySale(domain, 'fixture-recreated');
        replacement.id = forward.listing;
        await store.save(replacement, null);
      }
    }
    expect(await jobs.isWorkCurrent(forward)).toBe(false);
    await jobs.step(forward, hosts(), undefined, forward.authority);
    expect(await jobs.work()).toBeNull();
    expect((await jobs.get(id)).items[0]).toMatchObject({
      state: 'held',
      reason: expect.stringContaining('Sales listing was removed'),
    });
    expect(await jobs.due()).toBeNull();
    await jobs.restore(id);
    const cleanup = (await jobs.work())!;
    expect(cleanup.state).toBe('cleanup');
    expect(await jobs.isWorkCurrent(cleanup)).toBe(true);
    await jobs.step(cleanup, undefined, 'detached', cleanup.authority);
    expect((await jobs.get(id)).items[0].state).toBe('restored');
    expect(writes).toBe(0);
  },
);

it.each(['before discovery', 'during discovery'] as const)(
  'prevents an unbound Lander item from recreating a listing removed %s',
  async (when) => {
    const original = emptySale(domain, 'fixture-original');
    await store.save(original, null);
    const id = crypto.randomUUID();
    await jobs.create({ kind: 'domains', domains: [domain] }, id, async () => [
      domain,
    ]);
    if (when === 'before discovery') await store.removeNames([domain]);
    const open = store.open.bind(store);
    let opens = 0;
    const discovery = vi
      .spyOn(store, 'open')
      .mockImplementation(async (sealed, schema) => {
        const payload = await open(sealed, schema);
        if (when === 'during discovery' && ++opens === 2)
          await store.removeNames([domain]);
        return payload;
      });
    try {
      expect(await jobs.work()).toBeNull();
    } finally {
      discovery.mockRestore();
    }
    expect(await jobs.work()).toBeNull();
    expect(
      await db.prepare('SELECT count(*) n FROM sale_drafts').first('n'),
    ).toBe(0);
    expect(
      await db
        .prepare(
          'SELECT listing_id FROM lander_listing_retirements WHERE job_id=?',
        )
        .bind(id)
        .first(),
    ).toEqual({ listing_id: original.id });
    expect((await jobs.get(id)).items[0].state).toBe('held');
    expect((await jobs.restore(id)).items[0].state).toBe('restored');
    expect(writes).toBe(0);
  },
);

it('checks the exact listing again after validating a running work token', async () => {
  const { id, review } = await prepared();
  await jobs.approve(id, review.digest!);
  const forward = (await jobs.work())!;
  const hash = store.hash.bind(store);
  let removed = false;
  const hashing = vi
    .spyOn(store, 'hash')
    .mockImplementation(async (purpose, value) => {
      if (!removed && purpose === 'lander-work') {
        removed = true;
        await store.removeNames([domain]);
      }
      return hash(purpose, value);
    });
  try {
    expect(await jobs.isWorkCurrent(forward)).toBe(false);
    expect(removed).toBe(true);
  } finally {
    hashing.mockRestore();
  }
  expect(await jobs.work()).toBeNull();
  expect((await jobs.get(id)).items[0].state).toBe('held');
  await jobs.restore(id);
  const restore = (await jobs.work())!;
  expect(restore.state).toBe('restore');
  expect(await jobs.isWorkCurrent(restore)).toBe(true);
  expect(writes).toBe(0);
});

it.each([
  'acknowledged deletion',
  'unrecorded deletion',
  'successor listing',
  'reused listing ID',
  'pending sale',
  'changed DNS authority',
  'uncertain submission',
  'forward work',
] as const)('scopes Lander recovery after %s', async (mode) => {
  const original = structuredClone(records);
  const { id, review, work } = await prepared();
  await jobs.approve(id, review.digest!);
  if (mode === 'uncertain submission') fail = 'before';
  await tick();
  expect(writes).toBe(1);
  if (mode === 'unrecorded deletion')
    await db
      .prepare('DELETE FROM sale_drafts WHERE id=?')
      .bind(work.listing)
      .run();
  else await store.removeNames([domain]);
  expect(
    await db
      .prepare(
        'SELECT listing_id FROM lander_listing_retirements WHERE job_id=?',
      )
      .bind(id)
      .first(),
  ).toEqual(
    mode === 'unrecorded deletion' ? null : { listing_id: work.listing },
  );
  if (mode === 'successor listing' || mode === 'reused listing ID') {
    const draft = emptySale(domain, 'fixture-replacement');
    if (mode === 'reused listing ID') draft.id = work.listing;
    await store.save(draft, null);
  }
  if (mode === 'changed DNS authority') nameservers = ['elsewhere.example.'];
  jobs = new LanderJobs(
    store,
    () => ({
      ...observation(),
      available: false,
      controlExpiresAt: 0,
      transactionState: mode === 'pending sale' ? 'pending' : null,
    }),
    fetcher,
  );
  if (mode !== 'forward work') await jobs.restore(id);
  await tick('detached');
  if (mode === 'acknowledged deletion') {
    expect(writes).toBe(2);
    await tick('detached');
    expect((await jobs.get(id)).items[0].state).toBe('restored');
    expect(records).toEqual(original);
    expect(
      await db
        .prepare('SELECT count(*) n FROM lander_domain_locks WHERE job_id=?')
        .bind(id)
        .first('n'),
    ).toBe(0);
  } else {
    expect(writes).toBe(1);
    expect((await jobs.get(id)).items[0].state).toBe('held');
    if (mode === 'uncertain submission')
      expect((await jobs.get(id)).items[0].reason).toContain(
        'may arrive later',
      );
    expect(
      await db
        .prepare('SELECT count(*) n FROM lander_domain_locks WHERE job_id=?')
        .bind(id)
        .first('n'),
    ).toBe(1);
  }
});

it('rolls a Lander retirement receipt back when listing deletion fails', async () => {
  const { id, work } = await prepared();
  await db.exec(
    "CREATE TRIGGER refuse_fixture_sale_delete BEFORE DELETE ON sale_drafts BEGIN SELECT RAISE(ABORT,'fixture sale deletion failed'); END;",
  );
  try {
    await expect(store.removeNames([domain])).rejects.toThrow(
      'fixture sale deletion failed',
    );
    expect(
      await db
        .prepare(
          'SELECT listing_id FROM lander_listing_retirements WHERE job_id=?',
        )
        .bind(id)
        .first(),
    ).toBeNull();
    expect((await store.get(work.listing)).draft.domain).toBe(domain);
  } finally {
    await db.exec('DROP TRIGGER refuse_fixture_sale_delete');
  }
});

it.each(['retired', 'live'] as const)(
  'stops %s listing recovery when a successor appears during DNS readback',
  async (source) => {
    const { id, review } = await prepared();
    await jobs.approve(id, review.digest!);
    await tick();
    expect(writes).toBe(1);
    if (source === 'retired') await store.removeNames([domain]);
    await jobs.restore(id);
    let added = false;
    const replaceDuringRead: typeof fetch = async (input, init) => {
      const request =
        input instanceof Request ? input : new Request(input, init);
      if (
        !added &&
        request.method === 'GET' &&
        new URL(request.url).pathname.endsWith('/dns_records')
      ) {
        added = true;
        if (source === 'live') await store.removeNames([domain]);
        await store.save(emptySale(domain, 'fixture-successor'), null);
      }
      return fetcher(request);
    };
    jobs = new LanderJobs(store, observation, replaceDuringRead);
    await tick('detached');
    expect(added).toBe(true);
    expect(writes).toBe(1);
    expect((await jobs.get(id)).items[0]).toMatchObject({
      state: 'held',
      reason: expect.stringContaining('recovery authority changed'),
    });
  },
);

describe('native Cloudflare qualification', () => {
  it('enumerates multiple DNS pages with all metadata intact', async () => {
    records = Array.from({ length: 205 }, (_, i) => ({
      id: i.toString(16).padStart(32, '0'),
      type: 'TXT',
      name: `s${i}.${domain}`,
      content: 'proof ' + i,
      ttl: 3600,
      comment: 'private note',
      tags: ['owner:record'],
    }));
    const result = await new LanderCloudflare('cloudflare', fetcher).snapshot(
      domain,
    );
    expect(result.records).toEqual(records);
    expect(writes).toBe(0);
    records = [];
    expect(
      (await new LanderCloudflare('cloudflare', fetcher).snapshot(domain))
        .records,
    ).toEqual([]);
  });
  it.each(['empty', 'wrong-account', 'no-apex', 'malformed'] as const)(
    'fails closed for %s',
    async (mode) => {
      if (mode === 'empty') nameservers = [];
      if (mode === 'wrong-account') wrongAccount = true;
      if (mode === 'no-apex') proxy = true;
      if (mode === 'malformed') malformed = true;
      await expect(
        new LanderCloudflare('cloudflare', fetcher).snapshot(domain),
      ).rejects.toThrow();
      expect(writes).toBe(0);
    },
  );
});
describe('durable exact lander manifests and recovery', () => {
  it('matches Unicode search through the shared Worker-safe domain normalizer', async () => {
    await store.save(emptySale('xn--fiqs8s.example', 'none'), null);
    const view = await jobs.create(
      { kind: 'matching-listings', q: '中国', mode: '', state: 'All' },
      crypto.randomUUID(),
      async () => ['xn--fiqs8s.example'],
    );
    expect(view.total).toBe(1);
    expect(view.items[0].domain).toBe('xn--fiqs8s.example');
  });
  it('freezes 521 all-matching listings across server pages and internal inserts', async () => {
    for (let i = 0; i < 521; i++) {
      const d = emptySale(`selected-${i}.example`, 'none');
      d.priceSource = null;
      await store.save(d, null);
    }
    const id = crypto.randomUUID(),
      view = await jobs.create(
        { kind: 'matching-listings', q: '', mode: '', state: 'All' },
        id,
        async () => [],
      );
    expect(view.total).toBe(521);
    expect(view.items).toHaveLength(100);
    expect(view.cursor).toBe(99);
    await store.save(emptySale('later.example', 'none'), null);
    expect((await jobs.get(id)).total).toBe(521);
    expect((await jobs.get(id, 499)).items).toHaveLength(21);
  }, 30000);
  it.each(['live discovery', 'expired reply', 'expired failure'] as const)(
    'preserves the preparation checkpoint during %s',
    async (action) => {
      const id = crypto.randomUUID();
      await jobs.create(
        { kind: 'domains', domains: [domain] },
        id,
        async () => [domain],
      );
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const stepEntered = Promise.withResolvers<void>();
      const releaseStep = Promise.withResolvers<void>();
      const discovery = new LanderJobs(
        store,
        observation,
        async (input, init) => {
          const response = await fetcher(input, init);
          if (String(input).endsWith('/settings/cname_flattening')) {
            entered.resolve();
            await release.promise;
            if (action === 'expired failure')
              throw new Error('The old DNS read failed.');
          }
          return response;
        },
      );
      const old = discovery.work();
      let active: Promise<void> | undefined;
      const checkpoint = () =>
        db
          .prepare(
            'SELECT ordinal,generation,sealed,lease,state FROM lander_items WHERE job_id=?',
          )
          .bind(id)
          .first<{
            ordinal: number;
            generation: string;
            sealed: string;
            lease: string | null;
            state: string;
          }>();
      try {
        await Promise.race([
          entered.promise,
          old.then(() => {
            throw new Error('Expected discovery to pause.');
          }),
        ]);
        const held = (await checkpoint())!;
        expect(held.lease).toBeTruthy();
        const contender = new LanderJobs(store, observation, fetcher);
        if (action === 'live discovery') {
          expect(await contender.work()).toBeNull();
          await contender.step(
            { job: id, ordinal: held.ordinal, generation: held.generation },
            hosts(),
          );
          expect(await checkpoint()).toEqual(held);
          release.resolve();
          const current = await old;
          expect(current?.job).toBe(id);
          expect((await checkpoint())!.lease).toBeNull();
          expect(
            JSON.parse(await store.cipher.open((await checkpoint())!.sealed))
              .snapshot,
          ).toBeDefined();
          return;
        }

        const extra = {
          id: 'e'.repeat(32),
          type: 'TXT',
          name: 'later.fixture.example',
          content: 'new observation',
          ttl: 1800,
        };
        records.push(extra);
        await db
          .prepare('UPDATE lander_items SET lease_until=1 WHERE job_id=?')
          .bind(id)
          .run();
        const current = await contender.work();
        expect(current?.job).toBe(id);
        const step = new LanderJobs(
          store,
          async () => {
            stepEntered.resolve();
            await releaseStep.promise;
            return observation();
          },
          fetcher,
        );
        active = step.step(current!, hosts());
        await Promise.race([
          stepEntered.promise,
          active.then(() => {
            throw new Error('Expected the new step to pause.');
          }),
        ]);
        const owned = (await checkpoint())!;
        expect(owned.lease).toBeTruthy();
        expect(
          JSON.parse(await store.cipher.open(owned.sealed)).snapshot.records,
        ).toContainEqual(extra);
        release.resolve();
        expect(await old).toBeNull();
        expect(await checkpoint()).toEqual(owned);
        releaseStep.resolve();
        await active;
        expect((await contender.get(id)).state).toBe('awaiting-review');
      } finally {
        release.resolve();
        releaseStep.resolve();
        await Promise.allSettled([old, active]);
      }
    },
    12000,
  );

  it('drops a prepared work hint when the job is cancelled while its snapshot is opening', async () => {
    const id = crypto.randomUUID();
    await jobs.create({ kind: 'domains', domains: [domain] }, id, async () => [
      domain,
    ]);
    expect((await jobs.work())?.job).toBe(id);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const open = store.open.bind(store);
    const pause = vi
      .spyOn(store, 'open')
      .mockImplementationOnce(async (sealed, schema) => {
        const payload = await open(sealed, schema);
        entered.resolve();
        await release.promise;
        return payload;
      });
    const pending = jobs.work();
    try {
      await Promise.race([
        entered.promise,
        pending.then(() => {
          throw new Error('Expected the work hint to wait.');
        }),
      ]);
      expect((await jobs.cancel(id)).state).toBe('cancelled');
      release.resolve();
      expect(await pending).toBeNull();
    } finally {
      release.resolve();
      await Promise.allSettled([pending]);
      pause.mockRestore();
    }
  });

  it.each(['expires in queue', 'remains current'] as const)(
    'checks the stored Lander confirmation deadline when it %s',
    async (action) => {
      const { id, review } = await prepared();
      const { expires_at: deadline } = (await db
        .prepare(
          `UPDATE lander_jobs SET expires_at=${SQLITE_NOW_MS}+? WHERE id=? RETURNING expires_at`,
        )
        .bind(action === 'expires in queue' ? 1500 : 60_000, id)
        .first<{ expires_at: number }>())!;
      const checkpoint = () =>
        db
          .prepare('SELECT state,digest FROM lander_items WHERE job_id=?')
          .bind(id)
          .first<{ state: string; digest: string }>();
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const atomic = store.atomic.bind(store);
      const pause = vi
        .spyOn(store, 'atomic')
        .mockImplementationOnce(async (statements) => {
          entered.resolve();
          await release.promise;
          await atomic(statements);
        });
      const approving = jobs.approve(id, review.digest!);
      try {
        await Promise.race([
          entered.promise,
          approving.then(() => {
            throw new Error('Expected confirmation to wait before the batch.');
          }),
        ]);
        const before = await checkpoint();
        expect(before?.state).toBe('ready');
        expect((await jobs.get(id)).state).toBe('awaiting-review');
        if (action === 'expires in queue') {
          await new Promise<void>((resolve) =>
            setTimeout(resolve, Math.max(25, deadline - Date.now() + 25)),
          );
          const clock = await db
            .prepare(`SELECT ${SQLITE_NOW_MS} AS now`)
            .first<{ now: number }>();
          expect(clock!.now).toBeGreaterThanOrEqual(deadline);
          release.resolve();
          await expect(approving).rejects.toMatchObject({ status: 409 });
          expect((await jobs.get(id)).state).toBe('awaiting-review');
          expect(await checkpoint()).toEqual(before);
        } else {
          release.resolve();
          expect((await approving).state).toBe('running');
          expect(await checkpoint()).toEqual({ ...before, state: 'queued' });
          await db
            .prepare('UPDATE lander_jobs SET expires_at=1 WHERE id=?')
            .bind(id)
            .run();
          expect((await jobs.approve(id, review.digest!)).state).toBe(
            'running',
          );
        }
        expect(writes).toBe(0);
      } finally {
        release.resolve();
        await Promise.allSettled([approving]);
        pause.mockRestore();
      }
    },
    12000,
  );

  it.each([
    'removed listing',
    'reused listing ID',
    'listing from another domain',
    'unbound item',
    'removal during approval',
  ] as const)(
    'leaves the reviewed manifest unqueued after %s',
    async (change) => {
      const { id, work, review } = await prepared();
      const atomic = store.atomic.bind(store);
      const deleteListing = () => store.removeNames([domain]);
      const before = async () =>
        db
          .prepare('SELECT state,digest FROM lander_items WHERE job_id=?')
          .bind(id)
          .first();
      const ready = await before();
      if (change === 'removed listing' || change === 'reused listing ID') {
        await deleteListing();
        if (change === 'reused listing ID') {
          const replacement = emptySale(domain, 'fixture-replacement');
          replacement.id = work.listing;
          await store.save(replacement, null);
        }
      } else if (change === 'listing from another domain')
        await db
          .prepare(
            "UPDATE sale_drafts SET domain_hash='unrelated-domain' WHERE id=?",
          )
          .bind(work.listing)
          .run();
      else if (change === 'unbound item')
        await db
          .prepare('UPDATE lander_items SET listing_id=NULL WHERE job_id=?')
          .bind(id)
          .run();
      const inFlight =
        change === 'removal during approval'
          ? vi
              .spyOn(store, 'atomic')
              .mockImplementationOnce(async (statements) => {
                await deleteListing();
                return atomic(statements);
              })
          : null;
      try {
        await expect(jobs.approve(id, review.digest!)).rejects.toMatchObject({
          code: 'REVISION_CHANGED',
          status: 409,
        });
      } finally {
        inFlight?.mockRestore();
      }
      expect(await before()).toEqual(ready);
      expect((await jobs.get(id)).state).toBe('awaiting-review');
      expect(await jobs.work()).toBeNull();
      expect(writes).toBe(0);
    },
  );

  it('approves current ready items while preserving a hold already in the review', async () => {
    const id = crypto.randomUUID();
    const domains = [domain, 'withheld.example'];
    await jobs.create({ kind: 'domains', domains }, id, async () => domains);
    const first = (await jobs.work())!;
    expect(first.domain).toBe(domain);
    await jobs.step(first, hosts());
    expect(await jobs.work()).toBeNull();
    const review = await jobs.get(id);
    expect(review.state).toBe('awaiting-review');
    expect(review.items.map(({ state }) => state)).toEqual(['ready', 'held']);
    const approved = await jobs.approve(id, review.digest!);
    expect(approved.state).toBe('running');
    expect(approved.items.map(({ state }) => state)).toEqual([
      'queued',
      'held',
    ]);
    expect(writes).toBe(0);
  });

  it.each([
    ['draft edit', 'before approval'],
    ['draft edit', 'during approval'],
    ['draft edit', 'after approval'],
    ['draft edit', 'during authority validation'],
    ['replacement publication', 'before approval'],
    ['replacement publication', 'after approval'],
    ['withdrawal', 'after approval'],
    ['pause', 'before approval'],
    ['pause', 'during approval'],
    ['pause', 'after approval'],
  ] as const)(
    'binds hosted authority to the reviewed versions after a %s %s',
    async (change, phase) => {
      const draft = emptySale(domain, 'none');
      draft.priceSource = null;
      const revision = await store.save(draft, null);
      const publish = async () => {
        const review = await store.prepare(
          [{ id: draft.id, revision }],
          observation,
        );
        await store.publish(review.id, observation);
      };
      await publish();
      const { id, review } = await prepared();
      const changeListing = async () => {
        if (change === 'draft edit')
          await store.save(
            { ...draft, description: 'Edited after Lander review' },
            revision,
          );
        else if (change === 'replacement publication') {
          await publish();
          const current = await store.get(draft.id);
          expect(current.revision).toBe(revision);
          expect(current.published?.revision).not.toBe(
            review.items[0].publication?.revision,
          );
        } else if (change === 'withdrawal') {
          await store.unpublish(draft.id, revision);
        } else {
          const current = await store.get(draft.id);
          await store.availability(
            draft.id,
            current.operationalRevision,
            'paused',
          );
          const paused = await store.get(draft.id);
          expect(paused.revision).toBe(revision);
          expect(paused.published?.revision).toBe(
            review.items[0].publication?.revision,
          );
        }
      };
      const approve = () => jobs.approve(id, review.digest!);
      if (
        phase === 'after approval' ||
        phase === 'during authority validation'
      ) {
        await approve();
        const work = (await jobs.work())!;
        expect(await jobs.isWorkCurrent(work)).toBe(true);
        if (phase === 'during authority validation') {
          const hash = store.hash.bind(store);
          vi.spyOn(store, 'hash').mockImplementationOnce(
            async (purpose, value) => {
              const authority = await hash(purpose, value);
              await changeListing();
              return authority;
            },
          );
        } else {
          await changeListing();
        }
        expect(await jobs.isWorkCurrent(work)).toBe(false);
        await jobs.step(work, hosts(), 'tls-ready', work.authority);
        expect(await jobs.work()).toBeNull();
        expect((await jobs.get(id)).items[0]).toMatchObject({
          state: 'held',
          reason: expect.stringContaining('listing or public terms changed'),
        });
        await jobs.restore(id);
        const recovery = (await jobs.work())!;
        expect(recovery.state).toBe('restore');
        expect(await jobs.isWorkCurrent(recovery)).toBe(true);
        await jobs.step(recovery, undefined, 'detached', recovery.authority);
        expect((await tick('detached'))?.state).toBe('restored-dns');
        expect((await jobs.get(id)).items[0].state).toBe('restored');
      } else {
        if (phase === 'before approval') await changeListing();
        else {
          const atomic = store.atomic.bind(store);
          vi.spyOn(store, 'atomic').mockImplementationOnce(
            async (statements) => {
              await changeListing();
              return atomic(statements);
            },
          );
        }
        await expect(approve()).rejects.toMatchObject({
          code: 'REVISION_CHANGED',
        });
        expect((await jobs.get(id)).items[0].state).toBe('ready');
        expect((await jobs.get(id)).state).toBe('awaiting-review');
      }
      expect(writes).toBe(0);
    },
  );

  it.each(['before approval', 'after approval'] as const)(
    'stops first publication when the Sales operational revision changes %s',
    async (when) => {
      const { id, work, review } = await prepared();
      const original = await store.get(work.listing);
      const pause = async () => {
        await store.availability(
          work.listing,
          original.operationalRevision,
          'paused',
        );
        const current = await store.get(work.listing);
        expect(current).toMatchObject({
          revision: original.revision,
          availability: original.availability,
          published: null,
        });
        expect(current.operationalRevision).not.toBe(
          original.operationalRevision,
        );
      };
      if (when === 'before approval') {
        await pause();
        await expect(jobs.approve(id, review.digest!)).rejects.toMatchObject({
          code: 'REVISION_CHANGED',
        });
        expect((await jobs.get(id)).items[0].state).toBe('ready');
      } else {
        await jobs.approve(id, review.digest!);
        const forward = (await jobs.work())!;
        expect(await jobs.isWorkCurrent(forward)).toBe(true);
        await pause();
        expect(await jobs.isWorkCurrent(forward)).toBe(false);
        await jobs.step(forward, undefined, 'tls-ready', forward.authority);
        expect(await jobs.work()).toBeNull();
        expect((await jobs.get(id)).items[0].state).toBe('held');
      }
      expect((await store.get(work.listing)).published).toBeNull();
      expect(writes).toBe(0);
    },
  );

  it('uses the Sales review operation revision when it changes during Lander preparation', async () => {
    const prepare = store.prepare.bind(store);
    vi.spyOn(store, 'prepare').mockImplementationOnce(
      async (ids, observe, shop) => {
        const { id } = ids[0];
        const saved = await store.get(id);
        await store.availability(id, saved.operationalRevision, 'paused');
        return prepare(ids, observe, shop);
      },
    );
    const { id, work, review } = await prepared();
    await jobs.approve(id, review.digest!);
    await tick();
    expect((await store.get(work.listing)).published?.revision).toBe(
      review.items[0].publication?.revision,
    );
    expect(writes).toBe(1);
  });

  it('recovers the reviewed versions of existing ready and running items from their sealed plans', async () => {
    const { id, work, review } = await prepared();
    const dropLookup = () =>
      db
        .prepare('DELETE FROM lander_reviewed_listings WHERE job_id=?')
        .bind(id)
        .run();
    const lookup = () =>
      db
        .prepare(
          'SELECT listing_id,draft_revision,publication_revision,private_operational_revision FROM lander_reviewed_listings WHERE job_id=?',
        )
        .bind(id)
        .first();
    const expected = {
      listing_id: work.listing,
      draft_revision: (await store.get(work.listing)).revision,
      publication_revision: review.items[0].publication?.revision,
      private_operational_revision: (await store.get(work.listing))
        .operationalRevision,
    };
    expect(await lookup()).toEqual(expected);
    await db
      .prepare(
        'UPDATE lander_reviewed_listings SET private_operational_revision=NULL WHERE job_id=?',
      )
      .bind(id)
      .run();
    await jobs.approve(id, review.digest!);
    expect(await lookup()).toEqual(expected);
    await dropLookup();
    const recovered = (await jobs.work())!;
    expect(await jobs.isWorkCurrent(recovered)).toBe(true);
    expect(await lookup()).toEqual(expected);
    await jobs.step(recovered, undefined, 'tls-ready', recovered.authority);
    expect(writes).toBe(1);
  });

  it.each(['missing table', 'older lookup table'] as const)(
    'pauses approval and forward work with a %s while admitting restore',
    async (schema) => {
      const { id, review } = await prepared();
      const remove = () =>
        db.exec(
          schema === 'missing table'
            ? 'ALTER TABLE lander_reviewed_listings RENAME TO reviewed_listings_fixture'
            : 'ALTER TABLE lander_reviewed_listings DROP COLUMN private_operational_revision',
        );
      const restore = () =>
        db.exec(
          schema === 'missing table'
            ? 'ALTER TABLE reviewed_listings_fixture RENAME TO lander_reviewed_listings'
            : 'ALTER TABLE lander_reviewed_listings ADD COLUMN private_operational_revision TEXT',
        );
      await remove();
      try {
        await expect(jobs.approve(id, review.digest!)).rejects.toMatchObject({
          code: 'SCHEMA_UNAVAILABLE',
        });
      } finally {
        await restore();
      }
      await jobs.approve(id, review.digest!);
      const forward = (await jobs.work())!;
      await remove();
      try {
        expect(await jobs.due()).toBeNull();
        expect(await jobs.work()).toBeNull();
        expect(await jobs.isWorkCurrent(forward)).toBe(false);
        expect((await jobs.get(id)).items[0].state).toBe('queued');
        await jobs.restore(id);
        expect(await jobs.due()).toBe(0);
        const recovery = (await jobs.work())!;
        expect(recovery.state).toBe('restore');
        expect(await jobs.isWorkCurrent(recovery)).toBe(true);
      } finally {
        await restore();
      }
    },
  );

  it('requires the exact combined digest, keeps neutral publication private before approval and survives controller recreation', async () => {
    const { id, work, review } = await prepared();
    expect((await store.get(work.listing)).published).toBeNull();
    expect(review.items[0].publication?.publicPrice).toBeNull();
    expect(writes).toBe(0);
    await expect(jobs.approve(id, '0'.repeat(64))).rejects.toThrow(/manifest/);
    await jobs.approve(id, review.digest!);
    jobs = new LanderJobs(store, observation, fetcher);
    await tick();
    expect((await store.get(work.listing)).published?.revision).toBe(
      review.items[0].publication?.revision,
    );
    expect(writes).toBe(1);
    for (let n = 0; n < 5; n++) await tick('live');
    expect((await jobs.get(id)).counts).toEqual([{ state: 'live', count: 1 }]);
    expect(records.find((r) => r.id === 'd'.repeat(32))).toMatchObject({
      type: 'CNAME',
      comment: 'keep',
      tags: ['owner:test'],
      ttl: 3600,
    });
    expect(records.filter((r) => r.type === 'CNAME')).toHaveLength(2);
  });
  it.each(['before dispatch', 'after receipt'] as const)(
    'preserves the correct DNS recovery intent when credentials change %s',
    async (stage) => {
      const { id, review } = await prepared();
      await jobs.approve(id, review.digest!);
      const rotate = () =>
        getStore().put('registrar-credentials', 'cloudflare', {
          apiToken: 'fixture-replacement',
          accountId: account,
        });
      if (stage === 'before dispatch') {
        const write = LanderCloudflare.prototype.write;
        vi.spyOn(LanderCloudflare.prototype, 'write').mockImplementationOnce(
          async function (this: LanderCloudflare, snapshot, change) {
            await rotate();
            return write.call(this, snapshot, change);
          },
        );
      } else {
        jobs = new LanderJobs(store, observation, async (input, init) => {
          const response = await fetcher(input, init);
          if (init?.method !== undefined && init.method !== 'GET')
            await rotate();
          return response;
        });
      }
      await tick();
      const { items } = await jobs.get(id);
      if (stage === 'before dispatch') {
        expect(writes).toBe(0);
        expect(items[0]).toMatchObject({
          state: 'held',
          dnsProgress: { verified: 0, tracked: 0 },
        });
      } else {
        expect(writes).toBe(1);
        expect(items[0]).toMatchObject({
          state: 'reconciling',
          dnsProgress: { verified: 0, tracked: 1 },
        });
        await hydrateStores();
        await tick();
        expect(writes).toBe(1);
        expect((await jobs.get(id)).items[0]).toMatchObject({
          state: 'dns',
          dnsProgress: { verified: 1, tracked: 1 },
        });
      }
    },
    12000,
  );
  it.each([
    'release the lease',
    'request restore',
    'edit the draft',
    'replace the publication',
    'pause the page',
    'refresh control',
  ] as const)(
    'qualifies a real Lander write if another request can %s during connection admission',
    async (action) => {
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      let armed = false;
      let waiting = false;
      const connectionDb = new Proxy(db, {
        get(target, property) {
          if (property === 'prepare')
            return (sql: string) => {
              const statement = target.prepare(sql);
              if (!sql.startsWith('SELECT value FROM docs WHERE ns'))
                return statement;
              return new Proxy(statement, {
                get(query, method) {
                  if (method === 'bind')
                    return (...values: unknown[]) => {
                      const bound = query.bind(...values);
                      if (
                        armed === false ||
                        waiting ||
                        values[0] !== 'registrars' ||
                        values[1] !== 'disabled'
                      )
                        return bound;
                      return new Proxy(bound, {
                        get(prepared, method) {
                          if (method === 'first')
                            return async () => {
                              const captured = await prepared.first();
                              waiting = true;
                              entered.resolve();
                              await release.promise;
                              return captured;
                            };
                          const value = Reflect.get(prepared, method, prepared);
                          return typeof value === 'function'
                            ? value.bind(prepared)
                            : value;
                        },
                      });
                    };
                  const value = Reflect.get(query, method, query);
                  return typeof value === 'function'
                    ? value.bind(query)
                    : value;
                },
              });
            };
          const value = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });

      const { store: documents } = await openTenantDocuments(
        connectionDb,
        store.root,
      );
      await documents.put('registrar-credentials', 'cloudflare', {
        apiToken: 'fixture-secret',
        accountId: account,
      });
      configureStore(documents);
      await hydrateStores();
      jobs = new LanderJobs(
        new SalesStore(connectionDb, store.cipher, store.root),
        observation,
        fetcher,
      );
      const { id, review } = await prepared();
      await jobs.approve(id, review.digest!);
      const write = LanderCloudflare.prototype.write;
      vi.spyOn(LanderCloudflare.prototype, 'write').mockImplementationOnce(
        function (this: LanderCloudflare, snapshot, change) {
          armed = true;
          return write.call(this, snapshot, change);
        },
      );
      const work = tick();
      try {
        await Promise.race([
          entered.promise,
          work.then(() => {
            throw new Error('Expected the DNS authority read to pause.');
          }),
        ]);
        expect(writes).toBe(0);
        if (action === 'release the lease') {
          await db
            .prepare(
              'UPDATE lander_items SET lease=NULL,lease_until=0 WHERE job_id=?',
            )
            .bind(id)
            .run();
        } else if (action === 'request restore') {
          const recovery = new LanderJobs(store, observation, fetcher);
          await recovery.restore(id);
        } else {
          const listing = review.items[0].publication!.id;
          const saved = await store.get(listing);
          if (action === 'edit the draft')
            await store.save(
              { ...saved.draft, description: 'new private terms' },
              saved.revision,
            );
          else if (action === 'replace the publication') {
            const next = await store.prepare(
              [{ id: listing, revision: saved.revision }],
              observation,
            );
            await store.publish(next.id, observation);
            const changed = await store.get(listing);
            expect(changed.revision).toBe(saved.revision);
            expect(changed.published?.revision).not.toBe(
              saved.published?.revision,
            );
          } else if (action === 'pause the page')
            await store.availability(
              listing,
              saved.operationalRevision,
              'paused',
            );
          else
            await db
              .prepare('UPDATE sale_drafts SET control_expires_at=? WHERE id=?')
              .bind(Date.now() + 90_000, listing)
              .run();
        }
        release.resolve();
        await work;
        expect(writes).toBe(action === 'refresh control' ? 1 : 0);
        if (
          [
            'edit the draft',
            'replace the publication',
            'pause the page',
          ].includes(action)
        ) {
          expect((await jobs.get(id)).items[0]).toMatchObject({
            state: 'held',
            reason: expect.stringContaining('listing or public terms changed'),
            dnsProgress: { tracked: 0, verified: 0 },
          });
        }
        if (action === 'request restore') {
          const checkpoint = await db
            .prepare('SELECT state,sealed FROM lander_items WHERE job_id=?')
            .bind(id)
            .first<{ state: string; sealed: string }>();
          expect(checkpoint?.state).toBe('restore');
          expect(
            JSON.parse(await store.cipher.open(checkpoint!.sealed)),
          ).not.toHaveProperty('write');
        }
      } finally {
        release.resolve();
        await Promise.allSettled([work]);
      }
    },
    12000,
  );
  it.each([
    'restore during observation',
    'cancel before commit',
    'expire the lease before commit',
  ] as const)(
    'keeps an automatic publication uncommitted if another request can %s',
    async (action) => {
      const { id, work, review } = await prepared();
      await jobs.approve(id, review.digest!);
      const reviewRow = () =>
        db
          .prepare(
            'SELECT r.id,r.consumed_at,r.receipt,r.expires_at FROM sales_reviews r JOIN sales_review_items i ON i.review_id=r.id WHERE i.listing_id=?',
          )
          .bind(work.listing)
          .first();
      const original = await reviewRow();
      const originalListing = await store.get(work.listing);
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const stop = async () => {
        entered.resolve();
        await release.promise;
      };
      let observations = 0;
      let batches = 0;
      const publicationDb = new Proxy(db, {
        get(target, property) {
          if (property === 'batch')
            return async (statements: D1PreparedStatement[]) => {
              if (
                action !== 'restore during observation' &&
                statements.length > 2 &&
                ++batches === 1
              )
                await stop();
              return target.batch(statements);
            };
          const value = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      const reserve = vi.fn(async () => {});
      const publicationStore = new SalesStore(
        publicationDb,
        store.cipher,
        store.root,
        reserve,
      );
      jobs = new LanderJobs(
        publicationStore,
        async () => {
          if (action === 'restore during observation' && ++observations === 2)
            await stop();
          return observation();
        },
        fetcher,
      );
      const execution = tick();
      try {
        await Promise.race([
          entered.promise,
          execution.then(() => {
            throw new Error(
              'Expected publication preparation or commit to pause.',
            );
          }),
        ]);
        expect((await store.get(work.listing)).published).toBeNull();
        const competitor = new LanderJobs(store, observation, fetcher);
        if (action === 'restore during observation')
          await competitor.restore(id);
        else if (action === 'cancel before commit') await competitor.cancel(id);
        else
          await db
            .prepare('UPDATE lander_items SET lease_until=1 WHERE job_id=?')
            .bind(id)
            .run();
        release.resolve();
        await execution;
        expect(writes).toBe(0);
        expect(await reviewRow()).toEqual(original);
        expect(await store.get(work.listing)).toMatchObject({
          published: null,
          availability: originalListing.availability,
          operationalRevision: originalListing.operationalRevision,
        });
        expect(
          await db
            .prepare(
              "SELECT count(*) AS n FROM sales_events WHERE listing_id=? AND kind='publication'",
            )
            .bind(work.listing)
            .first(),
        ).toEqual({ n: 0 });
        expect(reserve).toHaveBeenCalledTimes(
          action === 'restore during observation' ? 0 : 1,
        );
        if (action === 'restore during observation')
          expect((await competitor.get(id)).state).toBe('restoring');
        if (action === 'cancel before commit')
          expect((await competitor.get(id)).state).toBe('cancelled');
      } finally {
        release.resolve();
        await Promise.allSettled([execution]);
      }
    },
    12000,
  );

  it('uses the exact expired review for an active Lander approval without renewing its manual expiry', async () => {
    const { id, work, review } = await prepared();
    await jobs.approve(id, review.digest!);
    const row = await db
      .prepare('SELECT review_id FROM sales_review_items WHERE listing_id=?')
      .bind(work.listing)
      .first<{ review_id: string }>();
    await db
      .prepare('UPDATE sales_reviews SET expires_at=1 WHERE id=?')
      .bind(row!.review_id)
      .run();
    await expect(store.publish(row!.review_id, observation)).rejects.toThrow(
      /review expired/i,
    );
    await tick();
    expect(writes).toBe(1);
    expect((await store.get(work.listing)).published?.revision).toBe(
      review.items[0].publication?.revision,
    );
    expect(
      await db
        .prepare('SELECT expires_at,consumed_at FROM sales_reviews WHERE id=?')
        .bind(row!.review_id)
        .first(),
    ).toMatchObject({ expires_at: 1, consumed_at: expect.any(Number) });
  });

  it('rejects a Sales review for a different approved publication', async () => {
    const { work } = await prepared();
    const listing = await store.get(work.listing);
    const row = await db
      .prepare('SELECT review_id FROM sales_review_items WHERE listing_id=?')
      .bind(work.listing)
      .first<{ review_id: string }>();
    const guard = vi.fn(() => []);
    await expect(
      store.publish(row!.review_id, observation, {
        kind: 'lander',
        approval: {
          listingId: work.listing,
          draftRevision: listing.revision,
          publicationRevision: crypto.randomUUID(),
          read: new D1ReadGuard(db, () => db.prepare('SELECT 1')),
          guard,
        },
      }),
    ).rejects.toThrow(/review does not match Lander approval/i);
    expect(guard).not.toHaveBeenCalled();
    expect((await store.get(work.listing)).published).toBeNull();
  });

  it('does not persist a DNS intent when the lease expires before its checkpoint', async () => {
    const { id, review } = await prepared();
    await jobs.approve(id, review.digest!);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let held = false;
    const delayedDb = new Proxy(db, {
      get(target, property) {
        if (property === 'prepare')
          return (sql: string) => {
            const statement = target.prepare(sql);
            if (
              !sql.startsWith('UPDATE lander_items SET lease=?,lease_until=') &&
              !sql.startsWith('UPDATE lander_items SET sealed=? WHERE job_id=?')
            )
              return statement;
            return new Proxy(statement, {
              get(wrapper, method) {
                if (method === 'bind')
                  return (...values: unknown[]) => {
                    if (
                      sql.startsWith(
                        'UPDATE lander_items SET lease=?,lease_until=',
                      )
                    ) {
                      values[1] = 2500;
                    }
                    const bound = wrapper.bind(...values);
                    return new Proxy(bound, {
                      get(prepared, method) {
                        if (
                          method === 'run' &&
                          sql.startsWith(
                            'UPDATE lander_items SET sealed=? WHERE job_id=?',
                          ) &&
                          held === false
                        )
                          return async () => {
                            held = true;
                            entered.resolve();
                            await release.promise;
                            return prepared.run();
                          };
                        const value = Reflect.get(prepared, method, prepared);
                        return typeof value === 'function'
                          ? value.bind(prepared)
                          : value;
                      },
                    });
                  };
                const value = Reflect.get(wrapper, method, wrapper);
                return typeof value === 'function'
                  ? value.bind(wrapper)
                  : value;
              },
            });
          };
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    jobs = new LanderJobs(
      new SalesStore(delayedDb, store.cipher, store.root),
      observation,
      fetcher,
    );
    const ticking = tick();
    try {
      await Promise.race([
        entered.promise,
        ticking.then(() => {
          throw Error('Expected the intent checkpoint to pause.');
        }),
      ]);
      const { lease_until: deadline } = (await db
        .prepare('SELECT lease_until FROM lander_items WHERE job_id=?')
        .bind(id)
        .first<{ lease_until: number }>())!;
      await new Promise<void>((resolve) =>
        setTimeout(resolve, Math.max(25, deadline - Date.now() + 25)),
      );
      expect(
        (await db
          .prepare(`SELECT ${SQLITE_NOW_MS} AS now`)
          .first<{ now: number }>())!.now,
      ).toBeGreaterThanOrEqual(deadline);
      release.resolve();
      await ticking;
      expect(writes).toBe(0);
      const persisted = await db
        .prepare('SELECT sealed FROM lander_items WHERE job_id=?')
        .bind(id)
        .first<{ sealed: string }>();
      expect(
        JSON.parse(await store.cipher.open(persisted!.sealed)),
      ).not.toHaveProperty('write');
    } finally {
      release.resolve();
      await Promise.allSettled([ticking]);
    }
  }, 12000);
  it('reconciles a timeout after submission without duplicate writes', async () => {
    const { id, review } = await prepared();
    await jobs.approve(id, review.digest!);
    fail = 'after';
    await tick();
    expect(writes).toBe(1);
    expect((await jobs.get(id)).items[0].dnsProgress).toMatchObject({
      verified: 0,
      tracked: 1,
    });
    await tick();
    expect(writes).toBe(1);
    expect((await jobs.get(id)).items[0]).toMatchObject({
      state: 'dns',
      dnsProgress: { verified: 1, tracked: 1 },
    });
  });
  it('never blindly retries an unknown write that is not yet observable', async () => {
    const { id, review } = await prepared();
    await jobs.approve(id, review.digest!);
    fail = 'before';
    await tick();
    await tick();
    expect(writes).toBe(1);
    expect((await jobs.get(id)).items[0]).toMatchObject({ state: 'held' });
  });
  it('holds restore for an unobserved submission and reconciles a late write before cutback', async () => {
    const { id, review } = await prepared();
    await jobs.approve(id, review.digest!);
    fail = 'before';
    await tick();
    await tick();
    const row = await db
      .prepare('SELECT sealed FROM lander_items WHERE job_id=?')
      .bind(id)
      .first<{ sealed: string }>();
    const payload = JSON.parse(await store.cipher.open(row!.sealed));
    await jobs.restore(id);
    await tick('detached');
    expect((await jobs.get(id)).items[0]).toMatchObject({ state: 'held' });
    expect((await jobs.get(id)).items[0].reason).toContain('may arrive later');
    expect(writes).toBe(1);
    records.push({
      ...payload.plan.changes[payload.write.index].after,
      id: 'f'.repeat(32),
    });
    await jobs.restore(id);
    for (let i = 0; i < 6; i++) await tick('detached');
    expect((await jobs.get(id)).items[0].state).toBe('restored');
    expect(records.some((r) => r.id === 'f'.repeat(32))).toBe(false);
    expect(writes).toBe(2);
  });
  it('prepares HTTPS before changing root/www routing', async () => {
    const { id, review } = await prepared();
    await jobs.approve(id, review.digest!);
    await tick('waiting');
    await tick('waiting');
    await tick('waiting');
    expect(writes).toBe(2);
    expect(records.some((r) => r.type === 'CNAME')).toBe(false);
    expect((await jobs.get(id)).items[0].state).toBe('pending-tls');
  });
  it('rechecks newly introduced mail dependencies before the routing write', async () => {
    const { id, review } = await prepared();
    await jobs.approve(id, review.digest!);
    await tick();
    await tick();
    records.push({
      id: 'e'.repeat(32),
      name: domain,
      type: 'MX',
      content: domain,
      ttl: 300,
    });
    await tick();
    expect(writes).toBe(2);
    expect(records.find((r) => r.id === 'd'.repeat(32))?.type).toBe('A');
    expect((await jobs.get(id)).items[0].reason).toContain('Mail delivery');
  });
  it('cleans a failed preparation and releases its lock before a fresh connection', async () => {
    const id = crypto.randomUUID();
    await jobs.create({ kind: 'domains', domains: [domain] }, id, async () => [
      domain,
    ]);
    const work = (await jobs.work())!;
    records.push({
      id: 'e'.repeat(32),
      name: domain,
      type: 'MX',
      content: domain,
      ttl: 300,
    });
    await jobs.step(work, hosts());
    expect((await jobs.get(id)).items[0].state).toBe('held');
    expect(writes).toBe(0);
    await jobs.cancel(id);
    await jobs.restore(id);
    await tick('detached');
    expect((await jobs.get(id)).items[0].state).toBe('restored');
    expect(
      await db.prepare('SELECT count(*) AS n FROM lander_domain_locks').first(),
    ).toEqual({ n: 0 });
    records = records.filter((r) => r.type !== 'MX');
    const fresh = await prepared();
    expect(fresh.review.counts).toEqual([{ state: 'ready', count: 1 }]);
  });
  it('holds a publication race without DNS writes', async () => {
    const { id, review, work } = await prepared();
    await jobs.approve(id, review.digest!);
    const saved = await store.get(work.listing);
    await store.save(
      { ...saved.draft, description: 'new private terms' },
      saved.revision,
    );
    await tick();
    expect(writes).toBe(0);
    expect((await jobs.get(id)).items[0].state).toBe('held');
  });
  it('rejects a stale generation and an active second worker lease', async () => {
    const { id, review, work } = await prepared();
    await jobs.approve(id, review.digest!);
    await jobs.step(
      { ...work, generation: crypto.randomUUID() },
      undefined,
      'live',
    );
    expect(writes).toBe(0);
    await db
      .prepare('UPDATE lander_items SET lease=?,lease_until=? WHERE job_id=?')
      .bind(crypto.randomUUID(), Date.now() + 60000, id)
      .run();
    await jobs.step(work, undefined, 'live');
    expect(writes).toBe(0);
  });
  it('guards complete parent digest and duplicate request payloads', async () => {
    const { id, review } = await prepared();
    await expect(
      jobs.create(
        { kind: 'domains', domains: ['other.example'] },
        id,
        async () => ['other.example'],
      ),
    ).rejects.toThrow(/another selection/);
    await db
      .prepare('UPDATE lander_items SET digest=? WHERE job_id=?')
      .bind('0'.repeat(64), id)
      .run();
    await expect(jobs.approve(id, review.digest!)).rejects.toThrow(/manifest/);
    expect(writes).toBe(0);
  });
  it('can connect the already published revision while the approved draft has unpublished edits', async () => {
    const draft = emptySale(domain, 'none');
    draft.priceSource = null;
    const originalRevision = await store.save(draft, null);
    const publishing = await store.prepare(
      [{ id: draft.id, revision: originalRevision }],
      observation,
    );
    const [receipt] = await store.publish(publishing.id, observation);
    await store.save(
      { ...draft, description: 'private change before review' },
      originalRevision,
    );
    const { id, review } = await prepared();
    expect(review.items[0].publication?.revision).toBe(receipt.revision);
    await jobs.approve(id, review.digest!);
    await tick();
    expect(writes).toBe(1);
    expect((await store.get(draft.id)).published?.revision).toBe(
      receipt.revision,
    );
  });

  it('restores exact changed web routing while preserving unrelated later edits', async () => {
    const { id, review } = await prepared(),
      original = structuredClone(records);
    await jobs.approve(id, review.digest!);
    for (let n = 0; n < 6; n++) await tick('live');
    records.push({
      id: 'e'.repeat(32),
      type: 'TXT',
      name: 'later.fixture.example',
      content: 'later-owner-edit',
      ttl: 1800,
    });
    const latest = await store.get(review.items[0].publication!.id);
    await store.save(
      { ...latest.draft, description: 'draft edited after connection' },
      latest.revision,
    );
    await jobs.restore(id);
    for (let n = 0; n < 6; n++) await tick('detached');
    expect(records).toEqual([
      ...original,
      {
        id: 'e'.repeat(32),
        type: 'TXT',
        name: 'later.fixture.example',
        content: 'later-owner-edit',
        ttl: 1800,
      },
    ]);
    expect((await jobs.get(id)).items[0].state).toBe('restored');
  });
  it('preserves conflicting newer web records during restore', async () => {
    const { id, review } = await prepared();
    await jobs.approve(id, review.digest!);
    for (let n = 0; n < 6; n++) await tick('live');
    records.find((r) => r.name === domain)!.content = 'later.example';
    const before = writes;
    await jobs.restore(id);
    for (let n = 0; n < 6; n++) await tick();
    expect(records.find((r) => r.name === domain)?.content).toBe(
      'later.example',
    );
    expect((await jobs.get(id)).items[0].state).toBe('conflict');
    expect(writes).toBeLessThanOrEqual(before + 1);
  });
  it('cancels future work and imports DNS snapshots only as private recovery data', async () => {
    const { id, review } = await prepared();
    await jobs.approve(id, review.digest!);
    await tick();
    await jobs.cancel(id);
    await tick();
    expect(writes).toBe(1);
    const backup = await exportSales(store);
    expect(backup.version).toBe(7);
    expect(backup.dnsRecovery).toHaveLength(1);
    expect(JSON.stringify(backup)).not.toContain('fixture-secret');
    await restoreSales(store, { ...backup, version: 4, dnsRecovery: [] });
    expect(await jobs.work()).toBeNull();
    expect(
      await db
        .prepare('SELECT count(*) AS n FROM lander_recovery_archive')
        .first(),
    ).toEqual({ n: 1 });
    expect(
      (await store.get(review.items[0].publication!.id)).published,
    ).toBeNull();
    expect(writes).toBe(1);
  });
  it('round-trips Dynadot recovery without importing executable authority', async () => {
    await prepared();
    const backup = await exportSales(store);
    expect(backup.version).toBe(7);
    const snapshot = backup.dnsRecovery[0].payload.plan!.snapshot;
    snapshot.provider = 'dynadot';
    snapshot.nameservers = ['ns1.dynadot.com', 'ns2.dynadot.com'];
    snapshot.settings = {
      glue_type: 'DNS',
      ttl: 3600,
      dns_main_list: [{ record_type: 'a', record_value1: '192.0.2.1' }],
      dns_sub_list: [],
    };
    // Model a destination with no current recovery custody. When importing
    // onto the source, its existing snapshot deliberately wins ID conflicts.
    await db.batch([
      db.prepare('DELETE FROM lander_domain_locks'),
      db.prepare('DELETE FROM lander_jobs'),
    ]);
    await restoreSales(store, backup);
    const exported = await exportSales(store);
    expect(exported.dnsRecovery[0].payload.plan!.snapshot).toEqual(snapshot);
    expect(await jobs.work()).toBeNull();
    expect(writes).toBe(0);
  });
  it('stops unqualified provider work before hosting preparation while retaining recovery', async () => {
    const { id, review } = await prepared();
    await jobs.approve(id, review.digest!);
    const revoked = new LanderJobs(store, observation, fetcher, []);
    expect(await revoked.work()).toBeNull();
    expect((await revoked.get(id)).items[0].state).toBe('held');
    expect(writes).toBe(0);
    await revoked.restore(id);
    expect(await revoked.work()).not.toBeNull();
    expect(writes).toBe(0);
  });
  it('rechecks provider qualification when it changes between scheduling and execution', async () => {
    const { id, review } = await prepared();
    await jobs.approve(id, review.digest!);
    const work = (await jobs.work())!;
    await new LanderJobs(store, observation, fetcher, []).step(
      work,
      undefined,
      'tls-ready',
    );
    expect((await jobs.get(id)).items[0].state).toBe('held');
    expect(writes).toBe(0);
  });
  it.each([false, true])(
    'does not reverse unsubmitted native replacement steps (one proof submitted: %s)',
    async (partial) => {
      await createAccount(
        'dynadot',
        'Fixture DNS',
        { apiKey: 'fixture-key', apiSecret: 'fixture-secret' },
        undefined,
        'dynadot',
      );
      const nativeRecords: NativeDnsRecord[] = [
        {
          id: 'old-root',
          type: 'ANAME',
          name: domain,
          content: 'park.io',
          ttl: 300,
        },
        {
          id: 'old-www',
          type: 'CNAME',
          name: 'www.' + domain,
          content: 'park.io',
          ttl: 300,
        },
      ];
      vi.spyOn(LanderDynadot.prototype, 'snapshot').mockResolvedValue({
        provider: 'dynadot',
        accountId: 'dynadot',
        providerAccountId: 'd'.repeat(64),
        zoneId: 'b'.repeat(32),
        domain,
        observedAt: Date.now(),
        nameservers: ['ns1.dyna-ns.net', 'ns2.dyna-ns.net'],
        records: nativeRecords,
        dnssec: {},
        settings: { ttl: 300 },
      });
      const write = vi
        .spyOn(LanderDynadot.prototype, 'write')
        .mockImplementation(async (_snapshot, change) => {
          if (!partial) throw Error('Unexpected DNS write');
          if (change.before) {
            const index = nativeRecords.findIndex(
              (r) => r.id === change.before!.id,
            );
            if (index >= 0) nativeRecords.splice(index, 1);
          }
          if (change.after) {
            const record = {
              ...change.after,
              id: 'owned-proof',
            } as NativeDnsRecord;
            nativeRecords.push(record);
            return record;
          }
          return null;
        });
      const qualified = new LanderJobs(store, observation, fetcher, [
          'dynadot',
        ]),
        id = crypto.randomUUID();
      await qualified.create(
        { kind: 'domains', domains: [domain] },
        id,
        async () => [domain],
      );
      await qualified.step((await qualified.work())!, hosts());
      expect((await qualified.get(id)).items[0].state).toBe('ready');
      if (partial) {
        await qualified.approve(id, (await qualified.get(id)).digest!);
        await qualified.step((await qualified.work())!, undefined, 'tls-ready');
        expect(write).toHaveBeenCalledTimes(1);
        nativeRecords.find((r) => r.id === 'old-www')!.content =
          'newer.owner.example';
      }
      await qualified.cancel(id);
      await qualified.restore(id);
      await qualified.step((await qualified.work())!);
      expect((await qualified.get(id)).items[0].state).toBe('restored-dns');
      if (partial) {
        expect(write).toHaveBeenCalledTimes(2);
        expect(nativeRecords.find((r) => r.id === 'old-www')!.content).toBe(
          'newer.owner.example',
        );
        expect(nativeRecords.some((r) => r.type === 'TXT')).toBe(false);
      } else expect(write).not.toHaveBeenCalled();
      await db.prepare('UPDATE lander_items SET due_at=0').run();
      await qualified.step((await qualified.work())!, undefined, 'detached');
      expect((await qualified.get(id)).items[0].state).toBe('restored');
    },
  );
  it('admits only the selected native qualification fixture before provider-wide activation', async () => {
    await createAccount(
      'dynadot',
      'Fixture DNS',
      { apiKey: 'fixture-key', apiSecret: 'fixture-secret' },
      undefined,
      'dynadot',
    );
    vi.spyOn(LanderDynadot.prototype, 'snapshot').mockResolvedValue({
      provider: 'dynadot',
      accountId: 'dynadot',
      providerAccountId: 'd'.repeat(64),
      zoneId: 'b'.repeat(32),
      domain,
      observedAt: Date.now(),
      nameservers: ['ns1.dyna-ns.net', 'ns2.dyna-ns.net'],
      records: [],
      dnssec: {},
      settings: { ttl: 300 },
    });
    const qualified = new LanderJobs(store, observation, fetcher, [], {
        domain,
        accountId: 'dynadot',
      }),
      id = crypto.randomUUID();
    await qualified.create(
      { kind: 'domains', domains: [domain] },
      id,
      async () => [domain],
    );
    const work = (await qualified.work())!;
    expect(work).not.toBeNull();
    await qualified.step(work, hosts());
    const review = await qualified.get(id);
    expect(review.counts).toEqual([{ state: 'ready', count: 1 }]);
    expect(
      review.items[0].changes?.some((c) => c.after?.type === 'ANAME'),
    ).toBe(true);
    expect(writes).toBe(0);
    await qualified.approve(id, review.digest!);
    const scheduled = (await qualified.work())!;
    await new LanderJobs(store, observation, fetcher, []).step(
      scheduled,
      undefined,
      'tls-ready',
    );
    expect((await qualified.get(id)).items[0].state).toBe('held');
    expect(writes).toBe(0);
    await qualified.restore(id);
    expect(
      await new LanderJobs(store, observation, fetcher, []).work(),
    ).not.toBeNull();
  });
  it.each(['other-domain', 'other-account'] as const)(
    'does not broaden qualification to %s',
    async (mode) => {
      await createAccount(
        'dynadot',
        'Fixture DNS',
        { apiKey: 'fixture-key', apiSecret: 'fixture-secret' },
        undefined,
        'dynadot',
      );
      vi.spyOn(LanderDynadot.prototype, 'snapshot').mockResolvedValue({
        provider: 'dynadot',
        accountId: 'dynadot',
        providerAccountId: 'd'.repeat(64),
        zoneId: 'b'.repeat(32),
        domain,
        observedAt: Date.now(),
        nameservers: ['ns1.dyna-ns.net', 'ns2.dyna-ns.net'],
        records: [],
        dnssec: {},
        settings: { ttl: 300 },
      });
      const qualified = new LanderJobs(store, observation, fetcher, [], {
          domain: mode === 'other-domain' ? 'other.example' : domain,
          accountId: mode === 'other-account' ? 'other' : 'dynadot',
        }),
        id = crypto.randomUUID();
      await qualified.create(
        { kind: 'domains', domains: [domain] },
        id,
        async () => [domain],
      );
      expect(await qualified.work()).toBeNull();
      expect((await qualified.get(id)).items[0].state).toBe('held');
      expect(writes).toBe(0);
    },
  );
  it('approves a real stored manifest through both gateway and tenant HTTP validators', async () => {
    const { id, review } = await prepared();
    expect(review.digest).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const workspace = '11111111-1111-4111-8111-111111111111',
      secret = 'fixture-gateway-secret'.repeat(3);
    const app = new Hono<{ Bindings: Env }>();
    app.route(
      '/sales-internal/lander',
      createLanderRoutes(async (_c, next) => {
        await next();
      }),
    );
    const workerEnv = {
      DB: db,
      DOMBOT_SECRET: btoa(String.fromCharCode(...new Uint8Array(32).fill(8))),
      DOMBOT_WORKSPACE_ID: workspace,
      DOMBOT_GATEWAY_SECRET: secret,
      DOMBOT_SALES_V1: 'true',
    } as Env;
    const env = {
      CANONICAL_ORIGIN: 'https://accounts.example',
      AUTH_PEPPER: 'fixture-recipient-pepper',
      WORKSPACES: JSON.stringify([
        { id: workspace, binding: 'WORKSPACE_0', label: 'Synthetic' },
      ]),
      GATEWAY_KEYS: JSON.stringify({ [workspace]: secret }),
      CONTROL_DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => ({ email_verified_at: Date.now() }),
            run: async () => ({ success: true }),
          }),
        }),
      },
      WORKSPACE_0: {
        fetch: (request: Request) => app.fetch(request, workerEnv),
      },
    } as unknown as HostedEnv;
    const response = await landerRequest(
      env,
      workspace,
      'owner@example.test',
      '/sales/lander/jobs/' + id + '/approve',
      new Request(
        'https://accounts.example/w/' +
          workspace +
          '/sales/lander/jobs/' +
          id +
          '/approve',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ digest: review.digest }),
        },
      ),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id, state: 'running' });
    expect(writes).toBe(0);
  });
  it('authorizes only the exact current tenant work and discards a stale hosted result', async () => {
    const id = crypto.randomUUID();
    await jobs.create({ kind: 'domains', domains: [domain] }, id, async () => [
      domain,
    ]);
    await jobs.work();
    const secret = 'fixture-gateway-secret'.repeat(3),
      workspace = '11111111-1111-4111-8111-111111111111';
    const app = new Hono<{ Bindings: Env }>();
    const hydratePortfolio = vi.fn<Parameters<typeof createLanderRoutes>[0]>(
      async (_c, next) => {
        await next();
      },
    );
    app.route('/sales-internal/lander', createLanderRoutes(hydratePortfolio));
    const workerEnv = {
      DB: db,
      DOMBOT_SECRET: btoa(String.fromCharCode(...new Uint8Array(32).fill(8))),
      DOMBOT_WORKSPACE_ID: workspace,
      DOMBOT_GATEWAY_SECRET: secret,
      DOMBOT_SALES_V1: 'true',
    } as Env;
    const request = async (path: string, body?: unknown) => {
      const req = new Request(
        'https://fixture.example/sales-internal/lander/' + path,
        body === undefined
          ? undefined
          : {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            },
      );
      req.headers.set(
        'X-DomBot-Gateway-Proof',
        await signGatewayRequest(secret, workspace, null, req, {
          purpose: 'sales-connections',
          recipientVerified: false,
        }),
      );
      const response = await app.fetch(req, workerEnv);
      expect(response.status).toBe(200);
      return response.json();
    };
    const {
      work: { job, ordinal, generation, authority },
    } = await request('work');
    const ref = { job, ordinal, generation, authority };
    expect(job).toBe(id);
    hydratePortfolio.mockClear();
    expect(await request('work-authority', ref)).toEqual({ current: true });
    expect(
      await request('work-authority', { ...ref, authority: 'b'.repeat(43) }),
    ).toEqual({ current: false });
    expect(hydratePortfolio).not.toHaveBeenCalled();
    await db
      .prepare('UPDATE lander_items SET lease_until=? WHERE job_id=?')
      .bind(Date.now() + 120000, id)
      .run();
    expect(await request('work-authority', ref)).toEqual({ current: false });
    await db
      .prepare('UPDATE lander_items SET lease_until=0,due_at=1 WHERE job_id=?')
      .bind(id)
      .run();
    expect(await request('work-authority', ref)).toEqual({ current: false });
    expect(await request('step', { ...ref, hosts: hosts() })).toMatchObject({
      state: 'preparing',
    });
    const current = {
      ...ref,
      authority: (await request('work')).work.authority,
    };
    expect(current.authority).not.toBe(authority);
    expect(await request('work-authority', current)).toEqual({ current: true });
    await jobs.cancel(id);
    expect(await request('work-authority', current)).toEqual({
      current: false,
    });
    await jobs.restore(id);
    const { work: cleanup } = await request('work');
    expect(cleanup.state).toBe('cleanup');
    expect(
      await request('step', { ...current, hostingState: 'detached' }),
    ).toMatchObject({ state: 'cleanup' });
    expect(
      await request('step', {
        ...ref,
        authority: cleanup.authority,
        hostingState: 'detached',
      }),
    ).toMatchObject({ state: 'restored' });
    expect(writes).toBe(0);
  });

  it('never accepts owner/public or cross-tenant proof on internal DNS routes', async () => {
    const secret = 'fixture-gateway-secret'.repeat(3),
      workspace = '11111111-1111-4111-8111-111111111111';
    const app = new Hono<{ Bindings: Env }>();
    app.route(
      '/sales-internal/lander',
      createLanderRoutes(async (_c, next) => {
        await next();
      }),
    );
    for (const [purpose, target] of [
      ['sales-hostnames', workspace],
      ['sales-connections', '22222222-2222-4222-8222-222222222222'],
    ] as const) {
      const request = new Request(
        'https://fixture.example/sales-internal/lander/work-authority',
        { method: 'POST' },
      );
      request.headers.set(
        'X-DomBot-Gateway-Proof',
        await signGatewayRequest(
          secret,
          target,
          null,
          request,
          purpose === 'sales-connections'
            ? { purpose, recipientVerified: true }
            : { purpose },
        ),
      );
      const response = await app.fetch(request, {
        DB: db,
        DOMBOT_GATEWAY_SECRET: secret,
        DOMBOT_WORKSPACE_ID: workspace,
      } as Env);
      expect(response.status).toBe(403);
    }
  });
});

it('pauses rotated certificate values for a new exact approval while retaining verified progress and full rollback', async () => {
  const original = structuredClone(records);
  const { id, review } = await prepared();
  await jobs.approve(id, review.digest!);
  await tick();
  const before = await jobs.get(id),
    beforeWrites = writes;
  expect(before.items[0].dnsProgress?.verified).toBe(1);
  const updated = hosts();
  updated[0].records.push({
    type: 'TXT',
    name: `_acme-challenge.${domain}`,
    value: 'current-provider-token',
  });
  await db.prepare('UPDATE lander_items SET due_at=0').run();
  const work = (await jobs.work())!;
  await jobs.step(work, updated, 'certificate-review');
  const revised = await jobs.get(id);
  expect(revised.state).toBe('awaiting-review');
  expect(revised.digest).not.toBe(review.digest);
  expect(revised.items[0].dnsProgress?.verified).toBe(1);
  expect(revised.items[0].changes?.slice(0, 2)).toEqual(
    review.items[0].changes?.slice(0, 2),
  );
  expect(writes).toBe(beforeWrites);
  await expect(jobs.approve(id, review.digest!)).rejects.toThrow(/manifest/i);
  await jobs.approve(id, revised.digest!);
  for (let n = 0; n < 20 && (await jobs.get(id)).state !== 'finished'; n++)
    await tick('live');
  expect((await jobs.get(id)).items[0].state).toBe('live');
  expect(records.some((r) => r.content === 'current-provider-token')).toBe(
    true,
  );
  await jobs.restore(id);
  for (
    let n = 0;
    n < 20 && (await jobs.get(id)).items[0].state !== 'restored';
    n++
  )
    await tick('detached');
  expect((await jobs.get(id)).items[0].state).toBe('restored');
  expect(records).toEqual(original);
});

it('keeps the old recovery payload when a revised-review transaction loses its guard', async () => {
  const original = structuredClone(records);
  const { id } = await prepared();
  await jobs.approve(id, (await jobs.get(id)).digest!);
  await tick();
  const updated = hosts();
  updated[0].records.push({
    type: 'TXT',
    name: `_acme-challenge.${domain}`,
    value: 'later-token',
  });
  await db.prepare('UPDATE lander_items SET due_at=0').run();
  const work = (await jobs.work())!;
  const guard = vi
    .spyOn(store, 'atomic')
    .mockRejectedValueOnce(Error('guard lost'));
  try {
    await jobs.step(work, updated, 'certificate-review');
  } finally {
    guard.mockRestore();
  }
  expect((await jobs.get(id)).items[0].state).toBe('held');
  await jobs.restore(id);
  for (
    let n = 0;
    n < 15 && (await jobs.get(id)).items[0].state !== 'restored';
    n++
  )
    await tick('detached');
  expect((await jobs.get(id)).items[0].state).toBe('restored');
  expect(records).toEqual(original);
});

describe('private connection history summaries', () => {
  it('reads the first domain from encrypted job items without provider writes', async () => {
    const id = crypto.randomUUID();
    await jobs.create({ kind: 'domains', domains: [domain] }, id, async () => [
      domain,
    ]);
    expect(await jobs.summaryDomain(id)).toBe(domain);
    expect(writes).toBe(0);
    expect(await jobs.summaryDomain(crypto.randomUUID())).toBeNull();
  });
});
