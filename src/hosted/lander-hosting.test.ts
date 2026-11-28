import {
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  it,
  expect,
  vi,
} from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync, readdirSync } from 'node:fs';
import {
  LanderHosting,
  LanderPreparationPending,
  LanderCertificatePlanChanged,
} from './lander-hosting';
import { SalesHostnames, refreshSalesHostnames } from './sales-hostnames';
import { finishAcknowledgedSalesDetach } from './hostname-claims';
import { drainLanderConnections } from './lander-connections';
import { PROOF_HEADER, verifyGatewayRequest } from '../shared/gateway-proof';
let mf: Miniflare,
  db: D1Database,
  providers: Map<string, Record<string, unknown>>,
  routes: { id: string; pattern: string; script: string }[],
  creates: number,
  unknownCreate: boolean,
  ordinary: boolean;
const workspace = '11111111-1111-4111-8111-111111111111',
  listing = '22222222-2222-4222-8222-222222222222',
  generation = '33333333-3333-4333-8333-333333333333',
  authority = 'a'.repeat(43),
  secret = 'fixture-secret'.repeat(4),
  edgeSecret = 'fixture-edge-secret'.repeat(4),
  domain = 'fixture.example',
  zone = 'a'.repeat(32),
  revision = '44444444-4444-4444-8444-444444444444';
const environment = () =>
  ({
    CONTROL_DB: db,
    CANONICAL_ORIGIN: 'https://accounts.example',
    WORKSPACES: JSON.stringify([
      { id: workspace, binding: 'WORKSPACE_0', label: 'Synthetic fixture' },
    ]),
    GATEWAY_KEYS: JSON.stringify({ [workspace]: secret }),
    SALES_EDGE_KEYS: JSON.stringify({ [workspace]: edgeSecret }),
    SALES_CNAME_TARGET: 'fallback.example',
    SALES_CF_ZONE_ID: zone,
    SALES_CF_API_TOKEN: 'fixture-only',
    SALES_CUSTOM_HOSTS_ENABLED: 'true',
    SALES_HOST_ALLOWLIST: domain + ',www.' + domain,
    LANDER_CONNECTIONS_ENABLED: 'true',
    LANDER_CONNECTION_WORKSPACES: JSON.stringify([workspace]),
    LANDER_QUALIFIED_CNAME_TARGET: 'fallback.example',
    LANDER_APEX_FLATTENING_QUALIFIED: 'true',
    LANDER_QUALIFIED_HOST_CAP: '10',
    LANDER_CUSTOM_METADATA_QUALIFIED: 'true',
    WORKSPACE_0: { fetch: async () => Response.json({ ok: true }) },
  }) as HostedEnv;
