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
import { SalesHostnames, refreshSalesHostnames } from './sales-hostnames';
import { salesHostRequest } from './sales-host-routes';
import edge from './lander-edge';
import { claimHostname, HostnameClaimError } from './hostname-claims';
import {
  signGatewayRequest,
  verifyTenantAdmission,
} from '../shared/gateway-proof';

let mf: Miniflare, db: D1Database;
const workspace = '11111111-1111-4111-8111-111111111111',
  other = '22222222-2222-4222-8222-222222222222',
  listing = '33333333-3333-4333-8333-333333333333';
const secret = 'gateway-fixture-secret'.repeat(3),
  edgeSecret = 'edge-fixture-secret'.repeat(3);
let challenge = '',
  tls = 'active',
  bindingWrites: unknown[],
  edgeRequest: Request | null;
const env = () =>
  ({
    CONTROL_DB: db,
    CANONICAL_ORIGIN: 'https://accounts.example',
    WORKSPACES: JSON.stringify([
      { id: workspace, binding: 'WORKSPACE_0', label: 'Sample' },
    ]),
    GATEWAY_KEYS: JSON.stringify({ [workspace]: secret }),
    SALES_EDGE_KEYS: JSON.stringify({ [workspace]: edgeSecret }),
    SALES_CNAME_TARGET: 'fallback.example',
    SALES_CF_ZONE_ID: 'a'.repeat(32),
    SALES_CF_API_TOKEN: 'fixture-only-no-real-token',
    SALES_CUSTOM_HOSTS_ENABLED: 'true',
    SALES_HOST_ALLOWLIST: 'fixture.example,www.fixture.example',
    WORKSPACE_0: {
      fetch: async (r: Request) => {
        bindingWrites.push(await r.json());
        return Response.json({ ok: true });
      },
    },
  }) as HostedEnv;
