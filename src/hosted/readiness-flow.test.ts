import { afterAll, beforeAll, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { verifySitemap } from '../agent-readiness/sitemap';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { qualifyWorkspaceTheme } from '../../scripts/workspace-theme-qualification.mjs';
import { qualifyPortfolioReadiness } from '../../scripts/readiness-browser-qualification.mjs';
import { resolve } from 'node:path';
import {
  checkGeneration,
  recordSale,
  startSaleSetup,
  trackDnsResponse,
} from './readiness-store';
import type { Observation } from './readiness-observation';
import { passwordHash, tokenHash } from './crypto';
import { recipientEmailHash } from './verified-recipient';
import type { SalesListing } from '../shared/sales-api';

const origin = 'https://catalog.example.com',
  domain = 'readiness.example.com',
  workspace = crypto.randomUUID(),
  base = '/w/' + workspace;
const secret = 'controlled-readiness-fixture-key-1234567890',
  pepper = 'synthetic-pepper'.repeat(4),
  token = 'd'.repeat(64),
  password = 'local-only-readiness-fixture';
const records = new Map<string, string[]>();
let holdMarket: (() => Promise<void>) | undefined;
let marketStatus = 200,
  dnsOutage = false,
  includeAbout = false;
let sitemap = false,
  block = false,
  unreachable = false;
async function transport(request: Request) {
  const url = new URL(request.url);
  if (url.hostname === 'cloudflare-dns.com') {
    const name = url.searchParams.get('name')!,
      type = url.searchParams.get('type');
    if (dnsOutage && name.startsWith('_for-sale.'))
      return new Response(null, { status: 503 });
    return Response.json({
      Status: 0,
      Answer:
        type === 'TXT'
          ? (records.get(name) ?? []).map((txt) => ({
              name: name + '.',
              type: 16,
              TTL: 180,
              data: JSON.stringify(txt),
            }))
          : type === 'A'
            ? [{ name, type: 1, data: '93.184.216.34' }]
            : [],
    });
  }
  if (url.hostname === 'www.afternic.com') {
    if (holdMarket) await holdMarket();
    return new Response('Domain listing', {
      status: marketStatus,
      headers: { 'Content-Type': 'text/html' },
    });
  }
  if (
    url.hostname === 'scan.domains.domains' &&
    url.pathname === '/api/readiness/sitemap'
  ) {
    const form = new URLSearchParams(await request.text());

    return Response.json(
      await verifySitemap(form.get('site')!, form.get('urls')!, (input, init) =>
        transport(new Request(input, init)),
      ),
    );
  }
  if (url.hostname === domain) {
    if (unreachable) return new Response('Unavailable', { status: 503 });
    if (url.pathname === '/')
      return new Response(
        '<html><body><p>' +
          'Public website information for people and search assistants. '.repeat(
            5,
          ) +
          '</p></body></html>',
        { headers: { 'Content-Type': 'text/html' } },
      );
    if (url.pathname === '/robots.txt')
      return new Response('User-agent: *\nDisallow: ' + (block ? '/' : ''), {
        headers: { 'Content-Type': 'text/plain' },
      });
    if (url.pathname === '/sitemap.xml' && sitemap)
      return new Response(
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://' +
          domain +
          '/</loc></url><url><loc>https://' +
          domain +
          (includeAbout ? '/about' : '/contact') +
          '</loc></url></urlset>',
        { headers: { 'Content-Type': 'application/xml' } },
      );
  }
  return new Response('Absent', { status: 404 });
}
let mf: Miniflare,
  control: D1Database,
  tenant: D1Database,
  gateway: Awaited<ReturnType<Miniflare['getWorker']>>;
const call = (path: string, init: RequestInit = {}, owner = true) =>
  mf.dispatchFetch(origin + path, {
    ...init,
    redirect: 'manual',
    headers: {
      ...(owner ? { Cookie: '__Host-dd_session=' + token } : {}),
      Origin: origin,
      ...init.headers,
    },
  });
const json = (path: string, body: unknown, method = 'POST') =>
  call(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
async function approved(path: string, body: unknown) {
  const proposal = await json(path, body);
  expect(proposal.status).toBe(428);
  const { transaction } = (await proposal.json()) as {
    transaction: { id: string };
  };
  await ok(
    json('/account/transactions/' + transaction.id + '/approve', {
      method: 'password',
      password,
    }),
  );
  return call(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Owner-Transaction': transaction.id,
    },
    body: JSON.stringify(body),
  });
}
const form = (
  goal: string,
  action: string,
  extra: Record<string, string> = {},
) =>
  call('/account/readiness/' + domain, {
    method: 'POST',
    body: new URLSearchParams({ goal, action, ...extra }),
  });