const fetcher: typeof fetch = async (input, init) => {
  const request = input instanceof Request ? input : new Request(input, init),
    url = new URL(request.url),
    path = url.pathname;
  const result = (data: unknown, info?: unknown) =>
    Response.json({
      success: true,
      result: data,
      ...(info ? { result_info: info } : {}),
    });
  if (url.hostname === 'cloudflare-dns.com') {
    const type = url.searchParams.get('type'),
      host = url.searchParams.get('name')!;
    if (type === 'TXT' && host.startsWith('_domains-sales.')) {
      const row = await db
        .prepare('SELECT plan FROM sales_hostnames WHERE hostname=?')
        .bind(host.slice('_domains-sales.'.length))
        .first<{ plan: string }>();
      return Response.json({
        Status: 0,
        Answer: row
          ? [
              {
                name: host,
                type: 16,
                TTL: 300,
                data: JSON.parse(row.plan).proof.value,
              },
            ]
          : [],
      });
    }
    if (type === 'A')
      return Response.json({
        Status: 0,
        Answer: [{ name: host, type: 1, TTL: 300, data: '192.0.2.2' }],
      });
    if (type === 'CNAME' && host.startsWith('www.'))
      return Response.json({
        Status: 0,
        Answer: [{ name: host, type: 5, TTL: 300, data: 'fallback.example.' }],
      });
    return Response.json({ Status: 0, Answer: [] });
  }
  if (url.hostname !== 'api.cloudflare.com')
    return new Response('synthetic lander', {
      status: request.headers.has(PROOF_HEADER) || ordinary ? 200 : 503,
      headers: { 'X-Domains-Sales-Revision': revision },
    });
  expect(request.redirect).toBe('manual');
  if (path.endsWith('/custom_hostnames') && request.method === 'GET') {
    const hostname = url.searchParams.get('hostname');
    return result(
      [...providers.values()].filter(
        (p) => !hostname || p.hostname === hostname,
      ),
      { total_count: providers.size },
    );
  }
  if (path.endsWith('/custom_hostnames') && request.method === 'POST') {
    const body = (await request.json()) as Record<string, unknown>,
      id = crypto.randomUUID(),
      p = {
        ...body,
        id,
        status: 'active',
        ssl: {
          status: 'active',
          validation_records: [
            {
              txt_name: '_acme-challenge.' + body.hostname,
              txt_value: 'fixture-certificate',
            },
          ],
        },
        ownership_verification: {
          type: 'txt',
          name: '_cf-custom-hostname.' + body.hostname,
          value: 'fixture-owner',
        },
      };
    providers.set(id, p);
    creates++;
    if (unknownCreate) {
      unknownCreate = false;
      throw Error('ambiguous create');
    }
    return result(p);
  }
  if (path.includes('/custom_hostnames/')) {
    const id = path.split('/').at(-1)!;
    if (request.method === 'DELETE') {
      providers.delete(id);
      return Response.json({ id });
    }
    const p = providers.get(id);
    return p
      ? result(p)
      : Response.json(
          { success: false, errors: [{ code: 1436 }] },
          { status: 404 },
        );
  }
  if (path.endsWith('/workers/routes') && request.method === 'GET')
    return result(routes);
  if (path.endsWith('/workers/routes') && request.method === 'POST') {
    const route = {
      ...((await request.json()) as { pattern: string; script: string }),
      id: crypto.randomUUID().replaceAll('-', ''),
    };
    routes.push(route);
    return result(route);
  }
  if (path.includes('/workers/routes/') && request.method === 'DELETE') {
    const id = path.split('/').at(-1);
    routes = routes.filter((r) => r.id !== id);
    return result({ id });
  }
  throw Error('Unexpected fixture request');
};
beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'lander-hosting-test',
          modules: true,
          script: 'export default {fetch(){return new Response("ok")}}',
          compatibilityDate: '2026-10-08',
          d1Databases: ['DB'],
        },
      ],
    }),
  );
  db = await mf.getD1Database('DB');
  for (const file of readdirSync('hosted/migrations').sort())
    await db.exec(
      readFileSync('hosted/migrations/' + file, 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
}, 30000);
beforeEach(async () => {
  providers = new Map();
  routes = [];
  creates = 0;
  unknownCreate = false;
  ordinary = true;
  await db.batch(
    [
      'sales_hostnames',
      'public_hostname_claims',
      'lander_workspaces',
      'closure_requests',
      'workspaces',
    ].map((t) => db.prepare(`DELETE FROM ${t}`)),
  );
  await db
    .prepare('INSERT INTO workspaces(id,label,enabled) VALUES(?,?,1)')
    .bind(workspace, 'Synthetic fixture')
    .run();
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => mf?.dispose());
it('prepares root/www service, ownership and certificate proofs without DNS/publication writes', async () => {
  const port = new LanderHosting(environment(), fetcher),
    plans = await port.prepare(workspace, listing, domain, generation);
  expect(plans).toHaveLength(2);
  expect(plans.every((p) => p.records.length === 3)).toBe(true);
  expect(creates).toBe(2);
  expect(routes).toHaveLength(2);
  expect(
    (await port.prepare(workspace, listing, domain, generation)).map(
      (p) => p.epoch,
    ),
  ).toEqual([1, 1]);
  expect(creates).toBe(2);
});
it('reconciles its own uncertain provider creation by exact metadata instead of repeating it', async () => {
  const port = new LanderHosting(environment(), fetcher);
  unknownCreate = true;
  await expect(
    port.prepare(workspace, listing, domain, generation),
  ).rejects.toThrow();
  expect(creates).toBe(1);
  await port.prepare(workspace, listing, domain, generation);
  expect(creates).toBe(2);
});
it.each([
  { status: 403, code: 1405, retry: true },
  { status: 409, code: 1406, retry: false },
])(
  'handles a Lander create response $status/$code without replaying uncertainty',
  async ({ status, code, retry }) => {
    let attempts = 0;
    const port = new LanderHosting(environment(), async (input, init) => {
      const request =
        input instanceof Request ? input : new Request(input, init);
      if (
        new URL(request.url).pathname.endsWith('/custom_hostnames') &&
        request.method === 'POST' &&
        ++attempts === 1
      )
        return Response.json(
          { success: false, errors: [{ code }], result: null },
          { status },
        );
      return fetcher(request);
    });
    const prepare = () => port.prepare(workspace, listing, domain, generation);
    await expect(prepare()).rejects.toThrow();
    expect(
      await db
        .prepare(
          'SELECT connection_intent FROM sales_hostnames WHERE hostname=?',
        )
        .bind(domain)
        .first(),
    ).toEqual({ connection_intent: retry ? null : 'create-hostname' });
    if (retry) await expect(prepare()).resolves.toHaveLength(2);
    else await expect(prepare()).rejects.toThrow('unknown outcome');
    expect(attempts).toBe(retry ? 3 : 1);
    expect(creates).toBe(retry ? 2 : 0);
  },
);

it.each(['partial HTTP response', 'contradictory receipt'] as const)(
  'preserves the Lander route intent after a %s',
  async (reply) => {
    let submissions = 0;
    const port = new LanderHosting(environment(), async (input, init) => {
      const request =
        input instanceof Request ? input : new Request(input, init);
      const response = await fetcher(request);
      if (
        !new URL(request.url).pathname.endsWith('/workers/routes') ||
        request.method !== 'POST'
      )
        return response;
      submissions++;
      if (reply === 'partial HTTP response')
        return new Response(await response.text(), { status: 206 });
      return Response.json({
        ...(await response.json()),
        errors: [{ code: 1000 }],
      });
    });
    const prepare = () => port.prepare(workspace, listing, domain, generation);
    await expect(prepare()).rejects.toThrow();
    expect(
      await db
        .prepare(
          'SELECT connection_route_id,connection_intent FROM sales_hostnames WHERE hostname=?',
        )
        .bind(domain)
        .first(),
    ).toEqual({ connection_route_id: null, connection_intent: 'create-route' });
    await expect(prepare()).rejects.toThrow('ownership reconciliation');
    expect(submissions).toBe(1);
    expect(routes).toHaveLength(1);
  },
);

it('does not require unqualified premium metadata and holds uncorrelated unknown creates', async () => {
  const env = environment();
  env.LANDER_CUSTOM_METADATA_QUALIFIED = 'false';
  const port = new LanderHosting(env, fetcher);
  unknownCreate = true;
  await expect(
    port.prepare(workspace, listing, domain, generation),
  ).rejects.toThrow();
  expect([...providers.values()][0]).not.toHaveProperty('custom_metadata');
  await expect(
    port.prepare(workspace, listing, domain, generation),
  ).rejects.toThrow(/another setup/);
  expect(creates).toBe(1);
});
it('never adopts another connection provider resource', async () => {
  providers.set('unrelated', {
    id: crypto.randomUUID(),
    hostname: domain,
    status: 'active',
    ssl: { status: 'active' },
    custom_metadata: { domains_connection: 'other' },
  });
  await expect(
    new LanderHosting(environment(), fetcher).prepare(
      workspace,
      listing,
      domain,
      generation,
    ),
  ).rejects.toThrow(/another setup/);
  expect(creates).toBe(0);
});
it('requires controlled apex entitlement, edge admission and finite capacity', async () => {
  const env = environment();
  env.LANDER_APEX_FLATTENING_QUALIFIED = 'false';
  await expect(
    new LanderHosting(env, fetcher).prepare(
      workspace,
      listing,
      domain,
      generation,
    ),
  ).rejects.toThrow(/Root/);
  env.LANDER_APEX_FLATTENING_QUALIFIED = 'true';
  env.LANDER_QUALIFIED_HOST_CAP = '0';
  await expect(
    new LanderHosting(env, fetcher).prepare(
      workspace,
      listing,
      domain,
      generation,
    ),
  ).rejects.toThrow(/capacity/);
  expect(creates).toBe(0);
});
it('admits only the explicit bounded endpoint-qualification fixture before the live apex flag', () => {
  const env = environment();
  env.LANDER_APEX_FLATTENING_QUALIFIED = 'false';
  env.LANDER_QUALIFIED_HOST_CAP = '2';
  const scope = {
    workspace,
    domain,
    accountId: 'dynadot',
    requestId: generation,
    expiresAt: Date.now() + 3600000,
    qualifyConnection: true,
  };
  env.DYNDNS_SETUP_FIXTURE = JSON.stringify(scope);
  expect(() =>
    new LanderHosting(env, fetcher).qualified(workspace, domain),
  ).not.toThrow();
  for (const invalid of [
    { ...scope, domain: 'other.example' },
    { ...scope, workspace: listing },
    { ...scope, expiresAt: 1 },
    { ...scope, qualifyConnection: undefined },
  ]) {
    env.DYNDNS_SETUP_FIXTURE = JSON.stringify(invalid);
    expect(() =>
      new LanderHosting(env, fetcher).qualified(workspace, domain),
    ).toThrow(/Root/);
  }
  env.DYNDNS_SETUP_FIXTURE = JSON.stringify(scope);
  env.LANDER_CONNECTION_WORKSPACES = JSON.stringify([workspace, listing]);
  expect(() =>
    new LanderHosting(env, fetcher).qualified(workspace, domain),
  ).toThrow(/Root/);
  env.LANDER_CONNECTION_WORKSPACES = JSON.stringify([workspace]);
  env.LANDER_QUALIFIED_HOST_CAP = '10';
  expect(() =>
    new LanderHosting(env, fetcher).qualified(workspace, domain),
  ).toThrow(/Root/);
  expect(creates).toBe(0);
});
it('fences stale scheduler writes before provider submission', async () => {
  const port = new LanderHosting(environment(), fetcher, async () => {
    throw Error('expired lease');
  });
  await expect(
    port.prepare(workspace, listing, domain, generation),
  ).rejects.toThrow(/expired/);
  expect(creates).toBe(0);
});
it('does not count a signed probe as ordinary public HTTPS; keeps independent host receipts', async () => {
  const port = new LanderHosting(environment(), fetcher),
    plans = await port.prepare(workspace, listing, domain, generation);
  ordinary = false;
  expect(
    await port.verify(workspace, listing, domain, generation, plans, revision),
  ).toBe('tls-ready');
  ordinary = true;
  expect(
    await port.verify(workspace, listing, domain, generation, plans, revision),
  ).toBe('live');
  const rows = await db
    .prepare('SELECT connection_receipt FROM sales_hostnames ORDER BY hostname')
    .all<{ connection_receipt: string }>();
  expect(rows.results).toHaveLength(2);
  expect(
    rows.results.every(
      (r) => JSON.parse(r.connection_receipt).ordinaryHttpsAt > 0,
    ),
  ).toBe(true);
});
it.each([
  'manual and scheduled revocation',
  'tenant deletion receipt',
] as const)(
  'retains Lander claims through %s until provider cleanup',
  async (path) => {
    const configured = environment();
    const port = new LanderHosting(configured, fetcher);
    const plans = await port.prepare(workspace, listing, domain, generation);
    const apex = plans.find((plan) => plan.hostname === domain)!;
    if (path === 'manual and scheduled revocation') {
      await expect(
        new SalesHostnames(configured, fetcher).detach(
          workspace,
          listing,
          domain,
          apex.epoch,
        ),
      ).rejects.toThrow('Restore the Lander connection');
      await refreshSalesHostnames(configured, fetcher);
    } else {
      await finishAcknowledgedSalesDetach(db, workspace, {
        kind: 'deletion',
        bindings: [
          { hostname: domain, domain, listing_id: listing, epoch: apex.epoch },
        ],
      });
    }
    const read = () =>
      db
        .prepare(
          'SELECT h.status,h.epoch,h.provider_id,h.connection_route_id,c.held FROM sales_hostnames h JOIN public_hostname_claims c ON c.hostname=h.hostname WHERE h.hostname=?',
        )
        .bind(domain)
        .first();
    expect(await read()).toEqual({
      status: 'detaching',
      epoch: apex.epoch + 1,
      provider_id: expect.any(String),
      connection_route_id: expect.any(String),
      held: 1,
    });
    expect(providers.size).toBe(2);
    expect(routes).toHaveLength(2);
    await expect(
      port.finishRestore(workspace, listing, generation, plans),
    ).resolves.toBe('detached');
    expect(await read()).toEqual({
      status: 'detached',
      epoch: apex.epoch + 1,
      provider_id: null,
      connection_route_id: null,
      held: 0,
    });
    expect(providers.size).toBe(0);
    expect(routes).toHaveLength(0);
  },
);

it.each(['released Sales claim', 'new Portfolio claim'] as const)(
  'handles older detached Lander rows with a %s',
  async (previous) => {
    const configured = environment();
    const claim = () =>
      db
        .prepare(
          'SELECT kind,held FROM public_hostname_claims WHERE hostname=?',
        )
        .bind(domain)
        .first();
    let deletes = 0;
    const port = new LanderHosting(configured, async (input, init) => {
      const request =
        input instanceof Request ? input : new Request(input, init);
      if (request.method === 'DELETE') {
        deletes++;
        expect(await claim()).toEqual({ kind: 'sales', held: 1 });
      }
      return fetcher(request);
    });
    const plans = await port.prepare(workspace, listing, domain, generation);
    const foreign = previous === 'new Portfolio claim';
    await db.batch([
      db
        .prepare(
          "UPDATE sales_hostnames SET status='detached',epoch=epoch+1 WHERE hostname=?",
        )
        .bind(domain),
      db
        .prepare(
          'UPDATE public_hostname_claims SET kind=?,held=? WHERE hostname=?',
        )
        .bind(foreign ? 'portfolio' : 'sales', foreign ? 1 : 0, domain),
    ]);
    if (foreign) {
      await expect(
        port.finishRestore(workspace, listing, generation, plans),
      ).rejects.toThrow('cleanup ownership changed');
      expect(await claim()).toEqual({ kind: 'portfolio', held: 1 });
      expect(deletes).toBe(0);
      expect(providers.size).toBe(2);
    } else {
      await expect(
        port.finishRestore(workspace, listing, generation, [plans[0]]),
      ).resolves.toBe('detached');
      expect(await claim()).toEqual({ kind: 'sales', held: 0 });
      expect(deletes).toBe(2);
      expect(providers.size).toBe(1);
    }
  },
);

it.each([
  'partial delete',
  'unstructured 404',
  'wrong delete ID',
  'ID-less reply while present',
  'ID-less reply with verified absence',
  'partial list',
  'incomplete list',
] as const)(
  'requires exact Lander route removal evidence for %s',
  async (mode) => {
    let retainedId = '',
      deletes = 0;
    const port = new LanderHosting(environment(), async (input, init) => {
      const request =
        input instanceof Request ? input : new Request(input, init);
      const path = new URL(request.url).pathname;
      if (
        retainedId &&
        request.method === 'GET' &&
        path.endsWith('/workers/routes')
      ) {
        if (mode === 'partial list')
          return Response.json({ success: true, result: [] }, { status: 206 });
        if (mode === 'incomplete list')
          return Response.json({
            success: true,
            result: [],
            result_info: { page: 1, total_pages: 2, total_count: 2 },
          });
      }
      if (
        retainedId &&
        request.method === 'DELETE' &&
        path.endsWith('/workers/routes/' + retainedId)
      ) {
        deletes++;
        if (mode === 'partial delete')
          return Response.json(
            { success: true, result: { id: retainedId } },
            { status: 206 },
          );
        if (mode === 'unstructured 404')
          return new Response('Not found', { status: 404 });
        if (mode === 'wrong delete ID')
          return Response.json({
            success: true,
            result: { id: 'another-route' },
          });
        if (mode === 'ID-less reply with verified absence')
          await fetcher(request);
        return Response.json({ success: true, result: null });
      }
      return fetcher(request);
    });
    const plans = await port.prepare(workspace, listing, domain, generation);
    retainedId = routes.find((route) => route.pattern === domain + '/*')!.id;
    const restore = () =>
      port.finishRestore(workspace, listing, generation, plans);
    const read = () =>
      db
        .prepare(
          'SELECT h.status,h.connection_route_id,c.held FROM sales_hostnames h JOIN public_hostname_claims c ON c.hostname=h.hostname WHERE h.hostname=?',
        )
        .bind(domain)
        .first();
    if (mode === 'ID-less reply with verified absence') {
      await expect(restore()).resolves.toBe('detached');
      expect(deletes).toBe(1);
    } else {
      await expect(restore()).rejects.toThrow();
      expect(await read()).toEqual({
        status: 'detaching',
        connection_route_id: retainedId,
        held: 1,
      });
      expect(routes.some(({ id }) => id === retainedId)).toBe(true);
      expect(providers.size).toBe(2);
      expect(deletes).toBe(mode.endsWith('list') ? 0 : 1);
      retainedId = '';
      await expect(restore()).resolves.toBe('detached');
    }
    expect(await read()).toEqual({
      status: 'detached',
      connection_route_id: null,
      held: 0,
    });
    expect(routes).toEqual([]);
    expect(providers.size).toBe(0);
  },
);

it('cleans only its exact retained resources after cutback, with idempotent cleanup', async () => {
  const port = new LanderHosting(environment(), fetcher),
    plans = await port.prepare(workspace, listing, domain, generation);
  await port.finishRestore(workspace, listing, generation, plans);
  expect(routes).toEqual([]);
  expect(providers.size).toBe(0);
  await port.finishRestore(workspace, listing, generation, plans);
  expect(
    await db
      .prepare(
        "SELECT count(*) AS n FROM sales_hostnames WHERE status='detached'",
      )
      .first(),
  ).toEqual({ n: 2 });
  const next = await port.prepare(
    workspace,
    listing,
    domain,
    crypto.randomUUID(),
  );
  expect(next.map((p) => p.epoch)).toEqual([3, 3]);
  expect(creates).toBe(4);
});

it.each(['pending revocation', 'legacy detached row'] as const)(
  'retries tenant revocation from a %s before cleaning provider resources',
  async (checkpoint) => {
    const env = environment();
    const rootRevocations: number[] = [];
    env.WORKSPACE_0 = {
      fetch: async (request: Request) => {
        expect(
          (await verifyGatewayRequest(secret, workspace, request))?.sales
            ?.purpose,
        ).toBe('sales-hostnames');
        const body = (await request.json()) as {
          hostname: string;
          enabled: boolean;
          epoch: number;
        };
        expect(body.enabled).toBe(false);
        if (body.hostname === domain) {
          rootRevocations.push(body.epoch);
          if (rootRevocations.length === 1)
            return Response.json(
              { error: 'Fixture tenant unavailable' },
              { status: 503 },
            );
        }
        return Response.json({ ok: true });
      },
    } as Fetcher;
    const port = new LanderHosting(env, fetcher);
    const plans = await port.prepare(workspace, listing, domain, generation);
    const claim = () =>
      db
        .prepare('SELECT held FROM public_hostname_claims WHERE hostname=?')
        .bind(domain)
        .first();
    await expect(
      port.finishRestore(workspace, listing, generation, plans),
    ).rejects.toThrow('Tenant binding update failed');
    expect(
      await db
        .prepare('SELECT epoch,status FROM sales_hostnames WHERE hostname=?')
        .bind(domain)
        .first(),
    ).toEqual({ epoch: plans[0].epoch + 1, status: 'detaching' });
    expect(await claim()).toEqual({ held: 1 });
    expect(providers.size).toBe(2);
    expect(routes).toHaveLength(2);
    if (checkpoint === 'legacy detached row')
      await db
        .prepare(
          "UPDATE sales_hostnames SET status='detached' WHERE hostname=?",
        )
        .bind(domain)
        .run();
    expect(
      await port.finishRestore(workspace, listing, generation, plans),
    ).toBe('detached');
    expect(rootRevocations).toEqual([plans[0].epoch + 1, plans[0].epoch + 1]);
    expect(await claim()).toEqual({ held: 0 });
    expect(providers.size).toBe(0);
    expect(routes).toHaveLength(0);
  },
);
it('advances bounded scheduled slices with no browser and skips closed accounts', async () => {
  const env = environment();
  let workReads = 0,
    steps = 0;
  env.WORKSPACE_0 = {
    fetch: async (request: Request) => {
      const proof = await verifyGatewayRequest(secret, workspace, request);
      expect(proof?.sales?.purpose).toBe('sales-connections');
      if (request.url.endsWith('/work-authority')) {
        expect(await request.json()).toMatchObject({ generation, authority });
        return Response.json({ current: true });
      }
      if (request.url.endsWith('/work')) {
        workReads++;
        return Response.json({
          work: {
            job: crypto.randomUUID(),
            ordinal: 0,
            generation,
            authority,
            domain,
            listing,
            state: 'preparing',
            hosts: null,
            publication: null,
          },
        });
      }
      steps++;
      expect(await request.json()).toMatchObject({ generation, authority });
      return Response.json({ ok: true });
    },
  } as Fetcher;
  vi.spyOn(LanderHosting.prototype, 'prepare').mockResolvedValue(
    [domain, 'www.' + domain].map((hostname) => ({
      hostname,
      epoch: 1,
      challenge: 'c'.repeat(32),
      records: [],
      target: 'fallback.example',
    })),
  );
  await db
    .prepare('INSERT INTO lander_workspaces(workspace_id,due_at) VALUES(?,0)')
    .bind(workspace)
    .run();
  await drainLanderConnections(env);
  expect(workReads).toBe(4);
  expect(steps).toBe(4);
  await db
    .prepare('UPDATE workspaces SET enabled=0 WHERE id=?')
    .bind(workspace)
    .run();
  await db.prepare('UPDATE lander_workspaces SET due_at=0').run();
  await drainLanderConnections(env);
  expect(steps).toBe(4);
});

it.each([
  'legacy tenant',
  'before preparation',
  'before hostname plan',
  'after hostname intent',
  'after route intent',
] as const)(
  'stops hosting when tenant work is unconfirmed %s',
  async (stopAt) => {
    const env = environment();
    const prepare = vi.spyOn(LanderHosting.prototype, 'prepare');
    let steps = 0;
    vi.stubGlobal('fetch', fetcher);
    env.WORKSPACE_0 = {
      fetch: async (request: Request) => {
        expect(
          (await verifyGatewayRequest(secret, workspace, request))?.sales
            ?.purpose,
        ).toBe('sales-connections');
        if (request.url.endsWith('/work')) {
          return Response.json({
            work: {
              job: generation,
              ordinal: 0,
              generation,
              ...(stopAt === 'legacy tenant' ? {} : { authority }),
              domain,
              listing,
              state: 'preparing',
              hosts: null,
              publication: null,
            },
          });
        }
        if (request.url.endsWith('/work-authority')) {
          expect(await request.json()).toEqual({
            job: generation,
            ordinal: 0,
            generation,
            authority,
          });
          const row = await db
            .prepare('SELECT connection_intent FROM sales_hostnames')
            .first<{ connection_intent: string | null }>();
          const current =
            stopAt === 'before preparation'
              ? false
              : stopAt === 'before hostname plan'
                ? prepare.mock.calls.length === 0
                : stopAt === 'after hostname intent'
                  ? row?.connection_intent !== 'create-hostname'
                  : row?.connection_intent !== 'create-route';
          return Response.json({ current });
        }
        steps++;
        return Response.json({ ok: true });
      },
    } as Fetcher;
    try {
      await db
        .prepare(
          'INSERT INTO lander_workspaces(workspace_id,due_at) VALUES(?,0)',
        )
        .bind(workspace)
        .run();
      await drainLanderConnections(env);
      const entered = !['legacy tenant', 'before preparation'].includes(stopAt);
      expect(prepare).toHaveBeenCalledTimes(entered ? 1 : 0);
      expect(steps).toBe(0);
      expect(creates).toBe(stopAt === 'after route intent' ? 1 : 0);
      expect(routes).toHaveLength(0);
      expect(
        await db
          .prepare('SELECT connection_intent FROM sales_hostnames')
          .first(),
      ).toEqual(
        stopAt === 'after hostname intent'
          ? { connection_intent: null }
          : stopAt === 'after route intent'
            ? { connection_intent: 'prepared-hostname' }
            : null,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  },
);
it('cleans a retained generation after the refresher advances it for lost TXT control', async () => {
  const port = new LanderHosting(environment(), fetcher),
    plans = await port.prepare(workspace, listing, domain, generation);
  await db
    .prepare(
      "UPDATE sales_hostnames SET status='control-lost',epoch=epoch+1 WHERE connection_key=?",
    )
    .bind(generation)
    .run();
  await port.finishRestore(workspace, listing, generation, plans);
  await port.finishRestore(workspace, listing, generation, plans);
  expect(providers.size).toBe(0);
  expect(routes).toHaveLength(0);
  expect(
    await db.prepare('SELECT max(epoch) AS epoch FROM sales_hostnames').first(),
  ).toEqual({ epoch: 3 });
});
it('releases known resources from a failed preparation without deleting a newer manual plan', async () => {
  const port = new LanderHosting(environment(), fetcher);
  await port.prepare(workspace, listing, domain, generation);
  await new SalesHostnames(environment(), fetcher).plan(
    workspace,
    listing,
    domain,
    domain,
  );
  await port.finishPreparation(workspace, listing, domain, generation);
  expect(
    await db
      .prepare(
        'SELECT connection_key,status FROM sales_hostnames WHERE hostname=?',
      )
      .bind(domain)
      .first(),
  ).toEqual({ connection_key: null, status: 'pending-proof' });
  expect(providers.size).toBe(1);
  expect(routes).toHaveLength(1);
});

it('retains its created hostname while delayed certificate TXT instructions are unavailable', async () => {
  let pending = true;
  const delayed: typeof fetch = async (input, init) => {
    const r = await fetcher(input, init),
      u = new URL(String(input));
    if (
      pending &&
      u.pathname.includes('/custom_hostnames') &&
      (init?.method ?? 'GET') !== 'DELETE'
    ) {
      const value = (await r.json()) as { result: unknown };
      const clear = (p: Record<string, unknown>) => ({
        ...p,
        ssl: { status: 'initializing' },
      });
      if (Array.isArray(value.result))
        value.result = value.result.map((p) => clear(p));
      else if (value.result && typeof value.result === 'object')
        value.result = clear(value.result as Record<string, unknown>);
      return Response.json(value);
    }
    return r;
  };
  const port = new LanderHosting(environment(), delayed);
  await expect(
    port.prepare(workspace, listing, domain, generation),
  ).rejects.toBeInstanceOf(LanderPreparationPending);
  expect(creates).toBe(1);
  expect(routes).toHaveLength(0);
  pending = false;
  const plans = await port.prepare(workspace, listing, domain, generation);
  expect(plans).toHaveLength(2);
  expect(
    plans.every((p) =>
      p.records.some((r) => r.name === '_acme-challenge.' + p.hostname),
    ),
  ).toBe(true);
  expect(creates).toBe(2);
});
it.each([404, 200])(
  'retains a newly created www provider identity while its first reads are not visible (%i)',
  async (missingStatus) => {
    let hidden = true;
    const delayed: typeof fetch = async (input, init) => {
      const u = new URL(String(input));
      const provider = providers.get(u.pathname.split('/').at(-1)!);
      if (
        hidden &&
        (init?.method ?? 'GET') === 'GET' &&
        provider?.hostname === `www.${domain}`
      )
        return missingStatus === 404
          ? new Response('not visible yet', { status: 404 })
          : Response.json({ success: true, result: null });
      if (
        hidden &&
        (init?.method ?? 'GET') === 'GET' &&
        u.pathname.endsWith('/custom_hostnames') &&
        u.searchParams.get('hostname') === `www.${domain}`
      )
        return Response.json({
          success: true,
          result: [],
          result_info: { total_count: 0 },
        });
      const response = await fetcher(input, init);
      if (
        hidden &&
        init?.method === 'POST' &&
        u.pathname.endsWith('/custom_hostnames')
      ) {
        const value = (await response.json()) as {
          result: Record<string, unknown>;
        };
        if (value.result.hostname === `www.${domain}`)
          value.result = { ...value.result, ssl: { status: 'initializing' } };
        return Response.json(value);
      }
      return response;
    };
    const port = new LanderHosting(environment(), delayed);
    await expect(
      port.prepare(workspace, listing, domain, generation),
    ).rejects.toBeInstanceOf(LanderPreparationPending);
    expect(creates).toBe(2);
    expect(routes).toHaveLength(1);
    const retained = await db
      .prepare(
        'SELECT provider_id,connection_intent FROM sales_hostnames WHERE hostname=?',
      )
      .bind(`www.${domain}`)
      .first<{ provider_id: string; connection_intent: string }>();
    expect(retained?.provider_id).toBeTruthy();
    expect(retained?.connection_intent).toBe('create-hostname');
    hidden = false;
    const plans = await port.prepare(workspace, listing, domain, generation);
    expect(plans).toHaveLength(2);
    expect(creates).toBe(2);
    expect(routes).toHaveLength(2);
  },
);

it.each([404, 200, 'null-envelope'])(
  'reconciles a retained prepared provider only by its exact id and hostname (%s)',
  async (status) => {
    const port = new LanderHosting(environment(), fetcher);
    await port.prepare(workspace, listing, domain, generation);
    const readThroughList: typeof fetch = async (input, init) => {
      const u = new URL(String(input));
      if (
        (init?.method ?? 'GET') === 'GET' &&
        u.pathname.includes('/custom_hostnames/')
      )
        return status === 404
          ? new Response('not visible by id', { status: 404 })
          : Response.json(
              status === 'null-envelope'
                ? null
                : { success: true, result: null },
            );
      return fetcher(input, init);
    };
    const plans = await new LanderHosting(
      environment(),
      readThroughList,
    ).prepare(workspace, listing, domain, generation);
    expect(plans).toHaveLength(2);
    expect(creates).toBe(2);
    expect(routes).toHaveLength(2);
  },
);

it('keeps operator inspection disabled outside the finite qualified fixture', async () => {
  const transport = vi.fn(fetcher);
  expect(
    await new LanderHosting(environment(), transport).inspectQualification(),
  ).toEqual({ enabled: false });
  expect(transport).not.toHaveBeenCalled();
});

it.each([
  'unstructured lookup',
  'false lookup payload',
  'wrong lookup identity',
  'unstructured delete',
  'wrong delete receipt',
  'ID-less receipt with verified absence',
] as const)(
  'requires exact Lander certificate removal evidence for %s',
  async (mode) => {
    let retainedId = '',
      deletes = 0;
    const transport: typeof fetch = async (input, init) => {
      const request =
        input instanceof Request ? input : new Request(input, init);
      if (
        !retainedId ||
        !new URL(request.url).pathname.endsWith(
          '/custom_hostnames/' + retainedId,
        )
      )
        return fetcher(request);
      if (request.method === 'GET') {
        if (mode === 'unstructured lookup')
          return new Response('Not found', { status: 404 });
        if (mode === 'false lookup payload')
          return Response.json({ success: true, result: false });
        if (mode === 'wrong lookup identity')
          return Response.json({
            success: true,
            result: { ...providers.get(retainedId), id: crypto.randomUUID() },
          });
      }
      if (request.method === 'DELETE') {
        deletes++;
        if (mode === 'unstructured delete')
          return new Response('Not found', { status: 404 });
        if (mode === 'wrong delete receipt')
          return Response.json({ id: crypto.randomUUID() });
        if (mode === 'ID-less receipt with verified absence') {
          await fetcher(request);
          return Response.json({ success: true, result: null });
        }
      }
      return fetcher(request);
    };
    const port = new LanderHosting(environment(), transport);
    const plans = await port.prepare(workspace, listing, domain, generation);
    retainedId = (await db
      .prepare('SELECT provider_id FROM sales_hostnames WHERE hostname=?')
      .bind(domain)
      .first('provider_id')) as string;
    const restore = () =>
      port.finishRestore(workspace, listing, generation, plans);
    if (mode === 'ID-less receipt with verified absence') {
      await expect(restore()).resolves.toBe('detached');
      expect(providers.size).toBe(0);
      expect(deletes).toBe(1);
    } else {
      await expect(restore()).rejects.toThrow();
      expect(providers.has(retainedId)).toBe(true);
      expect(deletes).toBe(mode.includes('lookup') ? 0 : 1);
      expect(
        await db
          .prepare('SELECT provider_id FROM sales_hostnames WHERE hostname=?')
          .bind(domain)
          .first('provider_id'),
      ).toBe(retainedId);
      expect(
        await db
          .prepare('SELECT held FROM public_hostname_claims WHERE hostname=?')
          .bind(domain)
          .first(),
      ).toEqual({ held: 1 });
      retainedId = '';
      await expect(restore()).resolves.toBe('detached');
    }
    expect(
      await db
        .prepare('SELECT held FROM public_hostname_claims WHERE hostname=?')
        .bind(domain)
        .first(),
    ).toEqual({ held: 0 });
    expect(providers.size).toBe(0);
  },
);

it('returns only scoped status and identity-match counts from fixture inspection', async () => {
  const env = environment();
  env.LANDER_QUALIFIED_HOST_CAP = '2';
  env.DYNDNS_SETUP_FIXTURE = JSON.stringify({
    workspace,
    domain,
    accountId: 'dynadot',
    requestId: generation,
    expiresAt: Date.now() + 3600000,
    qualifyConnection: true,
  });
  const port = new LanderHosting(env, fetcher);
  await port.prepare(workspace, listing, domain, generation);
  const inspect: typeof fetch = async (input, init) =>
    new URL(String(input)).pathname.includes('/custom_hostnames/')
      ? new Response('missing', { status: 404 })
      : fetcher(input, init);
  const result = await new LanderHosting(env, inspect).inspectQualification();
  expect(result.enabled).toBe(true);
  expect(result.slots).toHaveLength(2);
  expect(
    result.slots?.every((s) => 'exactListedIds' in s && s.exactListedIds === 1),
  ).toBe(true);
  const text = JSON.stringify(result);
  expect(text).not.toContain(domain);
  expect(text).not.toContain('fixture-only');
  expect(text).not.toContain('fixture-owner');
  for (const id of providers.keys()) expect(text).not.toContain(id);
  expect(creates).toBe(2);
  expect(routes).toHaveLength(2);
});

it('reports an unavailable by-id provider read without exposing its body or blocking scoped listing diagnostics', async () => {
  const env = environment();
  env.LANDER_QUALIFIED_HOST_CAP = '2';
  env.DYNDNS_SETUP_FIXTURE = JSON.stringify({
    workspace,
    domain,
    accountId: 'dynadot',
    requestId: generation,
    expiresAt: Date.now() + 3600000,
    qualifyConnection: true,
  });
  await new LanderHosting(env, fetcher).prepare(
    workspace,
    listing,
    domain,
    generation,
  );
  const failure: typeof fetch = async (input, init) =>
    new URL(String(input)).pathname.includes('/custom_hostnames/')
      ? new Response('private-provider-body', { status: 503 })
      : fetcher(input, init);
  const result = await new LanderHosting(env, failure).inspectQualification();
  expect(
    result.slots?.every(
      (s) =>
        'byIdStatus' in s &&
        s.byIdStatus === 503 &&
        'exactListedIds' in s &&
        s.exactListedIds === 1,
    ),
  ).toBe(true);
  expect(JSON.stringify(result)).not.toContain('private-provider-body');
  expect(creates).toBe(2);
  expect(routes).toHaveLength(2);
});

it('does not substitute another provider id for a retained missing hostname', async () => {
  const port = new LanderHosting(environment(), fetcher);
  await port.prepare(workspace, listing, domain, generation);
  const row = await db
    .prepare('SELECT provider_id FROM sales_hostnames WHERE hostname=?')
    .bind(domain)
    .first<{ provider_id: string }>();
  const old = providers.get(row!.provider_id)!;
  providers.delete(row!.provider_id);
  const otherId = crypto.randomUUID();
  providers.set(otherId, { ...old, id: otherId });
  await expect(
    port.prepare(workspace, listing, domain, generation),
  ).rejects.toThrow(/reconcil/i);
  expect(creates).toBe(2);
  expect(routes).toHaveLength(2);
});

it('bounds missing retained-provider reads and never recreates the missing resource', async () => {
  const port = new LanderHosting(environment(), fetcher);
  await port.prepare(workspace, listing, domain, generation);
  const row = await db
    .prepare('SELECT provider_id FROM sales_hostnames WHERE hostname=?')
    .bind(`www.${domain}`)
    .first<{ provider_id: string }>();
  providers.delete(row!.provider_id);
  await db
    .prepare(
      "UPDATE sales_hostnames SET connection_route_id=NULL,connection_intent='create-hostname',updated_at=? WHERE hostname=?",
    )
    .bind(Date.now() - 600001, `www.${domain}`)
    .run();
  let error: unknown;
  try {
    await port.prepare(workspace, listing, domain, generation);
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(LanderPreparationPending);
  expect((error as Error).message).toMatch(/reconcil/i);
  expect(creates).toBe(2);
});

it('holds a prepared provider resource that disappears without recreating or waiting as a new create', async () => {
  const port = new LanderHosting(environment(), fetcher);
  await port.prepare(workspace, listing, domain, generation);
  const row = await db
    .prepare('SELECT provider_id FROM sales_hostnames WHERE hostname=?')
    .bind(domain)
    .first<{ provider_id: string }>();
  providers.delete(row!.provider_id);
  let error: unknown;
  try {
    await port.prepare(workspace, listing, domain, generation);
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(LanderPreparationPending);
  expect((error as Error).message).toMatch(/reconcil/i);
  expect(creates).toBe(2);
  expect(routes).toHaveLength(2);
});

it('leaves preparation pending instead of stepping an incomplete certificate plan', async () => {
  const env = environment();
  let reads = 0,
    steps = 0;
  env.WORKSPACE_0 = {
    fetch: async (request: Request) => {
      if (request.url.endsWith('/work-authority'))
        return Response.json({ current: true });
      if (request.url.endsWith('/work')) {
        reads++;
        return Response.json({
          work: {
            job: listing,
            ordinal: 0,
            generation,
            authority,
            domain,
            listing,
            state: 'preparing',
            hosts: null,
            publication: null,
          },
        });
      }
      steps++;
      return Response.json({ ok: true });
    },
  } as Fetcher;
  vi.spyOn(LanderHosting.prototype, 'prepare').mockRejectedValue(
    new LanderPreparationPending('waiting'),
  );
  await db
    .prepare('INSERT INTO lander_workspaces(workspace_id,due_at) VALUES(?,0)')
    .bind(workspace)
    .run();
  await drainLanderConnections(env);
  expect(reads).toBe(4);
  expect(steps).toBe(0);
  expect(
    await db
      .prepare('SELECT lease_until FROM lander_workspaces WHERE workspace_id=?')
      .bind(workspace)
      .first(),
  ).toEqual({ lease_until: 0 });
});

it('requests one fenced certificate recheck before web routing changes, and reports a newly required TXT value', async () => {
  let secondVisible = false,
    patches = 0,
    fenced = false;
  const transport: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init),
      url = new URL(request.url);
    if (url.hostname === 'cloudflare-dns.com') {
      const name = url.searchParams.get('name'),
        type = url.searchParams.get('type');
      if (name === '_acme-challenge.' + domain)
        return Response.json({
          Status: 0,
          Answer: (secondVisible
            ? ['fixture-certificate', 'second-required-value']
            : ['fixture-certificate']
          ).map((data) => ({ name, type: 16, TTL: 300, data: `"${data}"` })),
        });
      if (type === 'CNAME' && name === 'www.' + domain)
        return Response.json({
          Status: 0,
          Answer: [{ name, type: 5, TTL: 300, data: 'park.example.' }],
        });
    }
    if (url.hostname === 'api.cloudflare.com' && request.method === 'PATCH') {
      expect(fenced).toBe(true);
      expect(await request.json()).toEqual({
        ssl: {
          method: 'txt',
          type: 'dv',
          settings: { min_tls_version: '1.2' },
        },
      });
      patches++;
      return Response.json({
        success: true,
        result: providers.get(url.pathname.split('/').at(-1)!),
      });
    }
    return fetcher(request);
  };
  const port = new LanderHosting(environment(), transport, async () => {
    fenced = true;
  });
  const plans = await port.prepare(workspace, listing, domain, generation);
  const root = [...providers.values()].find((p) => p.hostname === domain)!;
  root.ssl = {
    status: 'pending_validation',
    method: 'txt',
    type: 'dv',
    settings: { min_tls_version: '1.2' },
    validation_records: [
      {
        txt_name: '_acme-challenge.' + domain,
        txt_value: 'fixture-certificate',
      },
      {
        txt_name: '_acme-challenge.' + domain,
        txt_value: 'second-required-value',
      },
    ],
  };
  await expect(
    port.verify(workspace, listing, domain, generation, plans, revision),
  ).rejects.toBeInstanceOf(LanderCertificatePlanChanged);
  const updatedPlans = await port.prepare(
    workspace,
    listing,
    domain,
    generation,
  );
  expect(
    await port.verify(
      workspace,
      listing,
      domain,
      generation,
      updatedPlans,
      revision,
    ),
  ).toBe('waiting');
  expect(patches).toBe(0);
  const receipt = await db
    .prepare('SELECT connection_receipt FROM sales_hostnames WHERE hostname=?')
    .bind(domain)
    .first<{ connection_receipt: string }>();
  expect(JSON.parse(receipt!.connection_receipt).certificateValidation).toEqual(
    { required: 2, visible: 1 },
  );
  secondVisible = true;
  const cancelled = new LanderHosting(environment(), transport, async () => {
    throw Error('generation cancelled');
  });
  await expect(
    cancelled.verify(
      workspace,
      listing,
      domain,
      generation,
      updatedPlans,
      revision,
    ),
  ).rejects.toThrow('generation cancelled');
  expect(patches).toBe(0);
  let checks = 0;
  const cancelledAfterClaim = new LanderHosting(
    environment(),
    transport,
    async () => {
      if (++checks === 2) throw Error('generation cancelled after claim');
    },
  );
  await expect(
    cancelledAfterClaim.verify(
      workspace,
      listing,
      domain,
      generation,
      updatedPlans,
      revision,
    ),
  ).rejects.toThrow('generation cancelled after claim');
  expect(patches).toBe(0);
  let claimChecks = 0;
  const lostHostnameClaim = new LanderHosting(
    environment(),
    transport,
    async () => {
      if (++claimChecks === 2)
        await db
          .prepare(
            "UPDATE public_hostname_claims SET held=0 WHERE hostname=? AND kind='sales'",
          )
          .bind(domain)
          .run();
    },
  );
  await expect(
    lostHostnameClaim.verify(
      workspace,
      listing,
      domain,
      generation,
      updatedPlans,
      revision,
    ),
  ).rejects.toThrow('Hostname claim changed');
  expect(patches).toBe(0);
  await port.prepare(workspace, listing, domain, generation);
  await Promise.all([
    port.verify(workspace, listing, domain, generation, updatedPlans, revision),
    port.verify(workspace, listing, domain, generation, updatedPlans, revision),
  ]);
  expect(
    await port.verify(
      workspace,
      listing,
      domain,
      generation,
      updatedPlans,
      revision,
    ),
  ).toBe('waiting');
  expect(patches).toBe(1);
});

it('keeps a slow work slice eligible at the next scheduled two-minute tick', async () => {
  const env = environment();
  const tick = Date.parse('2026-11-12T09:20:00.000Z');
  let clock = tick + 123,
    reads = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  env.WORKSPACE_0 = {
    fetch: async (request: Request) => {
      expect(new URL(request.url).pathname).toBe('/sales-internal/lander/work');
      reads++;
      clock += 55000;
      return Response.json({ work: null });
    },
  } as Fetcher;
  await db
    .prepare('INSERT INTO lander_workspaces(workspace_id,due_at) VALUES(?,0)')
    .bind(workspace)
    .run();
  await drainLanderConnections(env);
  expect(reads).toBe(1);
  clock = tick + 120000;
  await drainLanderConnections(env);
  expect(reads).toBe(2);
  expect(creates).toBe(0);
  expect(routes).toHaveLength(0);
});

it('advances the one-second DNS continuation within the existing four-step slice', async () => {
  const env = environment();
  let due = 0,
    reads = 0,
    steps = 0;
  env.WORKSPACE_0 = {
    fetch: async (request: Request) => {
      if (request.url.endsWith('/work')) {
        reads++;
        return Response.json({
          work:
            Date.now() < due
              ? null
              : {
                  job: generation,
                  ordinal: 0,
                  generation,
                  domain,
                  listing,
                  state: 'dns',
                  hosts: null,
                  publication: null,
                },
        });
      }
      expect(request.url.endsWith('/step')).toBe(true);
      steps++;
      due = Date.now() + 1000;
      return Response.json({ ok: true });
    },
  } as Fetcher;
  await db
    .prepare('INSERT INTO lander_workspaces(workspace_id,due_at) VALUES(?,0)')
    .bind(workspace)
    .run();
  await drainLanderConnections(env);
  expect(steps).toBe(4);
  expect(reads).toBe(4);
  expect(creates).toBe(0);
  expect(routes).toHaveLength(0);
}, 15000);