const fetcher: typeof fetch = async (input, init) => {
  const request = input instanceof Request ? input : new Request(input, init),
    url = new URL(request.url);
  expect(request.redirect).toBe('manual');
  if (url.hostname === 'cloudflare-dns.com') {
    const type = url.searchParams.get('type'),
      name = url.searchParams.get('name');
    return Response.json({
      Status: 0,
      AD: true,
      Answer:
        type === 'TXT' && name?.startsWith('_domains-sales.')
          ? [{ name, type: 16, TTL: 60, data: `"domains-sales=${challenge}"` }]
          : type === 'MX'
            ? [{ name, type: 15, TTL: 3600, data: '10 mail.fixture.example.' }]
            : type === 'CAA'
              ? [
                  {
                    name,
                    type: 257,
                    TTL: 3600,
                    data: '0 issue "letsencrypt.org"',
                  },
                ]
              : [],
    });
  }
  if (url.hostname === 'api.cloudflare.com')
    return Response.json({
      success: true,
      result:
        request.method === 'POST' || url.pathname.endsWith('/provider-id')
          ? {
              id: 'provider-id',
              hostname: 'fixture.example',
              status: 'active',
              ssl: { status: tls },
            }
          : [],
    });
  if (url.hostname === 'fixture.example')
    return new Response('sample public page', {
      headers: { 'X-Domains-Sales-Revision': 'published-fixture-revision' },
    });
  throw new Error('Unexpected external request in host fixture');
};
beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'sales-host-test',
          modules: true,
          script: 'export default {fetch(){return new Response("ok")}}',
          compatibilityDate: '2026-10-08',
          d1Databases: ['DB'],
        },
      ],
    }),
  );
  db = await mf.getD1Database('DB');
  for (const f of readdirSync('hosted/migrations').sort())
    await db.exec(
      readFileSync('hosted/migrations/' + f, 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
}, 30000);
afterAll(async () => mf?.dispose());
beforeEach(async () => {
  await db.batch([
    db.prepare('DELETE FROM sales_hostnames'),
    db.prepare('DELETE FROM public_hostname_claims'),
    db.prepare('DELETE FROM workspaces'),
    db
      .prepare('INSERT INTO workspaces(id,label,enabled) VALUES(?,?,1)')
      .bind(workspace, 'Sample fixture'),
  ]);
  challenge = '';
  tls = 'active';
  bindingWrites = [];
  edgeRequest = null;
});
it.each(['provider', 'probe'])(
  'refuses a redirected %s response without activating the hostname',
  async (stage) => {
    const h = new SalesHostnames(env(), async (input, init) => {
      const request =
        input instanceof Request ? input : new Request(input, init);
      expect(request.redirect).toBe('manual');
      const hostname = new URL(request.url).hostname;
      if (
        hostname ===
        (stage === 'provider' ? 'api.cloudflare.com' : 'fixture.example')
      )
        return new Response(null, {
          status: 302,
          headers: {
            Location: 'https://other.example/',
            'X-Domains-Sales-Revision': 'published-fixture-revision',
          },
        });
      return fetcher(request);
    });
    const plan = await h.plan(
      workspace,
      listing,
      'fixture.example',
      'fixture.example',
    );
    challenge = plan.challenge;
    const activation = h.activate(
      workspace,
      listing,
      'fixture.example',
      plan.epoch,
      plan.challenge,
      'published-fixture-revision',
    );
    if (stage === 'provider')
      await expect(activation).rejects.toThrow(/provider refused/i);
    else expect((await activation).status).toBe('checking-page');
    expect(
      (
        await db
          .prepare('SELECT status FROM sales_hostnames')
          .first<{ status: string }>()
      )?.status,
    ).not.toBe('active');
  },
);
describe('controlled hostname lifecycle', () => {
  it('captures mail and CAA, reserves unique hosts, and blocks conflicting claims', async () => {
    const h = new SalesHostnames(env(), fetcher),
      p = await h.plan(
        workspace,
        listing,
        'fixture.example',
        'fixture.example',
      );
    expect(p.preserve).toEqual(
      expect.arrayContaining(['MX', 'TXT', 'CAA', 'NS', 'DS']),
    );
    expect(p.automaticDnsWrites).toBe(false);
    expect(p.before.find((r) => r.type === 'MX')!.answers[0].data).toContain(
      'mail.fixture.example',
    );
    await expect(
      h.plan(other, listing, 'fixture.example', 'fixture.example'),
    ).rejects.toThrow(/reserved/);
    await expect(
      h.plan(workspace, listing, 'other.example', 'fixture.example'),
    ).rejects.toThrow(/exact domain/);
    expect(bindingWrites).toHaveLength(0);
  });
  it('does not mark pending TLS active; activation needs exact served revision and detach advances epoch', async () => {
    const h = new SalesHostnames(env(), fetcher),
      p = await h.plan(
        workspace,
        listing,
        'fixture.example',
        'fixture.example',
      );
    challenge = p.challenge;
    tls = 'pending_validation';
    expect(
      (
        await h.activate(
          workspace,
          listing,
          'fixture.example',
          p.epoch,
          p.challenge,
          'published-fixture-revision',
        )
      ).status,
    ).toBe('pending-tls');
    expect(bindingWrites).toHaveLength(0);
    tls = 'active';
    expect(
      (
        await h.activate(
          workspace,
          listing,
          'fixture.example',
          p.epoch,
          p.challenge,
          'published-fixture-revision',
        )
      ).status,
    ).toBe('active');
    expect(
      (await h.detach(workspace, listing, 'fixture.example', p.epoch)).epoch,
    ).toBe(p.epoch + 1);
    await expect(
      h.activate(
        workspace,
        listing,
        'fixture.example',
        p.epoch,
        p.challenge,
        'published-fixture-revision',
      ),
    ).rejects.toThrow();
  });
  it('resumes a failed manual detach from maintenance after the allowlist changes', async () => {
    const configured = env(),
      hostname = 'fixture.example';
    const controller = new SalesHostnames(configured, fetcher);
    const plan = await controller.plan(workspace, listing, hostname, hostname);
    await claimHostname(
      db,
      hostname,
      'sales',
      workspace,
      `${workspace}:${listing}:${plan.epoch}`,
    );
    configured.WORKSPACE_0 = {
      fetch: async (request: Request) => {
        expect(new URL(request.url).pathname).toBe(
          '/sales-internal/host-binding',
        );
        bindingWrites.push(await request.json());
        return Response.json(
          { ok: bindingWrites.length > 1 },
          { status: bindingWrites.length > 1 ? 200 : 503 },
        );
      },
    } as Fetcher;
    await expect(
      controller.detach(workspace, listing, hostname, plan.epoch),
    ).rejects.toThrow('Tenant binding update failed');
    expect(await controller.list(workspace, listing)).toMatchObject([
      { epoch: plan.epoch + 1, status: 'detaching' },
    ]);
    expect(
      await db
        .prepare('SELECT challenge_hash FROM sales_hostnames WHERE hostname=?')
        .bind(hostname)
        .first(),
    ).toEqual({ challenge_hash: '' });
    await expect(
      controller.plan(workspace, listing, hostname, hostname),
    ).rejects.toThrow('Detach the existing binding');
    await expect(
      controller.activate(
        workspace,
        listing,
        hostname,
        plan.epoch + 1,
        plan.challenge,
        'fixture',
      ),
    ).rejects.toThrow('Hostname claim changed');
    configured.SALES_HOST_ALLOWLIST = '';
    await refreshSalesHostnames(configured, fetcher);
    const write = { hostname, listing, epoch: plan.epoch + 1, enabled: false };
    expect(bindingWrites).toEqual([write, write]);
    expect(await controller.list(workspace, listing)).toMatchObject([
      { epoch: plan.epoch + 1, status: 'detached' },
    ]);
    expect(
      await db
        .prepare('SELECT held FROM public_hostname_claims WHERE hostname=?')
        .bind(hostname)
        .first(),
    ).toEqual({ held: 0 });
    const replacement = await controller.plan(
      workspace,
      listing,
      hostname,
      hostname,
    );
    await claimHostname(
      db,
      hostname,
      'sales',
      workspace,
      `${workspace}:${listing}:${replacement.epoch}`,
    );
    await expect(
      controller.detach(workspace, listing, hostname, plan.epoch),
    ).rejects.toThrow('Binding changed');
    expect(bindingWrites).toEqual([write, write]);
    expect(
      await db
        .prepare(
          'SELECT owner_key,held FROM public_hostname_claims WHERE hostname=?',
        )
        .bind(hostname)
        .first(),
    ).toEqual({
      owner_key: `${workspace}:${listing}:${replacement.epoch}`,
      held: 1,
    });
  });

  it('does not let paused Sales activation reclaim a detached epoch', async () => {
    const hostname = 'fixture.example',
      configured = env();
    const controller = new SalesHostnames(configured, fetcher);
    const plan = await controller.plan(workspace, listing, hostname, hostname);
    challenge = plan.challenge;
    await claimHostname(
      db,
      hostname,
      'sales',
      workspace,
      `${workspace}:${listing}:${plan.epoch}`,
    );
    const ready = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const paused = new SalesHostnames(configured, fetcher, async () => {
      ready.resolve();
      await resume.promise;
    });
    const activation = paused
      .activate(
        workspace,
        listing,
        hostname,
        plan.epoch,
        plan.challenge,
        'published-fixture-revision',
      )
      .catch((error: unknown) => error);
    const claim = () =>
      db
        .prepare('SELECT held FROM public_hostname_claims WHERE hostname=?')
        .bind(hostname)
        .first();
    try {
      await Promise.race([
        ready.promise,
        activation.then(() => {
          throw Error('Activation did not reach its claim');
        }),
      ]);
      await controller.detach(workspace, listing, hostname, plan.epoch);
      expect(await claim()).toEqual({ held: 0 });
      resume.resolve();
      expect(await activation).toBeInstanceOf(HostnameClaimError);
      expect(await claim()).toEqual({ held: 0 });
    } finally {
      resume.resolve();
      await activation;
    }
  });

  it('qualifies an allowlisted managed Worker host through its platform control observation and exact HTTPS revision proof', async () => {
    const e = env(),
      now = Date.now();
    e.SALES_CF_API_TOKEN = undefined;
    e.SALES_MANAGED_HOSTS = JSON.stringify([
      {
        workspace,
        hostname: 'fixture.example',
        domain: 'fixture.example',
        providerId: 'managed-domain',
        service: 'domains-sales-lander',
        observedAt: now - 1000,
        expiresAt: now + 3600000,
      },
    ]);
    const seen: string[] = [];
    const managedFetcher: typeof fetch = async (input, init) => {
      const r = input instanceof Request ? input : new Request(input, init);
      seen.push(new URL(r.url).hostname);
      if (new URL(r.url).hostname === 'api.cloudflare.com')
        throw Error('No SaaS provider for managed domains');
      return fetcher(input, init);
    };
    const h = new SalesHostnames(e, managedFetcher),
      p = await h.plan(
        workspace,
        listing,
        'fixture.example',
        'fixture.example',
      );
    challenge = p.challenge;
    seen.length = 0;
    expect(
      (
        await h.activate(
          workspace,
          listing,
          'fixture.example',
          p.epoch,
          p.challenge,
          'wrong-revision',
        )
      ).status,
    ).toBe('checking-page');
    expect(
      (
        await h.activate(
          workspace,
          listing,
          'fixture.example',
          p.epoch,
          p.challenge,
          'published-fixture-revision',
        )
      ).status,
    ).toBe('active');
    expect(seen).not.toContain('api.cloudflare.com');
    expect(seen).not.toContain('cloudflare-dns.com');
    const row = await db
      .prepare(
        'SELECT control_expires_at FROM sales_hostnames WHERE hostname=?',
      )
      .bind('fixture.example')
      .first<{ control_expires_at: number }>();
    expect(row!.control_expires_at).toBe(now + 3600000);
    await h.detach(workspace, listing, 'fixture.example', p.epoch);
    await expect(
      h.activate(
        workspace,
        listing,
        'fixture.example',
        p.epoch,
        p.challenge,
        'published-fixture-revision',
      ),
    ).rejects.toThrow();
  });
  it('edge forwards only registry-selected public operations, strips cookies and rejects closed accounts', async () => {
    const e = env();
    Reflect.set(e, 'WORKSPACE_0', {
      fetch: async (r: Request) => {
        edgeRequest = r;
        return new Response('sample', {
          headers: { 'Set-Cookie': 'forbidden=1' },
        });
      },
    });
    await db
      .prepare(
        "INSERT INTO sales_hostnames(hostname,workspace_id,listing_id,domain,epoch,status,challenge_hash,plan,updated_at,control_expires_at) VALUES(?,?,?,?,2,'active','hash','{}',?,?)",
      )
      .bind(
        'fixture.example',
        workspace,
        listing,
        'fixture.example',
        Date.now(),
        Date.now() + 3600000,
      )
      .run();
    await claimHostname(
      db,
      'fixture.example',
      'sales',
      workspace,
      `${workspace}:${listing}:2`,
    );
    const result = await edge.fetch!(
      new Request('https://fixture.example/', {
        headers: {
          Cookie: 'seller-session=forged',
          'x-dombot-gateway-proof': 'forged',
          'x-forwarded-host': 'other.example',
        },
      }),
      e,
      {} as ExecutionContext,
    );
    expect(result.status).toBe(200);
    expect(result.headers.get('set-cookie')).toBeNull();
    expect(edgeRequest!.headers.has('cookie')).toBe(false);
    expect(edgeRequest!.headers.has('x-forwarded-host')).toBe(false);
    const admission = await verifyTenantAdmission(
      { DOMBOT_SALES_EDGE_SECRET: edgeSecret, DOMBOT_WORKSPACE_ID: workspace },
      edgeRequest!,
    );
    expect(admission?.owner).toBeNull();
    expect(admission?.sales).toMatchObject({
      purpose: 'sales-public',
      listing,
      epoch: 2,
    });
    expect(
      (
        await edge.fetch!(
          new Request('https://fixture.example/sales/inbox'),
          e,
          {} as ExecutionContext,
        )
      ).status,
    ).toBe(404);
    await db
      .prepare('UPDATE workspaces SET enabled=0 WHERE id=?')
      .bind(workspace)
      .run();
    expect(
      (
        await edge.fetch!(
          new Request('https://fixture.example/'),
          e,
          {} as ExecutionContext,
        )
      ).status,
    ).toBe(404);
  });
  it('exposes discovery only while the verified custom lander still has a published listing', async () => {
    const e = env();
    e.AGENT_CATALOG_ENABLED = 'true';
    let published = true;
    Reflect.set(e, 'WORKSPACE_0', {
      fetch: async (request: Request) => {
        expect(new URL(request.url).pathname).toBe('/d/fixture.example');
        expect(request.method).toBe('HEAD');
        expect(request.headers.has('cookie')).toBe(false);
        return published
          ? new Response(null, {
              headers: {
                'X-Domains-Sales-Revision': 'published-revision',
                'X-Robots-Tag': 'noindex, nofollow',
              },
            })
          : new Response(null, { status: 404 });
      },
    });
    const publicCatalog = vi.fn(async (request: Request) => {
      expect(request.url).toBe(
        'https://domains.domains/.well-known/api-catalog',
      );
      expect(request.headers.has('authorization')).toBe(false);
      return Response.json({ linkset: [] });
    });
    Reflect.set(e, 'PORTFOLIO_GATEWAY', { fetch: publicCatalog });
    await db
      .prepare(
        "INSERT INTO sales_hostnames(hostname,workspace_id,listing_id,domain,epoch,status,challenge_hash,plan,updated_at,control_expires_at) VALUES(?,?,?,?,2,'active','hash','{}',?,?)",
      )
      .bind(
        'fixture.example',
        workspace,
        listing,
        'fixture.example',
        Date.now(),
        Date.now() + 3600000,
      )
      .run();
    await claimHostname(
      db,
      'fixture.example',
      'sales',
      workspace,
      `${workspace}:${listing}:2`,
    );
    const read = (path: string, init?: RequestInit) =>
      edge.fetch(new Request('https://fixture.example' + path, init), e);
    const page = await read('/', { headers: { Accept: 'text/markdown' } });
    expect(page.headers.get('Content-Type')).toContain('text/markdown');
    expect(page.headers.get('Vary')).toContain('Accept');
    expect(page.headers.get('X-Robots-Tag')).toBeNull();
    expect(await page.text()).toContain('# fixture.example');
    expect(await (await read('/robots.txt')).text()).toContain(
      'https://fixture.example/sitemap.xml',
    );
    expect(await (await read('/sitemap.xml')).text()).toContain(
      '<loc>https://fixture.example/</loc>',
    );
    expect(await (await read('/llms.txt')).text()).toContain(
      '# fixture.example',
    );
    expect(await (await read('/listing.json')).json()).toEqual({
      domain: 'fixture.example',
      listingUrl: 'https://fixture.example/',
    });
    expect(await (await read('/listing.json', { method: 'HEAD' })).text()).toBe(
      '',
    );
    expect(
      (
        await read('/.well-known/api-catalog?private=discarded', {
          headers: { Authorization: 'Bearer discard' },
        })
      ).status,
    ).toBe(200);
    expect((await read('/mcp/catalog', { method: 'POST' })).status).toBe(404);
    published = false;
    expect((await read('/listing.json')).status).toBe(404);
    expect((await read('/.well-known/api-catalog')).status).toBe(404);
    expect(publicCatalog).toHaveBeenCalledTimes(1);
  });
  it('projects current public inquiry terms on the verified Bangkok lander', async () => {
    const e = env();
    e.AGENT_CATALOG_ENABLED = 'true';
    const domain = 'bangkok.vc';
    let returnedRevision = 'live-offer';
    let published = true;
    let validUntil = new Date(Date.now() + 60_000).toISOString();
    Reflect.set(e, 'WORKSPACE_0', {
      fetch: async (request: Request) => {
        expect(new URL(request.url).pathname).toBe('/d/' + domain);
        expect(request.headers.has('cookie')).toBe(false);
        return published
          ? new Response(null, {
              headers: { 'X-Domains-Sales-Revision': 'live-offer' },
            })
          : new Response(null, { status: 404 });
      },
    });
    const catalog = vi.fn(async (request: Request) => {
      expect(request.url).toBe(
        'https://domains.domains/api/agent/listings/' + domain,
      );
      expect(request.headers.has('authorization')).toBe(false);
      expect(request.headers.has('cookie')).toBe(false);
      return Response.json({
        domain,
        revision: returnedRevision,
        forSale: true,
        availability: 'published',
        priceStatus: 'confirmed',
        askingPrice: { amount: '10000', currency: 'USD' },
        terms: 'broker-contact',
        lastVerified: new Date().toISOString(),
        priceValidUntil: validUntil,
        route: {
          browserUrl: 'https://domains.domains/bangkok.vc?from=agent',
          humanApprovalRequired: true,
          buyerVerificationRequired: true,
        },
        privateNotes: 'not part of the public projection',
      });
    });
    Reflect.set(e, 'PORTFOLIO_GATEWAY', { fetch: catalog });
    await db
      .prepare(
        "INSERT INTO sales_hostnames(hostname,workspace_id,listing_id,domain,epoch,status,challenge_hash,plan,updated_at,control_expires_at) VALUES(?,?,?,?,2,'active','hash','{}',?,?)",
      )
      .bind(
        domain,
        workspace,
        listing,
        domain,
        Date.now(),
        Date.now() + 3600000,
      )
      .run();
    await claimHostname(
      db,
      domain,
      'sales',
      workspace,
      `${workspace}:${listing}:2`,
    );
    const read = (path: string, init?: RequestInit) =>
      edge.fetch(new Request('https://bangkok.vc' + path, init), e);
    const details = await (
      await read('/listing.json', {
        headers: { Authorization: 'Bearer discard', Cookie: 'discard=yes' },
      })
    ).json();
    expect(details).toMatchObject({
      domain,
      listingUrl: 'https://bangkok.vc/',
      askingPrice: { amount: '10000', currency: 'USD' },
      priceStatus: 'confirmed',
      terms: 'broker-contact',
      inquiryUrl: 'https://domains.domains/bangkok.vc?from=agent',
    });
    expect(details).not.toHaveProperty('privateNotes');
    const markdown = await read('/', { headers: { Accept: 'text/markdown' } });
    expect(markdown.headers.get('Vary')).toContain('Accept');
    expect(await markdown.text()).toContain('Asking price: USD');
    expect(await (await read('/llms.txt')).text()).toContain('10,000.00');
    expect(await (await read('/listing.json', { method: 'HEAD' })).text()).toBe(
      '',
    );
    expect(catalog).toHaveBeenCalledTimes(3);

    returnedRevision = 'different-publication';
    expect(await (await read('/listing.json')).json()).not.toHaveProperty(
      'askingPrice',
    );
    returnedRevision = 'live-offer';
    validUntil = new Date(Date.now() - 60_000).toISOString();
    expect(await (await read('/listing.json')).json()).not.toHaveProperty(
      'askingPrice',
    );
    published = false;
    expect((await read('/listing.json')).status).toBe(404);
    expect(catalog).toHaveBeenCalledTimes(5);
  });
  it('a public edge key cannot grant an owner or internal notification admission', async () => {
    const r = new Request('https://fixture.example/sales/inbox');
    r.headers.set(
      'x-dombot-gateway-proof',
      await signGatewayRequest(edgeSecret, workspace, 'forged-owner', r, {
        purpose: 'sales-public',
        host: 'fixture.example',
        listing,
        epoch: 2,
      }),
    );
    expect(
      await verifyTenantAdmission(
        {
          DOMBOT_SALES_EDGE_SECRET: edgeSecret,
          DOMBOT_WORKSPACE_ID: workspace,
        },
        r,
      ),
    ).toBeNull();
    r.headers.set(
      'x-dombot-gateway-proof',
      await signGatewayRequest(edgeSecret, workspace, null, r, {
        purpose: 'sales-notifications',
      }),
    );
    expect(
      await verifyTenantAdmission(
        {
          DOMBOT_SALES_EDGE_SECRET: edgeSecret,
          DOMBOT_WORKSPACE_ID: workspace,
        },
        r,
      ),
    ).toBeNull();
  });
});