async function ok<T>(response: Promise<Response>): Promise<T> {
  const r = await response,
    text = await r.text();
  expect(r.status, text.slice(0, 400)).toBe(200);
  return JSON.parse(text);
}
let changeSalesEditing: (enabled: boolean) => Promise<void>;
beforeAll(async () => {
  const bundle = async (file: string) =>
    (
      await build({
        entryPoints: [file],
        bundle: true,
        write: false,
        platform: 'node',
        format: 'esm',
        external: ['cloudflare:*'],
        logLevel: 'silent',
      })
    ).outputFiles[0].text;
  const [g, t] = await Promise.all([
    bundle('src/hosted/gateway.ts'),
    bundle('src/hosted/tenant.ts'),
  ]);
  const common = {
    modules: true,
    compatibilityDate: '2026-10-08',
    compatibilityFlags: ['nodejs_compat'],
    outboundService: transport,
  };
  const options = (salesEditing: boolean) =>
    convertV4MiniflareOptions({
      cf: false,
      workers: [
        {
          ...common,
          name: 'gateway',
          script: g,
          d1Databases: { CONTROL_DB: 'control' },
          serviceBindings: { WORKSPACE_0: 'tenant' },
          bindings: {
            AUTH_PEPPER: pepper,
            CANONICAL_ORIGIN: origin,
            AGENT_CATALOG_ENABLED: 'true',
            READINESS_MONITORING_ENABLED: 'true',
            SALES_MAIL_ENABLED: 'true',
            SALES_DOMAIN_CONTROL_ENABLED: 'true',
            SALES_DOMAIN_CONTROL_WORKSPACES: JSON.stringify([workspace]),
            WORKSPACES: JSON.stringify([
              {
                id: workspace,
                binding: 'WORKSPACE_0',
                label: 'Readiness fixture',
              },
            ]),
            GATEWAY_KEYS: JSON.stringify({ [workspace]: secret }),
          },
        },
        {
          ...common,
          name: 'tenant',
          script: t,
          d1Databases: { DB: 'tenant' },
          durableObjects: {
            WORKSPACE_COORDINATOR: {
              className: 'WorkspaceCoordinator',
              useSQLite: true,
            },
          },
          serviceBindings: {
            DOMBOT_PUBLIC_DIRECTORY: 'gateway',
            ASSETS: async (req: Request) => {
              const path = new URL(req.url).pathname;
              const root = resolve(
                'node_modules/@domains-domains/dombot-engine/web',
              );
              const asset = path.startsWith('/assets/')
                ? resolve(root, '.' + path)
                : resolve(root, 'index.html');
              if (!asset.startsWith(root + '/'))
                return new Response(null, { status: 404 });
              try {
                return new Response(readFileSync(asset), {
                  headers: {
                    'Content-Type': asset.endsWith('.js')
                      ? 'text/javascript'
                      : asset.endsWith('.css')
                        ? 'text/css'
                        : 'text/html',
                  },
                });
              } catch {
                return new Response(null, { status: 404 });
              }
            },
          },
          bindings: {
            DOMBOT_AUTH: 'gateway',
            DOMBOT_WORKSPACE_ID: workspace,
            DOMBOT_GATEWAY_SECRET: secret,
            DOMBOT_SECRET: btoa('z'.repeat(32)),
            DOMBOT_PUBLIC_BASE_PATH: base,
            DOMBOT_SALES_ORIGIN: origin + base,
            DOMBOT_SALES_V1: salesEditing ? 'true' : 'false',
            SALES_INQUIRIES_ENABLED: 'true',
            SALES_PRIVACY_REVIEWED: 'true',
            SALES_MAIL_ENABLED: 'true',
            SALES_DNS_CONTROL_ENABLED: 'true',
            SALES_TURNSTILE_SITEKEY: 'synthetic',
            SALES_TURNSTILE_SECRET: 'synthetic',
          },
        },
      ],
    });
  mf = new Miniflare(options(true));
  changeSalesEditing = (enabled) => mf.setOptions(options(enabled));
  gateway = await mf.getWorker('gateway');
  control = (await mf.getD1Database(
    'CONTROL_DB',
    'gateway',
  )) as unknown as D1Database;
  tenant = (await mf.getD1Database('DB', 'tenant')) as unknown as D1Database;
  for (const [db, folder] of [
    [control, 'hosted/migrations'],
    [tenant, 'migrations'],
  ] as const) {
    for (const f of readdirSync(folder)
      .filter((f) => f.endsWith('.sql'))
      .sort())
      await db.exec(
        readFileSync(folder + '/' + f, 'utf8')
          .replace(/^--.*$/gm, '')
          .replace(/\n/g, ' '),
      );
  }
  const email = 'owner@fixture.invalid',
    now = Date.now();
  await control.batch([
    control
      .prepare('INSERT INTO workspaces(id,label) VALUES(?,?)')
      .bind(workspace, 'Fixture'),
    control
      .prepare(
        "INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES('owner',?,?,?,?)",
      )
      .bind(email, workspace, await passwordHash(password, pepper), now),
    control
      .prepare(
        "INSERT INTO sessions(token_hash,user_id,expires_at,authenticated_at,auth_method) VALUES(?,'owner',?,?,'password')",
      )
      .bind(await tokenHash(token), now + 86400000, now),
    control
      .prepare(
        'INSERT INTO sales_verified_recipients(workspace_id,email_hash,verified_at) VALUES(?,?,?)',
      )
      .bind(
        workspace,
        recipientEmailHash({ AUTH_PEPPER: pepper } as HostedEnv, email),
        now,
      ),
  ]);
  await ok(
    json(base + '/api/importDomains', {
      args: [[{ line: 1, domain }], { importId: 'controlled-readiness' }],
    }),
  );
}, 60000);
afterAll(async () => mf?.dispose());
it('allows portfolio readiness without granting Sales writes', async () => {
  await changeSalesEditing(false);
  try {
    const status = await call(base + '/auth/status');
    expect(status.headers.get('X-Domains-Readiness')).toBe('enabled');
    expect(await status.json()).toMatchObject({
      mode: 'gateway',
      sales: false,
    });
    const choice = await form('sale', 'start');
    expect(choice.status).toBe(200);
    const html = await choice.text();
    expect(html).toContain('Sales editing is disabled for this portfolio.');
    expect(html).not.toContain('Prepare a private Sales draft');
    expect(
      (await json(base + '/sales/listings', { domains: [domain] })).status,
    ).toBe(403);
    if (process.env.DOMBOT_UI_QA_TOOLS)
      await qualifyPortfolioReadiness({
        origin,
        domain,
        workspace,
        token,
        salesEditing: false,
        request: (path: string, init: RequestInit) =>
          mf.dispatchFetch(origin + path, { ...init, redirect: 'manual' }),
      });
    const website = await form('website', 'start');
    expect(website.status).toBe(200);
    expect(await website.text()).toContain('HTML text excerpt');
  } finally {
    await changeSalesEditing(true);
    gateway = await mf.getWorker('gateway');
    control = (await mf.getD1Database(
      'CONTROL_DB',
      'gateway',
    )) as unknown as D1Database;
    tenant = (await mf.getD1Database('DB', 'tenant')) as unknown as D1Database;
  }
}, 60000);
it.runIf(process.env.DOMBOT_UI_QA_TOOLS)(
  'keeps the core appearance when navigating to a signed-in gateway page and back',
  async () => {
    await qualifyWorkspaceTheme({
      origin,
      workspace,
      token,
      request: (path: string, init: RequestInit) =>
        mf.dispatchFetch(origin + path, { ...init, redirect: 'manual' }),
    });
  },
  60000,
);
it.runIf(process.env.DOMBOT_UI_QA_TOOLS)(
  'opens readiness from the packaged desktop row and mobile card',
  async () => {
    await qualifyPortfolioReadiness({
      origin,
      domain,
      workspace,
      token,
      request: (path: string, init: RequestInit) =>
        mf.dispatchFetch(origin + path, { ...init, redirect: 'manual' }),
    });
  },
  60000,
);
it('takes an imported private domain through review, public buyer handoff, resolver readback, monitoring and withdrawal', async () => {
  const path = '/account/readiness/' + domain;
  expect((await call(path, {}, false)).status).toBe(401);
  expect(await (await call(path)).text()).toContain(
    'Check website readability',
  );
  expect(await (await form('sale', 'start')).text()).toContain(
    'Prepare a private Sales draft',
  );
  const {
    items: [draft],
  } = await ok<{ items: SalesListing[] }>(
    json(base + '/sales/listings', { domains: [domain] }),
  );
  const editor = base + '/sales/listings/' + draft.draft.id;
  await control.prepare('UPDATE sessions SET authenticated_at=0').run();
  expect((await call(editor + '/for-sale-dns')).status).toBe(200);
  expect(
    (await json(editor + '/for-sale-dns', { token: 'a'.repeat(43) })).status,
  ).toBe(428);
  await control
    .prepare('UPDATE sessions SET authenticated_at=?')
    .bind(Date.now())
    .run();
  expect(
    (await approved(editor + '/for-sale-dns', { token: 'a'.repeat(43) }))
      .status,
  ).toBe(200);
  expect((await call('/api/agent/listings/' + domain, {}, false)).status).toBe(
    404,
  );
  const proof = await ok<{ proof: { name: string; value: string } }>(
    json(base + '/sales/domain-control/plan', { listingId: draft.draft.id }),
  );
  records.set(proof.proof.name, [proof.proof.value]);
  await ok(
    json(base + '/sales/domain-control/check', { listingId: draft.draft.id }),
  );
  const review = await ok<{ id: string }>(
    json(base + '/sales/reviews', {
      items: [{ id: draft.draft.id, revision: draft.revision }],
    }),
  );
  await ok(approved(base + '/sales/publications', { reviewId: review.id }));
  const preview = await (await call(path + '?goal=sale&preview=1')).text();
  expect(preview).toContain('Price on request');
  expect(preview).toContain(
    'The buyer route works. Add the for-sale TXT link.',
  );
  const api = await ok<{ revision: string; urls: { listing: string } }>(
    call('/api/agent/listings/' + domain, {}, false),
  );
  expect(api.urls.listing).toBe(origin + '/' + domain);
  const mcp = await ok<{ result: { content: { text: string }[] } }>(
    call(
      '/mcp/catalog',
      {
        method: 'POST',
        headers: {
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'domain_price', arguments: { domain } },
        }),
      },
      false,
    ),
  );
  expect(JSON.parse(mcp.result.content[0].text)).toMatchObject({
    revision: api.revision,
    askingPrice: null,
  });
  expect((await form('sale', 'dns')).status).toBe(303);
  const dns = await ok<{
    state: string;
    record: { name: string; value: string };
    plan?: unknown;
  }>(call(editor + '/for-sale-dns'));
  expect(dns.state).toBe('missing');
  expect(dns.plan).toBeUndefined();
  records.set(dns.record.name, [dns.record.value]);
  const verified = await (await call(path + '?goal=sale')).text();
  expect(verified).toContain('Monitor for changes');
  const generationFrom = (html: string) =>
    html.match(/name="generation" value="([a-f0-9-]+)"/)![1];
  const generation = generationFrom(verified);
  const fingerprint = verified.match(
    /name="fingerprint" value="([a-f0-9]+)"/,
  )![1];
  expect(
    (await form('sale', 'monitor', { fingerprint, generation, digest: 'on' }))
      .status,
  ).toBe(303);
  const tick = async () => {
    await control
      .prepare('UPDATE readiness_monitors SET next_check_at=0')
      .run();
    await gateway.scheduled({ cron: '*/2 * * * *' });
  };
  dnsOutage = true;
  await tick();
  dnsOutage = false;
  await tick();
  expect(
    await control
      .prepare('SELECT notice FROM readiness_monitors')
      .first('notice'),
  ).toBeNull();
  records.set(dns.record.name, [
    'v=FORSALE1;furi=https://elsewhere.example.com/',
  ]);
  await tick();
  expect(
    await control
      .prepare('SELECT notice FROM readiness_monitors')
      .first('notice'),
  ).toBeNull();
  await tick();
  expect(await (await call('/account/readiness/digest')).text()).toContain(
    'Review the existing DNS',
  );
  records.set(dns.record.name, [dns.record.value]);
  await tick();
  expect(
    await control
      .prepare('SELECT notice FROM readiness_monitors')
      .first('notice'),
  ).toBeNull();
  expect((await form('sale', 'stop')).status).toBe(303);
  expect(
    await control
      .prepare('SELECT COUNT(*) AS n FROM readiness_monitors')
      .first('n'),
  ).toBe(0);
  expect(
    await tenant.prepare('SELECT COUNT(*) AS n FROM sales_leads').first('n'),
  ).toBe(0);
  const milestones = await control
    .prepare(
      'SELECT path,verified_at FROM readiness_milestones WHERE verified_at IS NOT NULL',
    )
    .all();
  await control
    .prepare(
      "UPDATE readiness_milestones SET started_at=started_at-691200000,verified_at=started_at-691200000+900 WHERE path='sale'",
    )
    .run();
  expect(
    await control.prepare('SELECT * FROM readiness_handoff_metrics').first(),
  ).toMatchObject({
    portfolios_started: 1,
    portfolios_verified: 1,
    seven_day_completion: 1,
    median_elapsed_ms: 900,
  });
  expect(
    await control
      .prepare(
        "SELECT completion FROM readiness_fix_metrics WHERE setup_path='dns-manual'",
      )
      .first('completion'),
  ).toBe(1);
  expect(milestones.results.map((x) => x.path)).toEqual(
    expect.arrayContaining(['sale', 'dns-manual']),
  );
  expect(
    (await form('sale', 'monitor', { fingerprint, generation })).status,
  ).toBe(409);
  const currentGeneration = generationFrom(
    await (await call(path + '?goal=sale')).text(),
  );
  expect(
    (
      await form('sale', 'monitor', {
        fingerprint,
        generation: currentGeneration,
      })
    ).status,
  ).toBe(303);
  const saved = await ok<SalesListing>(call(editor));
  const published = saved.published!,
    fixed = {
      ...published,
      mode: 'buy-now',
      publicPrice: { currency: 'USD', amount: '4200.55' },
      destination: {
        provider: 'Afternic',
        url: 'https://www.afternic.com/domain/' + domain,
        check: 'manual',
        checkedAt: Date.now(),
      },
    };
  const setTerms = (value: unknown) =>
    tenant
      .prepare('UPDATE published_sales SET payload=? WHERE id=?')
      .bind(JSON.stringify(value), saved.draft.id)
      .run();
  await setTerms(fixed);
  const ownerPreview = () =>
    call(path + '?goal=sale&preview=1').then((r) => r.text());
  expect(await ownerPreview()).toContain('USD 4200.55');
  records.set(dns.record.name, [dns.record.value, 'v=FORSALE1;fval=USD100']);
  const mismatch = await ownerPreview();
  expect(mismatch).toContain('USD 100');
  expect(mismatch).toContain('Review existing DNS');
  records.set(dns.record.name, [dns.record.value]);
  expect(
    await ok(call('/api/agent/listings/' + domain, {}, false)),
  ).toMatchObject({
    askingPrice: fixed.publicPrice,
    route: { type: 'provider-handoff' },
  });
  marketStatus = 403;
  expect(await ownerPreview()).toContain('buyer route could not be verified');
  marketStatus = 404;
  expect(await ownerPreview()).toContain('needs a working buyer action');
  await tick();
  await tick();
  expect(
    await control
      .prepare('SELECT notice FROM readiness_monitors')
      .first('notice'),
  ).toBe('route');
  marketStatus = 200;
  await setTerms({ ...fixed, publishedAt: Date.now() - 31 * 86400000 });
  expect(await ownerPreview()).toContain('Price needs reconfirmation');
  // A new resolver window allows the next due batch to inspect the expired price.
  await control.exec('DELETE FROM rate_limits');
  await tick();
  await tick();
  expect(
    await control
      .prepare('SELECT notice FROM readiness_monitors')
      .first('notice'),
  ).toBe('terms');
  await setTerms({ ...fixed, sourceValidUntil: Date.now() - 100 });
  await tick();
  await tick();
  expect(
    await control
      .prepare('SELECT notice FROM readiness_monitors')
      .first('notice'),
  ).toBe('terms');
  await setTerms(fixed);
  let entered!: () => void, release!: () => void;
  const reached = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  holdMarket = () => {
    entered();
    return paused;
  };
  const checking = call(path + '?goal=sale');
  try {
    await reached;
    await ok(json(editor + '/unpublish', { revision: saved.revision }));
  } finally {
    release();
    holdMarket = undefined;
  }
  expect((await checking).status).toBe(409);
  expect(
    await control
      .prepare("SELECT COUNT(*) AS n FROM readiness_results WHERE goal='sale'")
      .first('n'),
  ).toBe(0);
  await tick();
  expect(
    await control
      .prepare('SELECT COUNT(*) AS n FROM readiness_monitors')
      .first('n'),
  ).toBe(0);
  expect((await call('/api/agent/listings/' + domain, {}, false)).status).toBe(
    404,
  );
}, 90000);
it('preserves an inconclusive first setup and excludes a portfolio already verified on entry', async () => {
  const at = Date.now() - 10000;
  for (const verifiedAtEntry of [false, true]) {
    const w = crypto.randomUUID();
    await control
      .prepare("INSERT INTO workspaces(id,label) VALUES(?,'Cohort fixture')")
      .bind(w)
      .run();
    const generation = await checkGeneration(control, [w, domain, 'sale']);
    const entry = await startSaleSetup(control, w, at);
    const obs: Observation = {
      goal: 'sale',
      checkedAt: at + 1000,
      outcome: verifiedAtEntry ? 'verified' : 'unknown',
      fingerprint: 'test',
      routeType: 'broker-brief',
      revision: null,
      websiteCheck: null,
      dnsState: null,
    };
    await recordSale(
      { CONTROL_DB: control } as HostedEnv,
      w,
      domain,
      obs,
      null,
      entry,
      false,
      generation!,
    );
    expect(await startSaleSetup(control, w, at + 2000)).toBeNull();
    await recordSale(
      { CONTROL_DB: control } as HostedEnv,
      w,
      domain,
      { ...obs, outcome: 'verified', checkedAt: at + 3000 },
      null,
      null,
      false,
      generation!,
    );
    expect(
      await control
        .prepare(
          'SELECT path,started_at,verified_at FROM readiness_milestones WHERE workspace_id=?',
        )
        .bind(w)
        .first(),
    ).toMatchObject({
      path: verifiedAtEntry ? 'verified-before-start' : 'sale',
      started_at: at,
      verified_at: verifiedAtEntry ? null : at + 3000,
    });
  }
});
it('rechecks the recommended sitemap fix and respects an intentional crawler restriction', async () => {
  const path = '/account/readiness/' + domain + '?goal=website';
  const first = await (await form('website', 'start')).text();
  expect(first).toContain('Page discovery');
  expect(first).toContain('Open setup guide');
  expect(first).toContain('View this domain in inventory');
  expect(first).toContain('HTML text excerpt');
  expect(
    (await form('website', 'fix', { check: 'discovery' })).headers.get(
      'location',
    ),
  ).toContain('task=discovery');
  sitemap = true;
  const verify = () =>
    call('/account/setup/agent-ready/sitemap/verify', {
      method: 'POST',
      body: new URLSearchParams({
        site: 'https://' + domain,
        urls: 'https://' + domain + '/about',
      }),
    });
  expect(
    (await (await verify()).text()).match(/data-result="([^"]+)"/)?.[1],
  ).toBe('incomplete');
  expect(await (await call(path)).text()).toContain(
    'Missing from the live sitemap',
  );
  includeAbout = true;
  expect(await (await verify()).text()).toContain('Sitemap verified');
  block = true;
  expect(await (await call(path)).text()).toContain(
    'Keep my crawler restriction',
  );
  expect(await (await form('website', 'keep')).text()).toContain(
    'Website readability and discovery verified',
  );
  expect(
    await control
      .prepare(
        "SELECT verified_at FROM readiness_milestones WHERE path='website-discovery'",
      )
      .first('verified_at'),
  ).toEqual(expect.any(Number));
  unreachable = true;
  expect(await (await call(path)).text()).not.toContain(
    'Website readability and discovery verified',
  );
}, 45000);