it.each(['detached', 'claim released', 'workspace disabled'] as const)(
  'stops provider creation when the owner is %s during lookup',
  async (change) => {
    const hostname = 'fixture.example',
      configured = env();
    const controller = new SalesHostnames(configured, fetcher);
    const plan = await controller.plan(workspace, listing, hostname, hostname);
    challenge = plan.challenge;
    const lookup = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let creates = 0;
    const transport: typeof fetch = async (input, init) => {
      const req = input instanceof Request ? input : new Request(input, init);
      const url = new URL(req.url);
      if (url.hostname === 'api.cloudflare.com') {
        if (
          req.method === 'GET' &&
          url.searchParams.get('hostname.exact') === hostname
        ) {
          lookup.resolve();
          await resume.promise;
        }
        if (req.method === 'POST') creates++;
      }
      return fetcher(req);
    };
    const paused = new SalesHostnames(configured, transport);
    const activation = paused
      .activate(
        workspace,
        listing,
        hostname,
        plan.epoch,
        plan.challenge,
        'published-fixture-revision',
      )
      .catch((error: unknown) => error);
    try {
      await Promise.race([
        lookup.promise,
        activation.then(() => {
          throw Error('Activation did not reach provider lookup');
        }),
      ]);
      if (change === 'detached')
        await controller.detach(workspace, listing, hostname, plan.epoch);
      else if (change === 'claim released')
        await db
          .prepare('UPDATE public_hostname_claims SET held=0 WHERE hostname=?')
          .bind(hostname)
          .run();
      else
        await db
          .prepare('UPDATE workspaces SET enabled=0 WHERE id=?')
          .bind(workspace)
          .run();
      resume.resolve();
      expect(await activation).toBeInstanceOf(Error);
      expect(creates).toBe(0);
      expect(bindingWrites).not.toContainEqual(
        expect.objectContaining({ enabled: true }),
      );
    } finally {
      resume.resolve();
      await activation;
      if (change === 'workspace disabled')
        await db
          .prepare('UPDATE workspaces SET enabled=1 WHERE id=?')
          .bind(workspace)
          .run();
    }
  },
);

it('does not send a tenant enable for an epoch detached after the provider read', async () => {
  const configured = env(),
    hostname = 'fixture.example';
  const controller = new SalesHostnames(configured, fetcher);
  const plan = await controller.plan(workspace, listing, hostname, hostname);
  challenge = plan.challenge;
  await db
    .prepare(
      "UPDATE sales_hostnames SET provider_id='provider-id' WHERE hostname=?",
    )
    .bind(hostname)
    .run();
  const ready = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const paused = new SalesHostnames(configured, fetcher, async () => {
    const status = await db
      .prepare('SELECT status FROM sales_hostnames WHERE hostname=?')
      .bind(hostname)
      .first('status');
    if (status === 'checking-page') {
      ready.resolve();
      await resume.promise;
    }
  });
  const activation = paused
    .activate(
      workspace,
      listing,
      hostname,
      plan.epoch,
      plan.challenge,
      'published-fixture-revision',
    )
    .catch((error: unknown) => error);
  try {
    await Promise.race([
      ready.promise,
      activation.then(() => {
        throw Error('Activation did not attempt tenant binding');
      }),
    ]);
    await controller.detach(workspace, listing, hostname, plan.epoch);
    resume.resolve();
    expect(await activation).toBeInstanceOf(Error);
    expect(bindingWrites).toEqual([
      { hostname, listing, enabled: false, epoch: plan.epoch + 1 },
    ]);
  } finally {
    resume.resolve();
    await activation;
  }
});