it('separates unchecked, observed DNS and scored website checks in the owner dashboard', async () => {
  const target = 'table-check.example.com';
  const dashboard = '/account/readiness/inventory';
  expect((await call(dashboard, {}, false)).status).toBe(401);
  await ok(
    json(base + '/api/importDomains', {
      args: [[{ line: 1, domain: target }], { importId: 'dashboard-sample' }],
    }),
  );
  const lookup = () =>
    ok<import('../shared/portfolio-checks').PortfolioCheckPage>(
      call(dashboard),
    );
  const run = (kind: 'website' | 'sale') =>
    call('/account/readiness/' + target, {
      method: 'POST',
      body: new URLSearchParams({
        goal: kind,
        action: kind === 'website' ? 'table-check' : 'table-dns',
      }),
    });
  expect(
    (await lookup()).items.find((r) => r.domain === target),
  ).toBeUndefined();
  expect((await run('sale')).status).toBe(200);
  expect((await lookup()).items.find((r) => r.domain === target)).toMatchObject(
    { website: null, dns: { outcome: 'missing' } },
  );
  expect((await run('website')).status).toBe(200);
  const saved = (await lookup()).items.find((r) => r.domain === target)!;
  expect(saved.website?.total).toBe(4);
  expect(saved.website?.passed).toEqual(expect.any(Number));
  await control
    .prepare(
      "UPDATE readiness_results SET fingerprint='new-observation' WHERE workspace_id=? AND domain=? AND goal='website'",
    )
    .bind(workspace, target)
    .run();
  expect(
    (await lookup()).items.find((r) => r.domain === target)?.website?.passed,
  ).toBeNull();
  const listingId = crypto.randomUUID(),
    revision = crypto.randomUUID();
  await control
    .prepare(
      "INSERT INTO public_domain_routes(domain,workspace_id,listing_id,generation,revision,state,updated_at) VALUES(?,?,?,1,?,'active',?)",
    )
    .bind(target, workspace, listingId, revision, Date.now())
    .run();
  await trackDnsResponse(
    {
      CONTROL_DB: control,
      AGENT_CATALOG_ENABLED: 'true',
      CANONICAL_ORIGIN: origin,
    } as HostedEnv,
    workspace,
    Response.json({
      state: 'verified',
      record: { domain: target },
      listingRevision: revision,
      evidence: {
        domain: target,
        checkedAt: new Date(Date.now() + 5).toISOString(),
      },
    }),
  );
  expect(
    (await lookup()).items.find((r) => r.domain === target)?.dns?.outcome,
  ).toBe('verified');
  await control
    .prepare('UPDATE public_domain_routes SET revision=? WHERE domain=?')
    .bind(crypto.randomUUID(), target)
    .run();
  expect(
    (await lookup()).items.find((r) => r.domain === target)?.dns,
  ).toBeNull();
  const other = crypto.randomUUID();
  await control
    .prepare("INSERT INTO workspaces(id,label) VALUES(?,'Other')")
    .bind(other)
    .run();
  await control
    .prepare(
      "INSERT INTO portfolio_check_evidence(workspace_id,domain,kind,checked_at,dns_status) VALUES(?,'foreign.example','dns',1,'published')",
    )
    .bind(other)
    .run();
  expect(
    (await lookup()).items.some((r) => r.domain === 'foreign.example'),
  ).toBe(false);
  const names = Array.from(
    { length: 205 },
    (_, i) => 'batch-' + String(i).padStart(3, '0') + '.example',
  );
  await control
    .prepare(
      "INSERT INTO portfolio_check_evidence(workspace_id,domain,kind,checked_at,dns_status) SELECT ?,value,'dns',1,'published' FROM json_each(?)",
    )
    .bind(workspace, JSON.stringify(names))
    .run();
  const first = await lookup();
  expect(first.items).toHaveLength(200);
  const second = await ok<
    import('../shared/portfolio-checks').PortfolioCheckPage
  >(call(dashboard + '?after=' + first.next));
  expect(
    [...first.items, ...second.items]
      .filter((r) => r.domain.startsWith('batch-'))
      .map((r) => r.domain),
  ).toEqual(names);
  expect(second.next).toBeNull();
  expect(
    (
      await call('/account/readiness/never-in-portfolio.example', {
        method: 'POST',
        body: new URLSearchParams({ goal: 'sale', action: 'table-dns' }),
      })
    ).status,
  ).toBe(404);
});