it('admits one provider create for simultaneous activation of the same Sales binding', async () => {
  const hostname = 'fixture.example';
  const bothSearching = Promise.withResolvers<void>();
  let lookups = 0,
    creates = 0;
  const transport: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.hostname === 'api.cloudflare.com') {
      if (
        request.method === 'GET' &&
        url.searchParams.get('hostname.exact') === hostname
      ) {
        if (++lookups === 2) {
          bothSearching.resolve();
        }
        await bothSearching.promise;
      }
      if (request.method === 'POST') creates++;
    }
    return fetcher(request);
  };
  const controller = new SalesHostnames(env(), transport);
  const plan = await controller.plan(workspace, listing, hostname, hostname);
  challenge = plan.challenge;
  const activate = () =>
    controller.activate(
      workspace,
      listing,
      hostname,
      plan.epoch,
      plan.challenge,
      'published-fixture-revision',
    );
  const attempts = Promise.allSettled([activate(), activate()]);
  try {
    await Promise.race([
      bothSearching.promise,
      attempts.then(() => {
        throw Error(
          'Both activation requests did not reach provider discovery',
        );
      }),
    ]);
    const results = await attempts;
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(results).toContainEqual({
      status: 'rejected',
      reason: expect.objectContaining({
        message: expect.stringContaining('awaiting provider reconciliation'),
      }),
    });
    expect(creates).toBe(1);
    expect(
      (await controller.list(workspace, listing))[0].plan,
    ).not.toHaveProperty('hostnameCreateIntent');
  } finally {
    bothSearching.resolve();
    await attempts;
  }
});

it.each([
  'original plan',
  'pending replacement',
  'replacement after detach',
] as const)(
  'retains an ambiguous hostname creation until exact provider readback with %s',
  async (mode) => {
    const hostname = 'fixture.example';
    const known = {
      id: 'provider-id',
      hostname,
      status: 'active',
      ssl: { status: 'active' },
    };
    let visible = false,
      creates = 0;
    const controller = new SalesHostnames(env(), async (input, init) => {
      const request =
        input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (url.hostname === 'api.cloudflare.com') {
        if (request.method === 'POST') {
          creates++;
          throw Error('connection closed after provider accepted the create');
        }
        if (url.searchParams.get('hostname.exact') === hostname)
          return Response.json({
            success: true,
            result: visible ? [known] : [],
          });
      }
      return fetcher(request);
    });
    let plan = await controller.plan(workspace, listing, hostname, hostname);
    challenge = plan.challenge;
    const activate = () =>
      controller.activate(
        workspace,
        listing,
        hostname,
        plan.epoch,
        plan.challenge,
        'published-fixture-revision',
      );
    await expect(activate()).rejects.toThrow('connection closed');
    await expect(activate()).rejects.toThrow(
      'awaiting provider reconciliation',
    );
    expect(creates).toBe(1);
    expect(
      await db
        .prepare(
          "SELECT provider_id,json_type(plan,'$.hostnameCreateIntent') AS intent FROM sales_hostnames WHERE hostname=?",
        )
        .bind(hostname)
        .first(),
    ).toEqual({ provider_id: null, intent: 'text' });
    if (mode === 'replacement after detach') {
      const detached = await controller.detach(
        workspace,
        listing,
        hostname,
        plan.epoch,
      );
      expect(detached.epoch).toBe(plan.epoch + 1);
      await expect(
        claimHostname(
          db,
          hostname,
          'portfolio',
          workspace,
          'fixture-portfolio-owner',
        ),
      ).rejects.toBeInstanceOf(HostnameClaimError);
      await expect(
        controller.plan(workspace, crypto.randomUUID(), hostname, hostname),
      ).rejects.toThrow('awaiting provider reconciliation');
    }
    if (mode !== 'original plan') {
      await expect(
        controller.plan(workspace, listing, hostname, hostname),
      ).rejects.toThrow('awaiting provider reconciliation');
      await expect(
        controller.plan(workspace, listing, hostname, hostname, 'lander'),
      ).rejects.toThrow('retained Sales hostname setup');
      const retained = await db
        .prepare(
          "SELECT epoch,provider_id,json_type(plan,'$.hostnameCreateIntent') AS intent FROM sales_hostnames WHERE hostname=?",
        )
        .bind(hostname)
        .first();
      expect(retained).toEqual({
        epoch: plan.epoch + Number(mode === 'replacement after detach'),
        provider_id: null,
        intent: 'text',
      });
    }
    visible = true;
    if (mode !== 'original plan') {
      const replacement = await controller.plan(
        workspace,
        listing,
        hostname,
        hostname,
      );
      expect(replacement.epoch).toBe(
        plan.epoch + (mode === 'replacement after detach' ? 2 : 1),
      );
      visible = false;
      plan = await controller.plan(workspace, listing, hostname, hostname);
      expect(plan.epoch).toBe(replacement.epoch + 1);
      challenge = plan.challenge;
    }
    await expect(activate()).resolves.toMatchObject({
      status: 'active',
      epoch: plan.epoch,
    });
    visible = false;
    await expect(activate()).resolves.toMatchObject({
      status: 'active',
      epoch: plan.epoch,
    });
    expect(creates).toBe(1);
    expect(
      await db
        .prepare('SELECT provider_id FROM sales_hostnames WHERE hostname=?')
        .bind(hostname)
        .first(),
    ).toEqual({ provider_id: known.id });
  },
);

it('rejects a replacement prepared before a concurrent creation intent was armed', async () => {
  const hostname = 'fixture.example';
  const configured = env();
  const armedReady = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const interrupted = new SalesHostnames(configured, async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (
      new URL(request.url).hostname === 'api.cloudflare.com' &&
      request.method === 'POST'
    )
      throw Error('fixture create response unavailable');
    return fetcher(request);
  });
  const paused = new SalesHostnames(configured, fetcher, async () => {
    armedReady.resolve();
    await resume.promise;
  });
  const original = await interrupted.plan(
    workspace,
    listing,
    hostname,
    hostname,
  );
  challenge = original.challenge;
  const replacement = paused
    .plan(workspace, listing, hostname, hostname)
    .catch((error: unknown) => error);
  try {
    await Promise.race([
      armedReady.promise,
      replacement.then(() => {
        throw Error('Replacement did not reach its commit');
      }),
    ]);
    await expect(
      interrupted.activate(
        workspace,
        listing,
        hostname,
        original.epoch,
        original.challenge,
        'published-fixture-revision',
      ),
    ).rejects.toThrow('fixture create response unavailable');
    resume.resolve();
    expect(await replacement).toMatchObject({
      message: expect.stringContaining('binding changed'),
    });
    expect(
      await db
        .prepare(
          "SELECT epoch,json_type(plan,'$.hostnameCreateIntent') AS intent FROM sales_hostnames WHERE hostname=?",
        )
        .bind(hostname)
        .first(),
    ).toEqual({ epoch: original.epoch, intent: 'text' });
  } finally {
    resume.resolve();
    await replacement;
  }
});

it('recovers a detached creation without consulting the missing tenant listing', async () => {
  const configured = env(),
    hostname = 'fixture.example';
  const known = {
    id: 'provider-id',
    hostname,
    status: 'active',
    ssl: { status: 'active' },
  };
  let results: (typeof known)[] = [],
    lookups = 0,
    creates = 0,
    tenantReads = 0;
  const transport: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.hostname === 'api.cloudflare.com') {
      if (request.method === 'POST') {
        creates++;
        throw Error('fixture lost create reply');
      }
      if (url.searchParams.get('hostname.exact') === hostname) {
        lookups++;
        return Response.json({ success: true, result: results });
      }
    }
    return fetcher(request);
  };
  const controller = new SalesHostnames(configured, transport);
  const activate = (plan: { epoch: number; challenge: string }) =>
    controller.activate(
      workspace,
      listing,
      hostname,
      plan.epoch,
      plan.challenge,
      'published-fixture-revision',
    );
  const plan = await controller.plan(workspace, listing, hostname, hostname);
  challenge = plan.challenge;
  await expect(activate(plan)).rejects.toThrow('fixture lost create reply');
  const detached = await controller.detach(
    workspace,
    listing,
    hostname,
    plan.epoch,
  );
  configured.WORKSPACE_0 = {
    fetch: async (request: Request) => {
      expect(new URL(request.url).pathname).toBe('/sales/listings/' + listing);
      tenantReads++;
      return new Response('Fixture listing gone', { status: 404 });
    },
  } as Fetcher;
  const response = await salesHostRequest(
    configured,
    workspace,
    crypto.randomUUID(),
    '/sales/hosts/plans',
    new Request('https://accounts.example/sales/hosts/plans', {
      method: 'POST',
      body: JSON.stringify({ listingId: listing, hostname }),
    }),
  );
  expect(await response.json()).toMatchObject({
    error: 'The listing is unavailable.',
  });
  const read = () =>
    db
      .prepare(
        'SELECT status,epoch,provider_id,next_check_at FROM sales_hostnames WHERE hostname=?',
      )
      .bind(hostname)
      .first<{
        status: string;
        epoch: number;
        provider_id: string | null;
        next_check_at: number;
      }>();
  const makeDue = () =>
    db
      .prepare('UPDATE sales_hostnames SET next_check_at=0 WHERE hostname=?')
      .bind(hostname)
      .run();
  await refreshSalesHostnames(configured, transport);
  expect(lookups).toBe(2);
  expect(await read()).toMatchObject({
    status: 'detached',
    epoch: detached.epoch,
    provider_id: null,
  });
  expect((await read())!.next_check_at).toBeGreaterThan(Date.now());
  results = [known, { ...known, id: 'ambiguous-provider-id' }];
  await refreshSalesHostnames(configured, transport);
  expect(lookups).toBe(2);
  await makeDue();
  await refreshSalesHostnames(configured, transport);
  expect(lookups).toBe(3);
  expect(await read()).toMatchObject({
    status: 'detached',
    epoch: detached.epoch,
    provider_id: null,
  });
  results = [known];
  await makeDue();
  await refreshSalesHostnames(configured, transport);
  expect(lookups).toBe(4);
  expect(await read()).toMatchObject({
    status: 'detached',
    epoch: detached.epoch,
    provider_id: known.id,
  });
  expect(
    (await controller.list(workspace, listing))[0].plan,
  ).not.toHaveProperty('hostnameCreateDetachedReadback');
  await makeDue();
  await refreshSalesHostnames(configured, transport);
  expect(lookups).toBe(4);
  expect(tenantReads).toBe(1);
  expect(creates).toBe(1);
  expect(bindingWrites).toEqual([
    { hostname, listing, enabled: false, epoch: detached.epoch },
  ]);
  const replanned = await controller.plan(
    workspace,
    listing,
    hostname,
    hostname,
  );
  expect(await read()).toMatchObject({
    status: 'pending-proof',
    epoch: replanned.epoch,
    provider_id: known.id,
  });
  expect(lookups).toBe(4);
});

it('keeps the fresh-plan path after detaching a previously active binding', async () => {
  const hostname = 'fixture.example';
  const controller = new SalesHostnames(env(), fetcher);
  const original = await controller.plan(
    workspace,
    listing,
    hostname,
    hostname,
  );
  challenge = original.challenge;
  await expect(
    controller.activate(
      workspace,
      listing,
      hostname,
      original.epoch,
      original.challenge,
      'published-fixture-revision',
    ),
  ).resolves.toMatchObject({ status: 'active' });
  const detached = await controller.detach(
    workspace,
    listing,
    hostname,
    original.epoch,
  );
  const replacement = await controller.plan(
    workspace,
    listing,
    hostname,
    hostname,
  );
  expect(replacement.epoch).toBe(detached.epoch + 1);
  expect(
    await db
      .prepare('SELECT provider_id FROM sales_hostnames WHERE hostname=?')
      .bind(hostname)
      .first(),
  ).toEqual({ provider_id: null });
});

it.each([
  { label: 'quota refusal', status: 403, codes: [1405], retry: true },
  { label: 'authentication refusal', status: 401, codes: [1005], retry: true },
  { label: 'input refusal', status: 400, codes: [1407], retry: true },
  { label: 'duplicate resource', status: 409, codes: [1406], retry: false },
  {
    label: 'mixed error codes',
    status: 403,
    codes: [1405, 1406],
    retry: false,
  },
  { label: 'mismatched status', status: 429, codes: [1405], retry: false },
  { label: 'upstream failure', status: 500, codes: [1405], retry: false },
  {
    label: 'contradictory receipt',
    status: 403,
    codes: [1405],
    receipt: true,
    retry: false,
  },
  { label: 'unstructured refusal', status: 403, codes: [], retry: false },
])(
  'allows exactly the safe Sales create retry after $label',
  async ({ status, codes, receipt, retry }) => {
    const hostname = 'fixture.example';
    let attempts = 0;
    const controller = new SalesHostnames(env(), async (input, init) => {
      const request =
        input instanceof Request ? input : new Request(input, init);
      if (
        new URL(request.url).hostname === 'api.cloudflare.com' &&
        request.method === 'POST' &&
        ++attempts === 1
      ) {
        if (!codes.length)
          return new Response('<html>access denied</html>', { status });
        return Response.json(
          {
            success: false,
            errors: codes.map((code) => ({ code })),
            result: receipt ? { id: 'possibly-created' } : null,
          },
          { status },
        );
      }
      return fetcher(request);
    });
    const plan = await controller.plan(workspace, listing, hostname, hostname);
    challenge = plan.challenge;
    const activate = () =>
      controller.activate(
        workspace,
        listing,
        hostname,
        plan.epoch,
        plan.challenge,
        'published-fixture-revision',
      );
    await expect(activate()).rejects.toThrow('provider refused');
    expect(
      await db
        .prepare(
          "SELECT json_type(plan,'$.hostnameCreateIntent') AS intent FROM sales_hostnames WHERE hostname=?",
        )
        .bind(hostname)
        .first(),
    ).toEqual({ intent: retry ? null : 'text' });
    if (retry)
      await expect(activate()).resolves.toMatchObject({ status: 'active' });
    else
      await expect(activate()).rejects.toThrow(
        'awaiting provider reconciliation',
      );
    expect(attempts).toBe(retry ? 2 : 1);
  },
);