it.runIf(process.env.DOMBOT_UI_QA_TOOLS)(
  'filters saved observations beyond the first portfolio page without probing other holdings',
  async () => {
    const target = 'zzz-filter-sample.example';
    const names = [
      ...Array.from(
        { length: 52 },
        (_, i) => 'qa-' + String(i).padStart(2, '0') + '.example',
      ),
      target,
    ];
    await ok(
      json(base + '/api/importDomains', {
        args: [
          names.map((domain, i) => ({ line: i + 1, domain })),
          { importId: 'dashboard-filter-qa' },
        ],
      }),
    );
    const at = Date.now();
    await control.batch([
      control
        .prepare(
          "INSERT INTO readiness_results(workspace_id,domain,goal,outcome,checked_at,fingerprint) VALUES(?,?,'website','website-fix',?,'sample')",
        )
        .bind(workspace, target, at),
      control
        .prepare(
          "INSERT INTO portfolio_check_evidence(workspace_id,domain,kind,checked_at,fingerprint,passed,total) VALUES(?,?,'website',?,'sample',2,4)",
        )
        .bind(workspace, target, at),
      control
        .prepare(
          "INSERT INTO portfolio_check_evidence(workspace_id,domain,kind,checked_at,dns_status) VALUES(?,?,'dns',?,'invalid')",
        )
        .bind(workspace, target, at),
    ]);
    unreachable = false;
    sitemap = false;
    block = false;
    await qualifyPortfolioReadiness({
      origin,
      domain,
      workspace,
      token,
      dashboardOnly: true,
      request: (path: string, init: RequestInit) =>
        mf.dispatchFetch(origin + path, { ...init, redirect: 'manual' }),
    });
  },
  60000,
);