it.each([
  'confirmed absent',
  'unique replacement',
  'unqualified 404',
  'old ID still listed',
  'different hostname',
  'partial response',
  'contradictory page',
  'Lander binding',
] as const)('handles retained provider recovery with %s', async (mode) => {
  const hostname = 'fixture.example';
  const known = {
    id: 'old-provider',
    hostname,
    status: 'active',
    ssl: { status: 'active' },
  };
  const replacement = { ...known, id: 'replacement-provider' };
  let exactReads = 0,
    creates = 0;
  const controller = new SalesHostnames(env(), async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.hostname !== 'api.cloudflare.com') return fetcher(request);
    if (request.method === 'POST') {
      creates++;
      return Response.json(
        { success: true, result: replacement },
        { status: 201 },
      );
    }
    if (url.pathname.endsWith('/' + known.id))
      return Response.json(
        {
          success: false,
          errors: [{ code: mode === 'unqualified 404' ? 1431 : 1436 }],
        },
        { status: 404 },
      );
    if (url.pathname.endsWith('/' + replacement.id))
      return Response.json({ success: true, result: replacement });
    expect(url.searchParams.get('hostname.exact')).toBe(hostname);
    expect(url.searchParams.get('page')).toBe('1');
    exactReads++;
    const result =
      mode === 'unique replacement'
        ? [replacement]
        : mode === 'old ID still listed'
          ? [known]
          : mode === 'different hostname'
            ? [{ ...replacement, hostname: 'other.fixture.example' }]
            : [];
    return Response.json(
      {
        success: true,
        result,
        result_info: {
          page: 1,
          per_page: 100,
          count: mode === 'contradictory page' ? 1 : result.length,
          total_count: 2000,
          total_pages: 20,
        },
      },
      { status: mode === 'partial response' ? 206 : 200 },
    );
  });
  const plan = await controller.plan(workspace, listing, hostname, hostname);
  challenge = plan.challenge;
  await db
    .prepare(
      "UPDATE sales_hostnames SET provider_id=?,connection_key=?,plan=json_set(plan,'$.hostnameCreateIntent','old-create','$.dcvRecheckAt',1) WHERE hostname=?",
    )
    .bind(
      known.id,
      mode === 'Lander binding' ? crypto.randomUUID() : null,
      hostname,
    )
    .run();
  const activate = () =>
    controller.activate(
      workspace,
      listing,
      hostname,
      plan.epoch,
      plan.challenge,
      'published-fixture-revision',
    );
  const read = () =>
    db
      .prepare(
        "SELECT provider_id,json_extract(plan,'$.hostnameCreateIntent') AS intent,json_extract(plan,'$.dcvRecheckAt') AS dcv FROM sales_hostnames WHERE hostname=?",
      )
      .bind(hostname)
      .first<{
        provider_id: string;
        intent: string | null;
        dcv: number | null;
      }>();
  if (mode === 'confirmed absent' || mode === 'unique replacement') {
    expect((await activate()).status).toBe('active');
    const captured = await read();
    expect(captured).toMatchObject({ provider_id: replacement.id, dcv: null });
    if (mode === 'confirmed absent')
      expect(captured?.intent).toEqual(expect.any(String));
    else expect(captured?.intent).toBeNull();
    expect((await activate()).status).toBe('active');
    expect(creates).toBe(mode === 'confirmed absent' ? 1 : 0);
    expect(
      await db
        .prepare(
          'SELECT provider_id FROM public_hostname_claims WHERE hostname=?',
        )
        .bind(hostname)
        .first('provider_id'),
    ).toBe(replacement.id);
  } else {
    await expect(activate()).rejects.toThrow();
    expect(await read()).toEqual({
      provider_id: known.id,
      intent: 'old-create',
      dcv: 1,
    });
    expect(creates).toBe(0);
    expect(bindingWrites).toEqual([]);
  }
  expect(exactReads).toBe(
    mode === 'unqualified 404' || mode === 'Lander binding' ? 0 : 1,
  );
});

it.each(['provider read', 'DNS proof'] as const)(
  'keeps a delayed %s from overwriting the reconciled identity',
  async (delayed) => {
    const hostname = 'fixture.example';
    const known = {
      id: 'old-provider',
      hostname,
      status: 'active',
      ssl: { status: 'active' },
    };
    const replacement = { ...known, id: 'replacement-provider' };
    const ready = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let oldReads = 0,
      dnsReads = 0;
    const controller = new SalesHostnames(env(), async (input, init) => {
      const request =
        input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      if (
        delayed === 'DNS proof' &&
        url.hostname === 'cloudflare-dns.com' &&
        url.searchParams.get('name') === '_domains-sales.' + hostname &&
        ++dnsReads === 1
      ) {
        ready.resolve();
        await resume.promise;
        return Response.json({ Status: 0, Answer: [] });
      }
      if (url.hostname !== 'api.cloudflare.com') return fetcher(request);
      expect(request.method).toBe('GET');
      if (url.pathname.endsWith('/' + known.id)) {
        if (delayed === 'provider read' && ++oldReads === 1) {
          ready.resolve();
          await resume.promise;
          return Response.json({ success: true, result: known });
        }
        return Response.json(
          { success: false, errors: [{ code: 1436 }] },
          { status: 404 },
        );
      }
      expect(url.searchParams.get('hostname.exact')).toBe(hostname);
      return Response.json({ success: true, result: [replacement] });
    });
    const plan = await controller.plan(workspace, listing, hostname, hostname);
    challenge = plan.challenge;
    await db
      .prepare(
        "UPDATE sales_hostnames SET provider_id=?,status='active' WHERE hostname=?",
      )
      .bind(known.id, hostname)
      .run();
    const activate = () =>
      controller.activate(
        workspace,
        listing,
        hostname,
        plan.epoch,
        plan.challenge,
        'published-fixture-revision',
      );
    const old = activate().catch((error: unknown) => error);
    try {
      await Promise.race([
        ready.promise,
        old.then(() => {
          throw Error('Activation did not reach the delayed observation');
        }),
      ]);
      expect((await activate()).status).toBe('active');
      resume.resolve();
      expect(await old).toMatchObject({
        message:
          delayed === 'provider read'
            ? 'Binding changed during activation.'
            : 'The domain-control TXT proof is not visible yet.',
      });
      expect(
        await db
          .prepare(
            'SELECT status,provider_id FROM sales_hostnames WHERE hostname=?',
          )
          .bind(hostname)
          .first(),
      ).toEqual({ status: 'active', provider_id: replacement.id });
      expect(bindingWrites).toEqual([
        { hostname, listing, epoch: plan.epoch, enabled: true },
      ]);
    } finally {
      resume.resolve();
      await old;
    }
  },
);

it.each(['intent replaced', 'workspace disabled'] as const)(
  'preserves the detached row when %s during provider readback',
  async (change) => {
    const hostname = 'fixture.example',
      configured = env();
    const controller = new SalesHostnames(configured, fetcher);
    const plan = await controller.plan(workspace, listing, hostname, hostname);
    await db
      .prepare(
        "UPDATE sales_hostnames SET status='detached',plan=json_set(plan,'$.hostnameCreateIntent',?) WHERE hostname=?",
      )
      .bind(crypto.randomUUID(), hostname)
      .run();
    let read = 0;
    const transport: typeof fetch = async (input, init) => {
      const request =
        input instanceof Request ? input : new Request(input, init);
      expect(request.method).toBe('GET');
      expect(new URL(request.url).searchParams.get('hostname.exact')).toBe(
        hostname,
      );
      read++;
      if (change === 'intent replaced')
        await db
          .prepare(
            "UPDATE sales_hostnames SET plan=json_set(plan,'$.hostnameCreateIntent',?) WHERE hostname=?",
          )
          .bind(crypto.randomUUID(), hostname)
          .run();
      else
        await db
          .prepare('UPDATE workspaces SET enabled=0 WHERE id=?')
          .bind(workspace)
          .run();
      return Response.json({
        success: true,
        result: [
          {
            id: 'provider-id',
            hostname,
            status: 'active',
            ssl: { status: 'active' },
          },
        ],
      });
    };
    await refreshSalesHostnames(configured, transport);
    expect(read).toBe(1);
    expect(
      await db
        .prepare(
          'SELECT status,epoch,provider_id FROM sales_hostnames WHERE hostname=?',
        )
        .bind(hostname)
        .first(),
    ).toEqual({ status: 'detached', epoch: plan.epoch, provider_id: null });
    expect(bindingWrites).toEqual([]);
  },
);

it.each(['current epoch', 'after detach'] as const)(
  'clears the exact creation intent when dispatch is denied before sending %s',
  async (mode) => {
    const configured = env(),
      hostname = 'fixture.example';
    let checks = 0,
      creates = 0;
    const transport: typeof fetch = async (input, init) => {
      const request =
        input instanceof Request ? input : new Request(input, init);
      if (
        new URL(request.url).hostname === 'api.cloudflare.com' &&
        request.method === 'POST'
      )
        creates++;
      return fetcher(request);
    };
    const current = new SalesHostnames(configured, transport);
    const blocked = new SalesHostnames(configured, transport, async () => {
      if (++checks !== 2) return;
      if (mode === 'after detach') {
        await current.detach(workspace, listing, hostname, plan.epoch);
        return;
      }
      throw Error('creation revoked before send');
    });
    let plan = await current.plan(workspace, listing, hostname, hostname);
    challenge = plan.challenge;
    const activate = (controller: SalesHostnames) =>
      controller.activate(
        workspace,
        listing,
        hostname,
        plan.epoch,
        plan.challenge,
        'published-fixture-revision',
      );
    await expect(activate(blocked)).rejects.toThrow(
      mode === 'after detach'
        ? 'Hostname claim changed'
        : 'creation revoked before send',
    );
    expect(creates).toBe(0);
    expect(
      await db
        .prepare(
          "SELECT json_type(plan,'$.hostnameCreateIntent') AS intent FROM sales_hostnames WHERE hostname=?",
        )
        .bind(hostname)
        .first(),
    ).toEqual({ intent: null });
    if (mode === 'after detach') {
      plan = await current.plan(workspace, listing, hostname, hostname);
      challenge = plan.challenge;
    }
    await expect(activate(current)).resolves.toMatchObject({
      status: 'active',
    });
    expect(creates).toBe(1);
  },
);

it('leaves provider creation to hosting preparation for a Lander binding', async () => {
  const hostname = 'fixture.example';
  let creates = 0;
  const controller = new SalesHostnames(env(), async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (
      new URL(request.url).hostname === 'api.cloudflare.com' &&
      request.method === 'POST'
    )
      creates++;
    return fetcher(request);
  });
  const plan = await controller.plan(workspace, listing, hostname, hostname);
  challenge = plan.challenge;
  await db
    .prepare('UPDATE sales_hostnames SET connection_key=? WHERE hostname=?')
    .bind(crypto.randomUUID(), hostname)
    .run();
  await expect(
    controller.activate(
      workspace,
      listing,
      hostname,
      plan.epoch,
      plan.challenge,
      'published-fixture-revision',
    ),
  ).rejects.toThrow('awaiting provider reconciliation');
  expect(creates).toBe(0);
});

describe('bounded certificate validation recheck', () => {
  it.each([false, true])(
    'rechecks once only after every current TXT value is public, including an ambiguous response: %s',
    async (ambiguous) => {
      let visible = false,
        patches = 0;
      const ssl = {
        status: 'pending_validation',
        method: 'txt',
        type: 'dv',
        settings: { min_tls_version: '1.2' },
        validation_records: [
          { txt_name: '_acme-challenge.fixture.example', txt_value: 'dcv-one' },
          { txt_name: '_acme-challenge.fixture.example', txt_value: 'dcv-two' },
        ],
      };
      const h = new SalesHostnames(env(), async (input, init) => {
        const request =
          input instanceof Request ? input : new Request(input, init);
        const url = new URL(request.url);
        if (
          url.hostname === 'cloudflare-dns.com' &&
          url.searchParams.get('name') === '_acme-challenge.fixture.example'
        )
          return Response.json({
            Status: 0,
            Answer: (visible ? ['dcv-one', 'dcv-two'] : ['dcv-one']).map(
              (data) => ({
                name: '_acme-challenge.fixture.example',
                type: 16,
                TTL: 300,
                data: `"${data}"`,
              }),
            ),
          });
        if (url.hostname === 'api.cloudflare.com') {
          const provider = {
            id: 'provider-id',
            hostname: 'fixture.example',
            status: 'active',
            ssl,
          };
          if (request.method === 'PATCH') {
            patches++;
            expect(await request.json()).toEqual({
              ssl: {
                method: 'txt',
                type: 'dv',
                settings: { min_tls_version: '1.2' },
              },
            });
            if (ambiguous)
              throw Error('connection closed after provider accepted');
          }
          return Response.json({
            success: true,
            result: url.searchParams.has('hostname.exact')
              ? [provider]
              : provider,
          });
        }
        return fetcher(request);
      });
      const p = await h.plan(
        workspace,
        listing,
        'fixture.example',
        'fixture.example',
      );
      challenge = p.challenge;
      const activate = () =>
        h.activate(
          workspace,
          listing,
          'fixture.example',
          p.epoch,
          p.challenge,
          'published-fixture-revision',
        );
      expect((await activate()).status).toBe('pending-tls');
      expect(patches).toBe(0);
      visible = true;
      await Promise.all([activate(), activate()]);
      await activate();
      expect(patches).toBe(1);
      expect(bindingWrites).toHaveLength(0);
    },
  );
});
