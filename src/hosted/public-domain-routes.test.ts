import { claimHostname } from './hostname-claims';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  launchReferralBrowser,
  runReferralQualification,
} from '../../scripts/referral-browser-qualification.mjs';
import { Accounts } from './accounts';
import { recipientEmailHash } from './verified-recipient';
import { tokenHash } from './crypto';
import { ownerReferralActivity, saveReferralConsent } from './agent-referrals';
import { agentListingSchema } from './agent-openapi';
import { refreshAgentCatalog } from './agent-catalog';
import { agentOwnerPage } from './agent-views';
import type { SaleDraft } from '../shared/hosted-sales';
import {
  backfillDomainRoutes,
  PublicDomainDirectory,
} from './public-domain-directory';
import {
  beforeAll,
  beforeEach,
  afterAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { build } from 'esbuild';
import { readFileSync, readdirSync } from 'node:fs';
import { publicDomainRequest } from './public-domain-routes';
import readiness from '../agent-readiness/worker';
import { brandFontPath } from '../shared/brand-font';
import { createPublicSalesRoutes } from '../worker/public-sales';
import landerEdge from './lander-edge';
import { publicAddressRequest } from './portfolio-addresses';
import gateway from './gateway';
import {
  verifyGatewayRequest,
  PROOF_HEADER,
  signGatewayRequest,
} from '../shared/gateway-proof';
import { SalesStore, readPublicSale } from '../worker/sales-store';
import { SalesInquiryStore } from '../worker/sales-inquiry-store';
import { emptySale } from '../shared/hosted-sales';
import { sealPlatformKey } from './platform-keys';

const ids = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333',
];
const keys = ids.map((id) => `synthetic-public-domain-key-${id}`);
const origin = 'https://localhost';
const partnerFixture = {
  AGENT_REFERRAL_PARTNER_ID: 'test-partner',
  AGENT_REFERRAL_PARTNER_NAME: 'Synthetic partner',
  AGENT_REFERRAL_PARTNER_TOKEN: 'fixture-bearer-credential'.repeat(2),
  AGENT_REFERRAL_SIGNING_KEY: 'fixture-independent-signing-key'.repeat(2),
};
let mf: Miniflare;
let control: D1Database;
let dbs: D1Database[];
let env: HostedEnv;
const calls = vi.fn();
let broken = -1;
let syntheticIntake: ((request: Request) => Promise<Response>) | null = null;
const observation = () => ({
  available: true,
  reason: null,
  price: null,
  ownershipFingerprint: 'synthetic-control',
  controlExpiresAt: Date.now() + 86400000,
});
async function publish(
  index = 0,
  domain = 'working.io',
  values: Partial<SaleDraft> = {},
) {
  const store = await SalesStore.from({
    DB: dbs[index],
    DOMBOT_SECRET: btoa('x'.repeat(32)),
  });
  const draft = {
    ...emptySale(domain, 'synthetic'),
    priceSource: null,
    ...values,
  };
  const revision = await store.save(draft, null);
  const review = await store.prepare([{ id: draft.id, revision }], observation);
  try {
    await new PublicDomainDirectory(control).reserve(ids[index], {
      domain,
      listing: draft.id,
      revision: review.items[0].after.revision,
    });
  } catch {
    /* Conflict manifest is exercised below. */
  }
  await store.publish(review.id, observation);
  return draft.id;
}
function request(path = '/working.io', method = 'GET', requestHeaders = {}) {
  return new Request(origin + path, {
    method,
    headers: requestHeaders,
    ...(method === 'POST' ? { body: 'synthetic inquiry' } : {}),
  });
}
const route = async (
  path?: string,
  method?: string,
  headers?: Record<string, string>,
) => (await publicDomainRequest(request(path, method, headers), env))!;

beforeAll(async () => {
  const script = (
    await build({
      entryPoints: ['src/hosted/tenant.ts'],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'esm',
      external: ['cloudflare:*'],
      logLevel: 'silent',
    })
  ).outputFiles[0].text;
  const referralGateway = (
    await build({
      entryPoints: ['src/hosted/gateway.ts'],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'esm',
      external: ['cloudflare:*'],
      logLevel: 'silent',
    })
  ).outputFiles[0].text;
  mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      workers: [
        {
          name: 'control',
          modules: true,
          script: 'export default {fetch(){return new Response("ok")}}',
          d1Databases: { CONTROL_DB: 'control' },
        },
        {
          name: 'referral-browser-gateway',
          modules: true,
          script: referralGateway,
          compatibilityDate: '2026-10-08',
          compatibilityFlags: ['nodejs_compat'],
          d1Databases: { CONTROL_DB: 'control' },
          serviceBindings: { WORKSPACE_2: 'tenant2' },
          bindings: {
            ...partnerFixture,
            AGENT_CATALOG_ENABLED: 'true',
            SALES_MAIL_ENABLED: 'true',
            CANONICAL_ORIGIN: origin,
            AUTH_PEPPER: 'synthetic-pepper'.repeat(4),
            WORKSPACES: JSON.stringify([
              {
                id: ids[2],
                binding: 'WORKSPACE_2',
                label: 'Synthetic account',
              },
            ]),
            GATEWAY_KEYS: JSON.stringify({ [ids[2]]: keys[2] }),
          },
        },
        ...ids.map((id, i) => ({
          name: `tenant${i}`,
          modules: true,
          script,
          compatibilityDate: '2026-10-08',
          compatibilityFlags: ['nodejs_compat'],
          d1Databases: { DB: `tenant${i}` },
          durableObjects: {
            WORKSPACE_COORDINATOR: {
              className: 'WorkspaceCoordinator',
              useSQLite: true,
            },
          },
          outboundService: (req) =>
            new URL(req.url).hostname === 'challenges.cloudflare.com'
              ? Response.json({
                  success: true,
                  hostname: 'localhost',
                  action: 'sales-inquiry',
                })
              : new Response('External calls are unavailable in this fixture', {
                  status: 503,
                }),
          serviceBindings: {
            ASSETS: async (req) => {
              const pathname = new URL(req.url).pathname;
              const root = resolve(
                'node_modules/@domains-domains/dombot-engine/web',
              );
              const file = pathname.startsWith('/assets/')
                ? join(root, pathname)
                : join(root, 'index.html');
              if (!file.startsWith(root + '/'))
                return new Response(null, { status: 404 });
              const content = await readFile(file).catch(() => null);
              return content
                ? new Response(content, {
                    headers: {
                      'Content-Type': file.endsWith('.js')
                        ? 'text/javascript'
                        : file.endsWith('.css')
                          ? 'text/css'
                          : 'text/html',
                    },
                  })
                : new Response(null, { status: 404 });
            },
          },
          bindings: {
            DOMBOT_AUTH: 'gateway',
            DOMBOT_WORKSPACE_ID: id,
            DOMBOT_GATEWAY_SECRET: keys[i],
            DOMBOT_PUBLIC_BASE_PATH: `/w/${id}`,
            DOMBOT_SALES_ORIGIN: `${origin}/w/${id}`,
            DOMBOT_SALES_V1: 'true',
            SALES_INQUIRIES_ENABLED: 'true',
            SALES_PRIVACY_REVIEWED: 'true',
            SALES_TURNSTILE_SITEKEY: 'synthetic-site-key',
            ...(i === 2
              ? {
                  SALES_TURNSTILE_SECRET: 'synthetic-never-send',
                  SALES_MAIL_ENABLED: 'true',
                }
              : {}),
            // The first tenant exercises public reads without a root secret.
            ...(i === 0 ? {} : { DOMBOT_SECRET: btoa('x'.repeat(32)) }),
          },
        })),
      ],
    }),
  );
  control = (await mf.getD1Database(
    'CONTROL_DB',
    'control',
  )) as unknown as D1Database;
  dbs = await Promise.all(
    ids.map(
      async (_, i) =>
        (await mf.getD1Database('DB', `tenant${i}`)) as unknown as D1Database,
    ),
  );
  for (const file of readdirSync('hosted/migrations').sort())
    await control.exec(
      readFileSync('hosted/migrations/' + file, 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
  for (const db of dbs)
    for (const file of readdirSync('migrations')
      .filter((name) => name.endsWith('.sql'))
      .sort())
      await db.exec(
        readFileSync('migrations/' + file, 'utf8')
          .replace(/^--.*$/gm, '')
          .replace(/\n/g, ' '),
      );
  const services = await Promise.all(
    ids.map((_, i) => mf.getWorker(`tenant${i}`)),
  );
  env = {
    CONTROL_DB: control,
    CANONICAL_ORIGIN: origin,
    AUTH_PEPPER: 'synthetic-pepper'.repeat(4),
    WORKSPACES: JSON.stringify(
      ids.map((id, i) => ({
        id,
        binding: `WORKSPACE_${i}`,
        label: 'Synthetic account',
      })),
    ),
    GATEWAY_KEYS: JSON.stringify(
      Object.fromEntries(ids.map((id, i) => [id, keys[i]])),
    ),
    ...Object.fromEntries(
      services.map((service, i) => [
        `WORKSPACE_${i}`,
        {
          fetch: async (req: Request) => {
            calls(i, req.clone());
            if (broken === i)
              return new Response('Synthetic reader failure', { status: 503 });
            const proof = await verifyGatewayRequest(keys[i], ids[i], req);
            expect(proof?.owner).toBeNull();
            expect(req.headers.get('cookie')).toBeNull();
            expect(req.headers.get('authorization')).toBeNull();
            if (new URL(req.url).pathname.startsWith('/platform-internal/'))
              expect(proof?.sales).toBeUndefined();
            else expect(proof?.sales?.purpose).toBe('sales-public');
            if (
              syntheticIntake &&
              new URL(req.url).pathname === '/d/working.io/inquiries'
            )
              return syntheticIntake(req);
            return service.fetch(req);
          },
        },
      ]),
    ),
  } as HostedEnv;
}, 30000);
afterAll(async () => mf?.dispose());
beforeEach(async () => {
  delete env.AGENT_CATALOG_ENABLED;
  delete env.AGENT_HELP_SEARCH_ENABLED;
  delete env.AGENT_HELP_SEARCH;
  delete env.AGENT_REFERRAL_PARTNER_ID;
  delete env.AGENT_REFERRAL_PARTNER_NAME;
  delete env.AGENT_REFERRAL_PARTNER_TOKEN;
  delete env.AGENT_REFERRAL_SIGNING_KEY;
  syntheticIntake = null;
  delete env.PUBLIC_DOMAIN_DIRECTORY_READY;
  delete env.PUBLIC_LISTING_NOINDEX_DOMAINS;
  broken = -1;
  delete env.PLATFORM_ENABLED;
  delete env.DISPATCHER;
  calls.mockClear();
  await control.exec(
    'DELETE FROM public_hostname_claims; DELETE FROM sales_hostnames; DELETE FROM agent_referral_receipts; DELETE FROM agent_referral_optins; DELETE FROM agent_catalog_events; DELETE FROM agent_catalog_search; DELETE FROM agent_catalog_index; DELETE FROM public_domain_route_transfers; DELETE FROM public_domain_route_conflicts; DELETE FROM public_domain_route_backfill; DELETE FROM public_domain_routes; DELETE FROM sales_domain_controls; DELETE FROM closure_requests; DELETE FROM users; DELETE FROM platform_workspaces; DELETE FROM rate_limits; DELETE FROM workspaces;',
  );
  for (const id of ids)
    await control
      .prepare('INSERT INTO workspaces(id,label) VALUES(?,?)')
      .bind(id, 'Synthetic')
      .run();
  for (const db of dbs)
    await db.exec(
      'DELETE FROM sales_host_bindings; DELETE FROM sales_events; DELETE FROM sales_journey_receipts; DELETE FROM sales_journey_daily; DELETE FROM sales_reviews; DELETE FROM sales_leads; DELETE FROM published_sales; DELETE FROM sale_drafts;',
    );
});

describe('canonical public domain routing', () => {
  it('serves the clean URL anonymously through the gateway with canonical metadata and a clean inquiry action', async () => {
    await publish();
    const response = await gateway.fetch(
      request('/working.io', 'GET', {
        Cookie: 'private=session',
        Authorization: 'Bearer private',
        [PROOF_HEADER]: 'forged',
      }),
      env,
    );
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(`rel="canonical" href="${origin}/working.io"`);
    expect(html).toContain(
      '<title>working.io · Domain listing · domains.domains</title>',
    );
    expect(html).toContain('<meta name="description"');
    expect(html).toContain('action="/working.io/inquiries"');
    expect(html).toContain(
      'href="#listing-action"><span class="listing-action-shortcut-label">Ask about this domain',
    );
    expect(html).toContain('id="listing-action" tabindex="-1"');
    expect(html).toContain('<p class="price">Request price</p>');
    expect(html).toContain('href="https://domains.domains/source"');
    expect(html).not.toContain('github.com/aoxborrow/dombot');
    expect(response.headers.get('X-Robots-Tag')).toBeNull();
    expect(html).not.toContain('/w/');
    expect(response.headers.get('Cache-Control')).toBe(
      'no-store, no-transform',
    );
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(calls).toHaveBeenCalledTimes(2);
  });
  it('keeps configured qualification listings out of search', async () => {
    await publish();
    const result = await gateway.fetch(request(), {
      ...env,
      PUBLIC_LISTING_NOINDEX_DOMAINS: 'example.com, Working.IO ',
    });
    expect(result.status).toBe(200);
    expect(result.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('serves the same publication again after an expired control observation is refreshed', async () => {
    await publish();
    expect((await route()).status).toBe(200);
    const directory = new PublicDomainDirectory(control);
    const active = (await directory.get('working.io'))!;
    expect(active.state).toBe('active');

    await dbs[0].exec('UPDATE sale_drafts SET control_expires_at=1');
    expect((await route()).status).toBe(404);
    expect(await directory.get('working.io')).toEqual(active);

    await dbs[0]
      .prepare('UPDATE sale_drafts SET control_expires_at=?')
      .bind(Date.now() + 60_000)
      .run();
    expect((await route()).status).toBe(200);
    const recovered = (await directory.get('working.io'))!;
    expect(recovered.generation).toBe(active.generation);
    expect(recovered.revision).toBe(active.revision);
  });

  it('preserves only unmapped legacy paths during an explicit release bridge', async () => {
    env.PUBLIC_DOMAIN_DIRECTORY_READY = 'false';
    const legacy = `/w/${ids[0]}/d/working.io`;
    expect(await publicDomainRequest(request(legacy), env)).toBeNull();
    expect((await route('/working.io')).status).toBe(404);
    env.PUBLIC_DOMAIN_DIRECTORY_READY = 'true';
    expect((await route(legacy)).status).toBe(404);
    delete env.PUBLIC_DOMAIN_DIRECTORY_READY;
    expect((await route(legacy)).status).toBe(404);
    await publish();
    env.PUBLIC_DOMAIN_DIRECTORY_READY = 'false';
    expect((await route(legacy)).status).toBe(308);
    const directory = new PublicDomainDirectory(control),
      record = (await directory.get('working.io'))!;
    await directory.withdraw(record);
    expect((await route(legacy)).status).toBe(404);
  });
  it('permanently redirects legacy and normalized addresses while retaining query parameters', async () => {
    await publish();
    for (const path of [
      `/w/${ids[0]}/d/working.io?ref=share`,
      '/Working.IO./?ref=share',
    ]) {
      const response = await route(path);
      expect(response.status).toBe(308);
      expect(response.headers.get('Location')).toBe('/working.io?ref=share');
    }
    expect((await route(`/w/${ids[1]}/d/working.io`)).status).toBe(404);
    const head = await route('/working.io', 'HEAD');
    expect(head.status).toBe(200);
    expect(head.headers.get('X-Robots-Tag')).toBeNull();
    expect(await head.text()).toBe('');
    const handoff = await route('/working.io/provider');
    expect(handoff.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });
  it('does not publish drafts or serve withdrawn, paused, expired or ownership-lost listings', async () => {
    expect((await route()).status).toBe(404);
    await publish();
    await dbs[0].exec("UPDATE sale_drafts SET availability='paused'");
    const paused = await route();
    expect(paused.status).toBe(404);
    expect(paused.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    await dbs[0].exec(
      "UPDATE sale_drafts SET availability='available',control_expires_at=1",
    );
    expect((await route()).status).toBe(404);
    await dbs[0]
      .prepare('UPDATE sale_drafts SET control_expires_at=?')
      .bind(Date.now() + 10000)
      .run();
    await control
      .prepare(
        "INSERT INTO sales_domain_controls(workspace_id,listing_id,domain,epoch,revision,proof,status,updated_at) VALUES(?,?,?,1,?,?,'lost',?)",
      )
      .bind(
        ids[0],
        crypto.randomUUID(),
        'working.io',
        crypto.randomUUID(),
        'synthetic',
        Date.now(),
      )
      .run();
    expect((await route()).status).toBe(404);
    await control.exec('DELETE FROM sales_domain_controls');
    await dbs[0].exec('DELETE FROM published_sales');
    expect((await route()).status).toBe(404);
  });
  it('holds conflicting claims until explicit ownership review', async () => {
    await publish(0);
    await publish(1);
    const conflict = await route();
    expect(conflict.status).toBe(409);
    expect(await conflict.text()).not.toContain(ids[0]);
    expect((await route(`/w/${ids[0]}/d/working.io`)).status).toBe(409);
    await dbs[1].exec('DELETE FROM published_sales');
    broken = 1;
    expect((await route()).status).toBe(409);
  });
  it('excludes disabled and closed accounts', async () => {
    await publish();
    await control
      .prepare('UPDATE workspaces SET enabled=0 WHERE id=?')
      .bind(ids[0])
      .run();
    expect((await route()).status).toBe(404);
    expect(calls.mock.calls.every(([i]) => i !== 0)).toBe(true);
    await control
      .prepare('UPDATE workspaces SET enabled=1 WHERE id=?')
      .bind(ids[0])
      .run();
    await control
      .prepare(
        'INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,?,?)',
      )
      .bind(
        'synthetic-user',
        'owner@example.test',
        ids[0],
        'unused',
        Date.now(),
      )
      .run();
    await control
      .prepare(
        'INSERT INTO closure_requests(workspace_id,user_id,requested_at,purge_after) VALUES(?,?,?,?)',
      )
      .bind(ids[0], 'synthetic-user', Date.now(), Date.now() + 86400000)
      .run();
    expect((await route()).status).toBe(404);
  });
  it('serves qualified platform accounts at 500-account scale with constant selected-tenant reads', async () => {
    await publish(1);
    const staticWorkspaces = env.WORKSPACES;
    env.WORKSPACES = JSON.stringify(JSON.parse(staticWorkspaces).slice(0, 1));
    env.PLATFORM_ENABLED = 'true';
    const get = vi.fn(() => env.WORKSPACE_1);
    env.DISPATCHER = { get } as unknown as DispatchNamespace;
    const insert = async (id: string, database: string) => {
      await control
        .prepare(
          'INSERT INTO platform_workspaces(workspace_id,database_id,gateway_key_box,engine_version,qualified_at,created_at) VALUES(?,?,?,?,?,?)',
        )
        .bind(
          id,
          database,
          await sealPlatformKey(env.AUTH_PEPPER, id, keys[1]),
          'synthetic',
          Date.now(),
          Date.now(),
        )
        .run();
    };
    try {
      await insert(ids[1], 'synthetic-db');
      expect((await route()).status).toBe(200);
      expect(get).toHaveBeenCalledWith(`dombot-wfp-${ids[1]}`);
      const extra = await Promise.all(
        Array.from({ length: 498 }, async (_, i) => {
          const id = crypto.randomUUID();
          return {
            id,
            database: `synthetic-db-${i}`,
            key: await sealPlatformKey(env.AUTH_PEPPER, id, keys[1]),
          };
        }),
      );
      for (let offset = 0; offset < extra.length; offset += 100) {
        const encoded = JSON.stringify(extra.slice(offset, offset + 100));
        await control.batch([
          control
            .prepare(
              "INSERT INTO workspaces(id,label) SELECT json_extract(value,'$.id'),'Synthetic capacity' FROM json_each(?)",
            )
            .bind(encoded),
          control
            .prepare(
              "INSERT INTO platform_workspaces(workspace_id,database_id,gateway_key_box,engine_version,qualified_at,created_at) SELECT json_extract(value,'$.id'),json_extract(value,'$.database'),json_extract(value,'$.key'),'synthetic',?1,?1 FROM json_each(?2)",
            )
            .bind(Date.now(), encoded),
        ]);
      }
      calls.mockClear();
      broken = 0;
      expect((await route()).status).toBe(200);
      expect(calls).toHaveBeenCalledTimes(2);
      expect(calls.mock.calls.every(([index]) => index === 1)).toBe(true);
    } finally {
      env.WORKSPACES = staticWorkspaces;
    }
  });
  it('reconciles interrupted reservations, fences stale writers and never serves an unrelated tenant failure', async () => {
    const listing = await publish();
    broken = 1;
    expect((await route()).status).toBe(200);
    const directory = new PublicDomainDirectory(control),
      old = (await directory.get('working.io'))!;
    const pending = await directory.reserve(ids[0], {
      domain: 'working.io',
      listing,
      revision: crypto.randomUUID(),
    });
    expect(pending.generation).toBeGreaterThan(old.generation);
    await directory.withdraw(old);
    expect((await directory.get('working.io'))?.generation).toBe(
      pending.generation,
    );
    expect((await route()).status).toBe(404);
    await directory.reserve(ids[0], {
      domain: 'working.io',
      listing,
      revision: old.revision,
    });
    expect((await route()).status).toBe(200);
    broken = 0;
    expect((await route()).status).toBe(503);
  });
  it('backfills only published eligible rows with resumable checkpoint and durable conflict holds', async () => {
    await publish(0, 'first.io');
    await publish(0, 'second.io');
    await control.exec('DELETE FROM public_domain_routes');
    const first = await backfillDomainRoutes(env, ids[0], 1);
    expect(first.done).toBe(false);
    expect(first.cursor).toBe('first.io');
    const second = await backfillDomainRoutes(env, ids[0], 1);
    expect(second.done).toBe(true);
    expect((await route('/second.io')).status).toBe(200);
    expect((await backfillDomainRoutes(env, ids[0], 1)).done).toBe(true);
  });
  it('backfills eligible neutral stale pages and advances past ineligible published snapshots', async () => {
    await publish(0, 'a.io');
    await publish(0, 'b.io');
    const row = await dbs[0]
      .prepare("SELECT payload FROM published_sales WHERE domain='a.io'")
      .first<{ payload: string }>();
    const payload = {
      ...JSON.parse(row!.payload),
      mode: 'offer',
      allowQuestions: false,
      sourceValidUntil: Date.now() - 1,
    };
    await dbs[0]
      .prepare("UPDATE published_sales SET payload=? WHERE domain='a.io'")
      .bind(JSON.stringify(payload))
      .run();
    await dbs[0].exec(
      "UPDATE sale_drafts SET availability='source-stale' WHERE id IN (SELECT id FROM published_sales WHERE domain='b.io')",
    );
    await control.exec('DELETE FROM public_domain_routes');
    const first = await backfillDomainRoutes(env, ids[0], 1);
    expect(first.done).toBe(false);
    expect(first.cursor).toBe('a.io');
    expect(await new PublicDomainDirectory(control).get('a.io')).toBeNull();
    const second = await backfillDomainRoutes(env, ids[0], 1);
    expect(second.done).toBe(true);
    expect((await route('/b.io')).status).toBe(200);
  });
  it('does not let an older backfill observation replace a newer reservation or tombstone', async () => {
    const listing = await publish(),
      directory = new PublicDomainDirectory(control),
      old = (await directory.get('working.io'))!;
    const newer = await directory.reserve(ids[0], {
      domain: 'working.io',
      listing,
      revision: crypto.randomUUID(),
    });
    await backfillDomainRoutes(env, ids[0], 1);
    expect(await directory.get('working.io')).toMatchObject({
      revision: newer.revision,
      generation: newer.generation,
      state: 'reserved',
    });
    await directory.withdraw(newer);
    const tombstone = await directory.get('working.io');
    await directory.reserve(
      ids[0],
      { domain: 'working.io', listing, revision: old.revision },
      'backfill',
    );
    expect(await directory.get('working.io')).toEqual(tombstone);
  });
  it('requires fresh control plus explicit generation-bound transfer and never reactivates the former publication', async () => {
    await publish(0);
    const next = await publish(1),
      directory = new PublicDomainDirectory(control),
      revision = crypto.randomUUID();
    await expect(
      directory.reviewTransfer(ids[1], {
        domain: 'working.io',
        listing: next,
        revision,
      }),
    ).rejects.toThrow(/control/);
    await control
      .prepare(
        "INSERT INTO sales_domain_controls(workspace_id,listing_id,domain,epoch,revision,proof,status,observed_at,expires_at,updated_at) VALUES(?,?,?,1,?,?,'verified',?,?,?)",
      )
      .bind(
        ids[1],
        next,
        'working.io',
        crypto.randomUUID(),
        'fresh-proof',
        Date.now(),
        Date.now() + 3600000,
        Date.now(),
      )
      .run();
    const review = await directory.reviewTransfer(ids[1], {
      domain: 'working.io',
      listing: next,
      revision,
    });
    expect((await route()).status).toBe(409);
    const transferred = await directory.commitTransfer(ids[1], review.id);
    expect(transferred?.workspace_id).toBe(ids[1]);
    expect(
      (await directory.commitTransfer(ids[1], review.id))?.generation,
    ).toBe(transferred?.generation);
    expect((await route()).status).toBe(404); // transfer reserves; it cannot publish terms
    expect((await route(`/w/${ids[0]}/d/working.io`)).status).toBe(404);
    await expect(
      directory.reserve(ids[0], {
        domain: 'working.io',
        listing: crypto.randomUUID(),
        revision: crypto.randomUUID(),
      }),
    ).rejects.toThrow(/conflicting/);
  });
  it('offers a clean public form for inquiry links without submitting a message', async () => {
    await publish();
    const link = await route('/working.io/inquiries?email=discard', 'GET', {
      Accept: 'text/html',
    });
    expect(link.status).toBe(303);
    expect(link.headers.get('Location')).toBe(
      '/working.io#inquiry-confirmation',
    );
    expect(
      (await route('/missing.io/inquiries', 'GET', { Accept: 'text/html' }))
        .status,
    ).toBe(404);
    expect(calls.mock.calls.every(([, req]) => req.method === 'GET')).toBe(
      true,
    );
  });
  it('checks origin before inquiry discovery, redirects old POSTs with their method, and never probes with a mutation', async () => {
    await publish();
    expect(
      (
        await route('/working.io/inquiries', 'POST', {
          Origin: 'https://evil.example',
        })
      ).status,
    ).toBe(403);
    expect(calls).not.toHaveBeenCalled();
    const redirected = await route(
      `/w/${ids[0]}/d/working.io/inquiries`,
      'POST',
      { Origin: origin },
    );
    expect(redirected.status).toBe(308);
    expect(redirected.headers.get('Location')).toBe('/working.io/inquiries');
    expect(calls.mock.calls.every(([, req]) => req.method === 'GET')).toBe(
      true,
    );
    calls.mockClear();
    // Missing delivery secret deliberately stops before parsing/creating a lead.
    const intake = await route('/working.io/inquiries', 'POST', {
      Origin: origin,
    });
    expect(intake.status, await intake.clone().text()).toBe(503);
    expect(
      calls.mock.calls.filter(([, req]) => req.method === 'POST'),
    ).toHaveLength(1);
  });
  it('does not capture application routes, static files or custom hosts', async () => {
    for (const path of [
      '/robots.txt',
      '/favicon.ico',
      '/app',
      '/api/working.io',
      '/working.io/extra',
    ])
      expect(await publicDomainRequest(request(path), env)).toBeNull();
    expect(
      await publicDomainRequest(
        new Request('https://custom.example/working.io'),
        env,
      ),
    ).toBeNull();
    expect((await route('/working.io', 'DELETE')).status).toBe(405);
    expect((await route('/invalid..io')).status).toBe(404);
    expect(calls).not.toHaveBeenCalled();
  });
  it('keeps discovery internal and rejects owner and public-edge admission at its narrow endpoint', async () => {
    const service = await mf.getWorker('tenant0');
    for (const owner of [null, 'synthetic-owner']) {
      const req = new Request(
        origin + '/platform-internal/public-domain?domain=working.io',
      );
      req.headers.set(
        PROOF_HEADER,
        await signGatewayRequest(
          keys[0],
          ids[0],
          owner,
          req,
          owner
            ? undefined
            : {
                purpose: 'sales-public',
                host: 'domains.domains',
                listing: null,
                epoch: 0,
              },
        ),
      );
      expect((await service.fetch(req)).status).toBe(403);
    }
    const blocked = await gateway.fetch(
      request(`/w/${ids[0]}/platform-internal/public-domain?domain=working.io`),
      env,
    );
    expect(blocked.status).toBe(404);
  });
});

it('signs original public inquiry context and strips forged internal headers before forwarding', async () => {
  await publish();
  const incoming = request('/working.io/inquiries', 'POST', {
    Origin: origin,
    'cf-connecting-ip': '203.0.113.99',
    'user-agent': 'Original browser',
    'x-dombot-inquiry-request': 'forged',
  });
  Object.defineProperty(incoming, 'cf', {
    value: { country: 'SG', city: 'Singapore', timezone: 'Asia/Singapore' },
  });
  await publicDomainRequest(incoming, env);
  const forwarded = calls.mock.calls
    .map(([, req]) => req as Request)
    .find((req) => new URL(req.url).pathname === '/d/working.io/inquiries')!;
  expect(forwarded).toBeDefined();
  expect(forwarded.headers.get('x-dombot-inquiry-request')).toBeNull();
  const proof = await verifyGatewayRequest(keys[0], ids[0], forwarded);
  expect(
    proof?.sales?.purpose === 'sales-public' && proof.sales.inquiryRequest,
  ).toMatchObject({
    ipAddress: '203.0.113.99',
    userAgent: 'Original browser',
    country: 'SG',
    city: 'Singapore',
  });
});

it('serves the immutable brand font across the public runtimes', async () => {
  const request = new Request(origin + brandFontPath);
  const gatewayFont = await gateway.fetch(request, env);
  const sources = {
    gateway: gatewayFont,
    portfolio: await publicAddressRequest(
      new Request('https://showcase.localhost' + brandFontPath),
      {
        ...env,
        PUBLIC_SITE_ADDRESSES_ENABLED: 'true',
        PUBLIC_SITE_SUBDOMAINS_ENABLED: 'true',
      },
    ),
    lander: await landerEdge.fetch(request, env),
    readiness: await readiness.fetch(request, {
      SCAN_LIMIT: { limit: async () => ({ success: true }) },
    }),
    tenantSales: await createPublicSalesRoutes().request(request),
  };
  for (const [site, response] of Object.entries(sources)) {
    expect(response?.status, site).toBe(200);
    expect(response?.headers.get('Content-Type'), site).toBe('font/woff2');
    expect(
      response?.headers
        .get('Cache-Control')
        ?.split(',')
        .map((part) => part.trim()),
      site,
    ).toEqual(['public', 'max-age=31536000', 'immutable']);
    const bytes = await response!.arrayBuffer();
    expect(
      createHash('sha256').update(Buffer.from(bytes)).digest('hex'),
      site,
    ).toBe('7150c0ec5ad356453013d11affec1fbab95de0dd2dcecb043b4f1cb7f87c4ba4');
  }
  expect(gatewayFont.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(gatewayFont.headers.get('Content-Security-Policy')).toContain(
    "font-src 'self'",
  );
});

describe('public agent catalog', () => {
  const listingPath = '/api/agent/listings/working.io';
  const fetchGateway = (path: string, init?: RequestInit) =>
    gateway.fetch(new Request(origin + path, init), env);
  const override = { amount: '1200.99', currency: 'USD' };
  const offerDraft: Partial<SaleDraft> = {
    mode: 'offer',
    description: 'Card payments software for merchants.',
    categories: ['payments'],
    priceSource: {
      kind: 'override',
      price: override,
      reason: 'Approved public price',
    },
  };

  it('lets browser buyers search current terms and open the approved listing', async () => {
    env.PUBLIC_SITE_ADDRESSES_ENABLED = 'true';
    expect((await fetchGateway('/catalog')).status).toBe(404);
    env.AGENT_CATALOG_ENABLED = 'true';
    env.PUBLIC_LISTING_NOINDEX_DOMAINS = ' Working.IO ';
    await publish(0, 'working.io', offerDraft);
    await publish(1, 'seller-ready.com', offerDraft);
    await publish(1, 'request-a-price.com', {
      ...offerDraft,
      priceSource: null,
    });
    await refreshAgentCatalog(env);

    const slash = await fetchGateway('/catalog/?currency=USD');
    expect(slash.status).toBe(308);
    expect(slash.headers.get('Location')).toBe('/catalog?currency=USD');
    const browse = await fetchGateway('/catalog');
    const html = await browse.text();
    expect(browse.status).toBe(200);
    expect(browse.headers.get('Cache-Control')).toContain('no-transform');
    expect(browse.headers.get('Content-Type')).toContain('text/html');
    expect(html).toContain('Browse domains');
    expect(html).toContain(
      `href="${origin}/seller-ready.com">seller-ready.com</a>`,
    );
    expect(html).toContain('USD 1200.99');
    expect(html).toContain('Price on request');
    expect(html).not.toContain('working.io');
    expect(
      (await fetchGateway('/catalog?q=payments&currency=USD&maxPrice=1300'))
        .status,
    ).toBe(200);
    const priced = await (
      await fetchGateway('/catalog?currency=USD&minPrice=1000')
    ).text();
    expect(priced).toContain('seller-ready.com');
    expect(priced).not.toContain('request-a-price.com');
    const invalid = await fetchGateway('/catalog?minPrice=1000');
    expect(invalid.status).toBe(400);
    expect(await invalid.text()).toContain(
      'Choose a currency for price filters.',
    );
    const stale = await fetchGateway('/catalog?cursor=expired');
    expect(stale.status).toBe(400);
    expect(await stale.text()).toContain(
      'Search again to start at the first page.',
    );
    expect((await fetchGateway('/api/agent/listings/working.io')).status).toBe(
      404,
    );
    expect((await fetchGateway('/working.io/llms.txt')).status).toBe(404);
    const direct = await fetchGateway('/working.io');
    expect(direct.status).toBe(200);
    expect(direct.headers.get('X-Robots-Tag')).toContain('noindex');
  });

  it('counts live public listings without contributing buyer search events', async () => {
    env.AGENT_CATALOG_ENABLED = 'true';
    const count = () => fetchGateway('/api/agent/published-count');
    const html = await (await fetchGateway('/')).text();
    expect(html).toContain('13 supported registrars');
    expect(html).toContain('catalog<span data-published-count>');
    expect(await (await count()).json()).toEqual({
      count: 0,
      nextCursor: null,
    });
    const id = await publish(2, 'working.io', offerDraft);
    expect(await (await count()).json()).toEqual({
      count: 1,
      nextCursor: null,
    });
    expect(
      await control
        .prepare('SELECT COUNT(*) AS n FROM agent_catalog_events')
        .first('n'),
    ).toBe(0);
    broken = 2;
    expect((await count()).status).toBe(503);
    broken = -1;
    await dbs[2]
      .prepare('DELETE FROM published_sales WHERE id=?')
      .bind(id)
      .run();
    expect(await (await count()).json()).toEqual({
      count: 0,
      nextCursor: null,
    });
    env.AGENT_CATALOG_ENABLED = 'false';
    expect((await count()).status).toBe(404);
    expect(await (await fetchGateway('/')).text()).not.toContain(
      'data-published-count',
    );
  });

  it('takes an exact-name buyer lookup to the public listing and recovers from invalid and unavailable names', async () => {
    const response = await gateway.fetch(
      new Request(origin + '/help/find-a-domain?domain=Example.com'),
      env,
    );
    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('Location')!, origin).pathname).toBe(
      '/example.com',
    );
    const invalid = await gateway.fetch(
      new Request(origin + '/help/find-a-domain?domain=%2F%2Fevil.example'),
      env,
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.text()).toContain('aria-invalid="true"');
    const unavailable = await gateway.fetch(
      new Request(origin + '/absent.example', {
        headers: { Accept: 'text/html' },
      }),
      env,
    );
    expect(unavailable.status).toBe(404);
    expect(await unavailable.text()).toContain('Look up a domain');
  });
  it('renders only the allowlisted buyer help pages in the sitemap with portfolio routing enabled', async () => {
    const productionEnv = { ...env, PUBLIC_SITE_ADDRESSES_ENABLED: 'true' };
    const get = (path: string) =>
      gateway.fetch(new Request(origin + path), productionEnv);
    const expected = [
      ['/help', 'Buyer help'],
      ['/help/find-a-domain', 'domain_search'],
      ['/help/confirm-asking-price', 'domain_price'],
      ['/help/continue-with-a-listing', 'email confirmation'],
    ];
    for (const [path, content] of expected) {
      const page = await get(path);
      expect(page.status).toBe(200);
      expect(page.headers.get('X-Robots-Tag')).toBeNull();
      expect(await page.text()).toContain(content);
    }
    const find = await (await get('/help/find-a-domain')).text();
    expect(find).toContain('connect your AI assistant to the buyer catalog');
    expect(find).toContain('catalog API (JSON)');
    expect((await get('/help/unpublished')).status).toBe(404);
    const sitemap = await get('/sitemap-help.xml');
    expect(sitemap.headers.get('Content-Type')).toContain('application/xml');
    expect(
      Array.from(
        (await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g),
        ([, loc]) => loc,
      ),
    ).toEqual(expected.map(([path]) => origin + path));
    const robots = await get('/robots.txt');
    const policy = await robots.text();
    expect(policy).toContain('User-agent: *\nAllow: /\nDisallow: /login');
    expect(policy).toContain(
      'User-agent: Cloudflare-AI-Search\nDisallow: /\nAllow: /help$',
    );
    expect(policy).toContain(`Sitemap: ${origin}/sitemap-help.xml`);
    expect(policy).toContain(`Sitemap: ${origin}/sitemap.xml`);
    const root = await get('/sitemap.xml');
    expect(root.headers.get('Content-Type')).toContain('application/xml');
    expect(root.headers.get('X-Robots-Tag')).toBeNull();
    const xml = await root.text();
    expect(xml).toContain(`<loc>${origin}/</loc>`);
    expect(xml).not.toContain('/account');
    const guide = await get('/llms.txt');
    expect(guide.headers.get('Content-Type')).toContain('text/plain');
    expect(await guide.text()).toContain(`${origin}/api/agent/openapi.json`);
  });

  it('discovers anonymous help retrieval and rolls back without hiding the catalog', async () => {
    const search = vi.fn(async ({ query }: AiSearchSearchRequest) => ({
      search_query: query ?? '',
      chunks: [
        {
          id: 'help',
          type: 'text',
          score: 0.9,
          text: 'Use domain_price.',
          item: { key: 'localhost/help/confirm-asking-price' },
        },
      ],
    }));
    env.AGENT_CATALOG_ENABLED = 'true';
    env.AGENT_HELP_SEARCH_ENABLED = 'true';
    env.AGENT_HELP_SEARCH = { search };
    const endpoint = '/.well-known/search';
    expect(await (await fetchGateway('/')).text()).toContain(
      `${origin}${endpoint}?q={query}`,
    );
    expect(await (await fetchGateway('/help')).text()).toContain(
      'agent:endpoint',
    );
    for (const [suffix, init] of [
      ['?q=price', undefined],
      [
        '',
        {
          method: 'QUERY',
          headers: { 'Content-Type': 'text/plain' },
          body: 'price',
        },
      ],
      [
        '',
        {
          method: 'QUERY',
          headers: { 'Content-Type': 'application/json' },
          body: '{"q":"price"}',
        },
      ],
    ] as const) {
      const result = await fetchGateway(endpoint + suffix, init);
      expect(result.status).toBe(200);
      expect(result.headers.get('Content-Type')).toContain('text/markdown');
      expect(result.headers.get('Accept-Query')).toBe(
        'text/plain, application/json',
      );
      expect(await result.text()).toContain(
        `](${origin}/help/confirm-asking-price)`,
      );
    }
    expect(search).toHaveBeenCalledTimes(3);
    expect((await fetchGateway(endpoint)).status).toBe(400);
    expect(
      (await fetchGateway(endpoint, { method: 'POST', body: 'price' })).status,
    ).toBe(405);
    expect(
      (
        await fetchGateway(endpoint, {
          method: 'QUERY',
          headers: { 'Content-Type': 'text/plain' },
          body: 'x'.repeat(1025),
        })
      ).status,
    ).toBe(400);
    expect(search).toHaveBeenCalledTimes(3);

    search.mockResolvedValueOnce({
      search_query: 'price',
      chunks: [
        {
          id: 'excluded',
          type: 'text',
          score: 1,
          text: 'illustrative price',
          item: { key: `${origin}/` },
        },
      ],
    });
    const excluded = await fetchGateway(endpoint + '?q=price');
    expect(excluded.status).toBe(503);
    expect(await excluded.text()).not.toContain('illustrative price');

    env.AGENT_HELP_SEARCH_ENABLED = 'false';
    expect((await fetchGateway(endpoint + '?q=price')).status).toBe(404);
    expect(await (await fetchGateway('/')).text()).not.toContain(
      'agent:endpoint',
    );
    expect((await fetchGateway('/help')).status).toBe(200);
    expect((await fetchGateway('/api/agent')).status).toBe(200);
  });

  it('applies the JSON QUERY size limit to the decoded query', async () => {
    const search = vi.fn(async () => ({ search_query: '', chunks: [] }));
    env.AGENT_HELP_SEARCH_ENABLED = 'true';
    env.AGENT_HELP_SEARCH = { search };
    const query = 'a'.repeat(1024);
    const send = (body: string) =>
      fetchGateway('/.well-known/search', {
        method: 'QUERY',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
    expect((await send(JSON.stringify({ q: query }))).status).toBe(200);
    expect((await send(`{"q":"${'\\u0061'.repeat(1024)}"}`)).status).toBe(200);
    expect((await send(JSON.stringify({ q: query + 'a' }))).status).toBe(400);
    expect((await send(' '.repeat(6300) + '{"q":"help"}')).status).toBe(400);
    expect(search).toHaveBeenCalledTimes(2);
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ query }));
  });

  it('caps search provider calls at 25 per UTC day across concurrent requests', async () => {
    const search = vi.fn(async () => ({ search_query: 'help', chunks: [] }));
    env.AGENT_HELP_SEARCH_ENABLED = 'true';
    env.AGENT_HELP_SEARCH = { search };
    const results = await Promise.all(
      Array.from({ length: 26 }, () =>
        fetchGateway('/.well-known/search?q=help'),
      ),
    );
    expect(search).toHaveBeenCalledTimes(25);
    expect(results.filter((result) => result.ok)).toHaveLength(25);
    const limited = results.find((result) => result.status === 429);
    expect(Number(limited?.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await limited?.text()).toContain(
      `[Open buyer help](${origin}/help)`,
    );
  });

  it('keeps the agent setup and copy script reachable when public portfolio handles are enabled', async () => {
    const productionEnv = {
      ...env,
      AGENT_CATALOG_ENABLED: 'true',
      PUBLIC_SITE_ADDRESSES_ENABLED: 'true',
    };
    const setup = await gateway.fetch(
      new Request(origin + '/connect-agent'),
      productionEnv,
    );
    expect(setup.status).toBe(200);
    expect(await setup.text()).toContain(
      'Search published domain listings with your AI',
    );
    const script = await gateway.fetch(
      new Request(origin + '/connect-agent/copy-v1.js'),
      productionEnv,
    );
    expect(script.status).toBe(200);
    expect(script.headers.get('Content-Type')).toContain('text/javascript');
  });

  it('negotiates the homepage and gates public discovery on the actual catalog', async () => {
    const apiPath = '/.well-known/api-catalog';
    const disabled = await fetchGateway('/');
    expect(disabled.headers.get('Link')).toBeNull();
    expect(await disabled.text()).not.toContain('/product/webmcp-v1.js');
    expect((await fetchGateway(apiPath)).status).toBe(404);

    env.AGENT_CATALOG_ENABLED = 'true';
    const direct = await fetchGateway('/', {
      headers: { Accept: 'text/markdown' },
    });
    expect(direct.headers.get('Content-Type')).toContain('text/markdown');
    expect(direct.headers.get('Vary')).toContain('Accept');
    expect(direct.headers.get('Link')).toContain(
      '<' + apiPath + '>; rel="api-catalog"',
    );
    expect(await direct.text()).toContain(
      '# Ask your AI about your domain portfolio.',
    );

    const browser = await fetchGateway('/', {
      headers: { Accept: 'text/html, text/markdown;q=0' },
    });
    expect(browser.headers.get('Content-Type')).toContain('text/html');
    expect(browser.headers.get('Link')).toEqual(direct.headers.get('Link'));
    expect(browser.headers.get('Content-Security-Policy')).toContain(
      "connect-src 'self'",
    );
    expect(await browser.text()).toContain('/product/webmcp-v1.js');

    const head = await fetchGateway('/', {
      method: 'HEAD',
      headers: { Accept: 'text/markdown' },
    });
    expect(head.headers.get('Content-Type')).toContain('text/markdown');
    expect(head.headers.get('Link')).toEqual(direct.headers.get('Link'));
    expect(await head.text()).toBe('');

    const api = await fetchGateway(apiPath);
    expect(api.headers.get('Content-Type')).toContain(
      'application/linkset+json',
    );
    expect(await api.json()).toEqual({
      linkset: [
        {
          anchor: origin + '/api/agent',
          'service-desc': [
            {
              href: origin + '/api/agent/openapi.json',
              type: 'application/json',
            },
          ],
          'service-doc': [
            { href: origin + '/connect-agent', type: 'text/html' },
          ],
          status: [{ href: origin + '/health', type: 'application/json' }],
        },
      ],
    });

    const capability = await fetchGateway('/.well-known/ai-catalog.json');
    expect(capability.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const { entries } = await capability.json();
    const card = await fetchGateway(new URL(entries[0].url).pathname);
    expect(card.headers.get('Content-Type')).toBe(
      'application/mcp-server-card+json',
    );
    expect(await card.json()).toMatchObject({
      remotes: [{ type: 'streamable-http', url: origin + '/mcp/catalog' }],
    });
    const legacy = await fetchGateway('/.well-known/mcp/server-card.json');
    expect(await legacy.json()).toMatchObject({
      serverInfo: { name: 'domains-domains-public-catalog' },
      transport: { endpoint: origin + '/mcp/catalog' },
    });

    const index = await fetchGateway('/.well-known/agent-skills/index.json');
    const {
      skills: [skill],
    } = await index.json();
    const document = await fetchGateway(new URL(skill.url).pathname);
    expect(document.headers.get('Content-Type')).toContain('text/markdown');
    const bytes = Buffer.from(await document.arrayBuffer());
    expect(bytes.toString()).toContain('name: ' + skill.name);
    expect(skill.digest).toEqual(
      'sha256:' + createHash('sha256').update(bytes).digest('hex'),
    );
  });

  it('serves signed-out Poppy and A2A discovery and searches only published listings', async () => {
    const cardPath = '/.well-known/agent-card.json';
    expect((await fetchGateway(cardPath)).status).toBe(404);
    env.AGENT_CATALOG_ENABLED = 'true';
    env.PUBLIC_SITE_ADDRESSES_ENABLED = 'true';
    await publish(2, 'working.io', offerDraft);
    const card = await (await fetchGateway(cardPath)).json();
    expect(card).toMatchObject({
      supportedInterfaces: [
        { url: origin + '/api/agent/a2a', protocolVersion: '1.0' },
      ],
    });
    const manifest = (await (
      await fetchGateway('/.well-known/poppy.json')
    ).json()) as { supported_versions: Record<string, string> };
    const current = await (
      await fetchGateway(new URL(manifest.supported_versions['1.0']).pathname)
    ).json();
    expect(current).toMatchObject({
      protocol_version: '1.0',
      auth: { disabled: true },
      apis: [{ url: origin + '/mcp/catalog' }],
    });
    const send = (query: string) =>
      fetchGateway('/api/agent/a2a', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'A2A-Version': '1.0' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'SendMessage',
          params: {
            message: {
              role: 'ROLE_USER',
              messageId: 'test',
              parts: [{ text: query }],
            },
          },
        }),
      });
    expect(await (await send('working.io')).json()).toMatchObject({
      id: 1,
      result: {
        message: {
          role: 'ROLE_AGENT',
          parts: [
            { text: expect.any(String) },
            { data: { listings: [{ domain: 'working.io' }] } },
          ],
        },
      },
    });
    expect(await (await send('missing.example')).json()).toMatchObject({
      result: {
        message: {
          parts: [
            { text: expect.stringContaining('No matching listing') },
            { data: { listings: [] } },
          ],
        },
      },
    });
    expect(await (await send('x'.repeat(121))).json()).toMatchObject({
      error: { code: -32602 },
    });
  });

  it('registers browser tools that call only the existing public catalog', async () => {
    env.AGENT_CATALOG_ENABLED = 'true';
    await publish(2, 'working.io', offerDraft);
    const script = await fetchGateway('/product/webmcp-v1.js');
    expect(script.status).toBe(200);
    expect(script.headers.get('Content-Type')).toContain('text/javascript');
    const tools = new Map<
      string,
      {
        name: string;
        execute: (
          input: Record<string, string>,
        ) => Promise<{ structuredContent: unknown }>;
      }
    >();
    const request = vi.fn(fetchGateway);
    runInNewContext(await script.text(), {
      document: {
        modelContext: {
          registerTool: (tool: NonNullable<ReturnType<typeof tools.get>>) => {
            tools.set(tool.name, tool);
            return Promise.resolve();
          },
        },
      },
      navigator: {},
      addEventListener: vi.fn(),
      fetch: request,
      AbortController,
      URLSearchParams,
    });
    expect([...tools.keys()]).toEqual(['domain_search', 'domain_price']);
    const search = await tools
      .get('domain_search')!
      .execute({ query: 'working.io' });
    expect(search.structuredContent).toMatchObject({
      listings: [{ domain: 'working.io' }],
    });
    const result = await tools
      .get('domain_price')!
      .execute({ domain: 'WORKING.IO' });
    expect(result.structuredContent).toMatchObject({ domain: 'working.io' });
    await expect(
      tools.get('domain_price')!.execute({ domain: 'https://working.io' }),
    ).rejects.toThrow('Provide an exact domain name');
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      '/api/agent/listings?q=working.io',
      '/api/agent/listings/working.io',
    ]);
    expect(
      request.mock.calls.every(
        ([, options]) => options?.credentials === 'omit',
      ),
    ).toBe(true);
  });

  it('provides no-auth setup instructions and a read-only JSON catalog contract', async () => {
    expect((await fetchGateway('/connect-agent')).status).toBe(404);
    expect((await fetchGateway('/api/agent/openapi.json')).status).toBe(404);
    env.AGENT_CATALOG_ENABLED = 'true';
    await publish(2, 'working.io', offerDraft);

    const page = await fetchGateway('/connect-agent');
    expect(page.status).toBe(200);
    expect(page.headers.get('Content-Security-Policy')).toContain(
      "script-src 'self'",
    );
    const html = await page.text();
    expect(html).toContain(origin + '/mcp/catalog');
    expect(html).toContain('No authentication');
    expect(html).toContain('No sign in to Domains.Domains is required');
    expect(html).toContain('codex mcp add domains-domains-catalog --url');
    expect(html).toContain('claude mcp add --transport http');
    expect(html).toContain('gemini mcp add --transport http');
    expect(html).toContain('Does this domain have a current asking price?');
    expect(html).toContain('how to contact the seller if I need a quote');
    const install = html.match(/href="(cursor:[^"]+)"/)![1];
    const cursor = new URL(install.replaceAll('&amp;', '&'));
    expect(JSON.parse(atob(cursor.searchParams.get('config')!))).toEqual({
      url: origin + '/mcp/catalog',
    });

    const spec = await fetchGateway('/api/agent/openapi.json');
    expect(spec.status).toBe(200);
    expect(await spec.json()).toMatchObject({
      openapi: '3.1.0',
      security: [],
      servers: [{ url: origin }],
      paths: {
        '/api/agent/listings': { get: { operationId: 'domain_search' } },
        '/api/agent/listings/{domain}': {
          get: { operationId: 'domain_price' },
        },
      },
      components: { schemas: { Listing: { type: 'object' } } },
    });
    const live = await (await fetchGateway(listingPath)).json();
    expect(agentListingSchema.parse(live)).toEqual(live);
    expect(await (await fetchGateway('/')).text()).toContain('/connect-agent');
  });

  it('shares only explicitly opted-in current terms and attributes the browser offer to the Sales receipt', async () => {
    env.AGENT_CATALOG_ENABLED = 'true';
    expect((await fetchGateway('/api/agent/referrals')).status).toBe(404);
    Object.assign(env, partnerFixture);
    const owner = ids[2];
    const listing = await publish(2, 'working.io', offerDraft);
    const { revision } = await (await fetchGateway(listingPath)).json();
    const entry = { domain: 'working.io', listing, revision, enabled: true };
    const feed = (
      authorization = 'Bearer ' + env.AGENT_REFERRAL_PARTNER_TOKEN,
    ) =>
      fetchGateway('/api/agent/referrals', {
        headers: { Authorization: authorization },
      });
    expect((await feed('Bearer incorrect')).status).toBe(401);
    expect((await (await feed()).json()).listings).toEqual([]);
    expect(await saveReferralConsent(env, ids[1], entry)).toBe(false);
    expect(await saveReferralConsent(env, owner, entry)).toBe(true);

    const page = await (await feed()).json();
    expect(page.listings).toHaveLength(1);
    expect(page.listings[0]).toMatchObject({
      domain: 'working.io',
      askingPrice: override,
    });
    const handoff = new URL(page.listings[0].offerUrl);
    const ticket = handoff.searchParams.get('referral')!;
    expect(ticket).toBeTruthy();
    expect((await fetchGateway('/working.io?referral=forged')).status).toBe(
      404,
    );
    const browserGateway = await mf.getWorker('referral-browser-gateway');
    const hostedForm = await browserGateway.fetch(handoff.href);
    expect(hostedForm.status).toBe(200);
    expect(hostedForm.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    const markedUp = await hostedForm.text();
    expect(markedUp).toContain('/working.io/inquiries?referral=');
    expect(markedUp).toContain(
      'class="listing-action-shortcut-label">Make an offer</span>',
    );
    expect(markedUp).toContain(
      'This offer will be marked as a referral from Synthetic partner.',
    );

    const receipt = crypto.randomUUID();
    const directKey = crypto.randomUUID();
    const keys: string[] = [];
    syntheticIntake = async (req) => {
      const form = await req.formData();
      keys.push(String(form.get('idempotencyKey')));
      return new Response(
        '<p class="receipt">Inquiry reference: ' + receipt + '</p>',
        {
          status: 202,
          headers: { 'Content-Type': 'text/html' },
        },
      );
    };
    const post = (referral: string, observedRevision = revision) =>
      fetchGateway('/working.io/inquiries?referral=' + referral, {
        method: 'POST',
        headers: { Origin: origin },
        body: new URLSearchParams({
          intent: 'offer',
          amount: '900',
          currency: 'USD',
          idempotencyKey: directKey,
          observedRevision,
        }),
      });
    expect((await post(ticket, crypto.randomUUID())).status).toBe(409);
    const oversized = await fetchGateway(
      '/working.io/inquiries?referral=' + ticket,
      {
        method: 'POST',
        headers: { Origin: origin },
        body: new URLSearchParams({ message: 'a'.repeat(16_384) }),
      },
    );
    expect(oversized.status).toBe(413);
    expect((await post(ticket)).status).toBe(202);
    expect((await post(ticket)).status).toBe(202);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).not.toBe(directKey);
    expect((await ownerReferralActivity(env, owner))?.recent).toEqual([
      {
        domain: 'working.io',
        receipt,
        partner_name: 'Synthetic partner',
      },
    ]);
    expect((await ownerReferralActivity(env, ids[1]))?.recent).toEqual([]);

    expect(
      await saveReferralConsent(env, owner, { ...entry, enabled: false }),
    ).toBe(true);
    expect((await post(ticket)).status).toBe(404);
    expect((await (await feed()).json()).listings).toEqual([]);
    expect(await saveReferralConsent(env, owner, entry)).toBe(true);
    expect((await post(ticket)).status).toBe(404);

    await dbs[2]
      .prepare('DELETE FROM published_sales WHERE id=?')
      .bind(listing)
      .run();
    expect((await (await feed()).json()).listings).toEqual([]);
    expect((await ownerReferralActivity(env, owner))?.recent).toHaveLength(1);
  });

  it('indexes published terms, searches by concept and exact price, and excludes withdrawn and private names', async () => {
    env.AGENT_CATALOG_ENABLED = 'true';
    const listingId = await publish(2, 'working.io', offerDraft);
    const privateStore = await SalesStore.from({
      DB: dbs[1],
      DOMBOT_SECRET: btoa('x'.repeat(32)),
    });
    await privateStore.save(
      emptySale('private.example.com', 'Private portfolio'),
      null,
    );
    await refreshAgentCatalog(env);

    const response = await fetchGateway(
      '/api/agent/listings?q=fintech&currency=USD&minPrice=1200.99&maxPrice=1200.99',
      {
        headers: {
          'User-Agent': 'SyntheticAgent/1.0',
          Cookie: 'secret=owner',
          Authorization: 'Bearer secret',
        },
      },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      listings: [
        {
          domain: 'working.io',
          forSale: true,
          askingPrice: override,
          terms: 'make-offer',
          offerCurrency: 'USD',
          route: {
            type: 'offer',
            humanApprovalRequired: true,
            buyerVerificationRequired: true,
          },
        },
      ],
      nextCursor: null,
      partial: false,
    });
    expect(
      (await fetchGateway('/api/agent/listings/private.example.com')).status,
    ).toBe(404);
    expect(
      (await fetchGateway('/api/agent/listings?minPrice=100')).status,
    ).toBe(400);
    const activity = await agentOwnerPage(env, ids[2], '', '');
    expect(activity).toContain('API · SyntheticAgent');
    expect(activity).toContain('fintech');
    expect(activity).toContain(
      'https://scan.domains.domains/verify?domain=working.io',
    );
    const otherOwner = await agentOwnerPage(env, ids[1], '', '');
    expect(otherOwner).not.toContain('fintech');
    expect(otherOwner).not.toContain('/verify?domain=working.io');
    expect((await fetchGateway('/account/agent-listings')).status).toBe(303);

    await dbs[2]
      .prepare('DELETE FROM published_sales WHERE id=?')
      .bind(listingId)
      .run();
    expect((await fetchGateway(listingPath)).status).toBe(404);
    expect((await fetchGateway('/working.io/llms.txt')).status).toBe(404);
    expect(
      await (await fetchGateway('/api/agent/listings?q=fintech')).json(),
    ).toMatchObject({ listings: [] });
  });

  it('withholds aged terms and serves the draft discovery URL for the eligible name', async () => {
    env.AGENT_CATALOG_ENABLED = 'true';
    const listing = await publish(2, 'working.io', offerDraft);
    const price = await fetchGateway(listingPath);
    const approved = await price.json();
    expect(approved.askingPrice).toEqual(override);
    expect(approved.lastVerified).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const liveGateway = await mf.getWorker('referral-browser-gateway');
    const page = await liveGateway.fetch(origin + '/working.io');
    expect(page.status).toBe(200);
    expect(page.headers.get('Link')).toContain(`<${origin}${listingPath}>`);
    const html = await page.text();
    expect(html).toContain('USD 1,200.99');
    expect(html).toContain(
      `type="application/json" href="${origin}${listingPath}"`,
    );
    const cards = [
      ...html.matchAll(
        /<script type="application\/ld\+json">([^<]+)<\/script>/g,
      ),
    ];
    expect(cards).toHaveLength(1);
    expect(JSON.parse(cards[0][1])).toMatchObject({
      '@type': 'WebPage',
      name: 'working.io',
      url: `${origin}/working.io`,
      about: { '@type': 'Thing', name: 'working.io' },
    });
    expect(JSON.parse(cards[0][1])).not.toHaveProperty('offers');
    const file = await fetchGateway('/working.io/llms.txt');
    expect(file.status).toBe(200);
    expect(await file.text()).toContain(`${origin}${listingPath}`);

    await dbs[2]
      .prepare(
        "UPDATE published_sales SET payload=json_set(payload,'$.publishedAt',?) WHERE id=?",
      )
      .bind(Date.now() - 31 * 86400_000, listing)
      .run();
    expect(await (await fetchGateway(listingPath)).json()).toMatchObject({
      askingPrice: null,
      priceStatus: 'needs-reconfirmation',
    });
    const aged = await (await liveGateway.fetch(origin + '/working.io')).text();
    expect(aged).not.toContain('USD 1,200.99');
    expect(aged).toContain('Ask the domain owner for current terms.');
    expect(
      await (await fetchGateway('/api/agent/listings?currency=USD')).json(),
    ).toMatchObject({ listings: [] });
  });

  it('serves matching approved terms on the canonical and custom lander formats without recording a human page view', async () => {
    env.AGENT_CATALOG_ENABLED = 'true';
    const listingId = await publish(2, 'working.io', offerDraft);
    const host = 'www.working.io';
    const revision = (await readPublicSale(dbs[2], 'working.io'))!.revision;
    await control
      .prepare(
        "INSERT INTO sales_hostnames(hostname,workspace_id,listing_id,domain,epoch,status,challenge_hash,plan,updated_at,control_expires_at) VALUES(?,?,?,?,2,'active','hash','{}',?,?)",
      )
      .bind(
        host,
        ids[2],
        listingId,
        'working.io',
        Date.now(),
        Date.now() + 3600000,
      )
      .run();
    await claimHostname(
      control,
      host,
      'sales',
      ids[2],
      ids[2] + ':' + listingId + ':2',
    );
    await dbs[2]
      .prepare(
        'INSERT INTO sales_host_bindings(hostname,listing_id,epoch,enabled) VALUES(?,?,2,1)',
      )
      .bind(host, listingId)
      .run();
    const landerEnv = {
      ...env,
      SALES_CUSTOM_HOSTS_ENABLED: 'true',
      SALES_EDGE_KEYS: JSON.stringify({ [ids[2]]: keys[2] }),
    };
    const native = (path: string, init?: RequestInit) =>
      landerEdge.fetch(new Request('https://' + host + path, init), landerEnv);
    const detail = await (await fetchGateway(listingPath)).json();
    const facts = await (await native('/listing.json')).json();
    expect(facts).toMatchObject({
      domain: 'working.io',
      revision,
      terms: detail.terms,
      askingPrice: detail.askingPrice,
      priceStatus: detail.priceStatus,
      buyerHandoff: {
        label: 'Make an offer',
        url: 'https://' + host + '/#listing-action',
        humanApprovalRequired: true,
      },
    });
    const header = { Accept: 'text/markdown' };
    const canonical = await fetchGateway('/working.io', { headers: header });
    expect(canonical.status).toBe(200);
    expect(canonical.headers.get('Content-Type')).toContain('text/markdown');
    expect(canonical.headers.get('Vary')).toContain('Accept');
    const nativeMd = await native('/', { headers: header });
    expect(nativeMd.headers.get('Content-Type')).toContain('text/markdown');
    for (const response of [canonical, nativeMd, await native('/llms.txt')]) {
      const markdown = await response.text();
      expect(markdown).toContain('USD 1,200.99');
      expect(markdown).toContain('#listing-action');
      expect(markdown).not.toContain('<form');
    }
    expect(
      await dbs[2]
        .prepare(
          "SELECT count(*) AS n FROM sales_journey_daily WHERE event='page-rendered'",
        )
        .first(),
    ).toEqual({ n: 0 });
    await dbs[2]
      .prepare(
        "UPDATE published_sales SET payload=json_set(payload,'$.publishedAt',?) WHERE id=?",
      )
      .bind(Date.now() - 31 * 86400_000, listingId)
      .run();
    expect(await (await native('/listing.json')).json()).toMatchObject({
      askingPrice: null,
      priceStatus: 'needs-reconfirmation',
    });
    expect(await (await native('/llms.txt')).text()).not.toContain(
      'USD 1,200.99',
    );
    expect(
      await (await fetchGateway('/working.io', { headers: header })).text(),
    ).toContain('Previous terms need reconfirmation');
  });

  it('advertises fixed prices only while current and keeps the provider handoff qualified', async () => {
    const listingId = await publish(2, 'working.io', offerDraft);
    const snapshot = (await readPublicSale(dbs[2], 'working.io'))!;
    const provider = 'https://www.afternic.com/domain/working.io';
    const payload = {
      ...snapshot,
      mode: 'buy-now',
      providerIntent: 'buy',
      description: 'Work software & operations </script> guide',
      destination: {
        provider: 'Afternic',
        url: provider,
        check: 'manual',
        checkedAt: snapshot.publishedAt,
      },
    };
    const update = dbs[2].prepare(
      'UPDATE published_sales SET payload=? WHERE id=?',
    );
    await update.bind(JSON.stringify(payload), listingId).run();

    const page = await fetchGateway('/working.io');
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('Buy through Afternic');
    expect(html).toContain(
      'class="listing-action-shortcut-label">Review purchase options</span>',
    );
    expect(html).toContain('USD 1,200.99');
    expect(html).toContain('operations &lt;/script&gt; guide');
    const json = html.match(
      /<script type="application\/ld\+json">([^<]+)<\/script>/,
    )?.[1];
    expect(JSON.parse(json!)).toMatchObject({
      '@type': 'Product',
      description: payload.description,
      offers: {
        '@type': 'Offer',
        price: '1200.99',
        priceCurrency: 'USD',
        url: `${origin}/working.io`,
      },
    });

    await update
      .bind(
        JSON.stringify({
          ...payload,
          publishedAt: Date.now() - 31 * 86400_000,
        }),
        listingId,
      )
      .run();
    const aged = await (await fetchGateway('/working.io')).text();
    expect(aged).not.toContain('USD 1,200.99');
    expect(aged).not.toContain('"offers":');
    expect(aged).toContain('View on Afternic');
    expect(aged).toContain(
      'class="listing-action-shortcut-label">View listing details</span>',
    );
    const handoff = await fetchGateway('/working.io/provider');
    expect(handoff.status).toBe(303);
    expect(handoff.headers.get('Location')).toBe(provider);
    expect(handoff.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('exposes a real read-only stateless MCP server and denies direct private reader calls', async () => {
    env.AGENT_CATALOG_ENABLED = 'true';
    await publish(2, 'working.io', offerDraft);
    const send = (method: string, params: object) =>
      fetchGateway('/mcp/catalog', {
        method: 'POST',
        headers: {
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
    const initialized = await send('initialize', {
      protocolVersion: '2025-11-25',
      clientInfo: { name: 'synthetic', version: '1' },
      capabilities: {},
    });
    expect(initialized.status).toBe(200);
    expect(await initialized.json()).toMatchObject({
      result: { serverInfo: { name: 'domains-domains-public-catalog' } },
    });
    const tools = await send('tools/list', {});
    expect(await tools.json()).toMatchObject({
      result: {
        tools: [
          { name: 'domain_search' },
          { name: 'domain_price' },
          { name: 'domain_sale_signal', annotations: { readOnlyHint: true } },
        ],
      },
    });
    const result = await send('tools/call', {
      name: 'domain_price',
      arguments: { domain: 'working.io' },
    });
    const payload = await result.json();
    const listing = JSON.parse(payload.result.content[0].text);
    expect(payload.result.content).toEqual([
      { type: 'text', text: JSON.stringify(listing) },
    ]);
    expect(listing).toMatchObject({ askingPrice: override });
    const missing = await send('tools/call', {
      name: 'domain_price',
      arguments: { domain: 'unlisted.example' },
    });
    expect((await missing.json()).result).toEqual({
      content: [{ type: 'text', text: '{"error":"Listing unavailable."}' }],
      isError: true,
    });

    const invalidSignal = await send('tools/call', {
      name: 'domain_sale_signal',
      arguments: { domain: 'https://example.com/offers' },
    });
    expect((await invalidSignal.json()).result).toMatchObject({
      isError: true,
      content: [
        { type: 'text', text: '{"error":"Enter a public domain name."}' },
      ],
    });

    const external = 'outside.example.com';
    const dnsFetch = vi.fn<typeof fetch>(async () =>
      Response.json({
        Status: 0,
        Answer: [
          {
            name: '_for-sale.' + external + '.',
            type: 16,
            TTL: 300,
            data: '"v=FORSALE1;furi=https://seller.example.com/external"',
          },
        ],
      }),
    );
    vi.stubGlobal('fetch', dnsFetch);
    try {
      const dns = await send('tools/call', {
        name: 'domain_sale_signal',
        arguments: { domain: external },
      });
      expect(
        JSON.parse((await dns.json()).result.content[0].text),
      ).toMatchObject({
        domain: external,
        status: 'published',
        contacts: [
          { kind: 'website', uri: 'https://seller.example.com/external' },
        ],
      });
      expect(dnsFetch).toHaveBeenCalledTimes(1);
      for (let i = 1; i <= 12; i++) {
        const check = await send('tools/call', {
          name: 'domain_sale_signal',
          arguments: { domain: i + '.example.com' },
        });
        if (i === 12) expect((await check.json()).result.isError).toBe(true);
      }
      expect(dnsFetch).toHaveBeenCalledTimes(12);
      expect(
        (await fetchGateway('/api/agent/listings/' + external)).status,
      ).toBe(404);
    } finally {
      vi.unstubAllGlobals();
    }

    const tenant = await mf.getWorker('tenant2');
    expect(
      (
        await tenant.fetch(
          origin + '/platform-internal/agent-listing?domain=working.io',
        )
      ).status,
    ).toBe(403);
    delete env.AGENT_CATALOG_ENABLED;
    expect((await send('tools/list', {})).status).toBe(404);
  });

  it('keeps the verified buyer thread through the packaged tenant after withdrawal', async () => {
    env.AGENT_CATALOG_ENABLED = 'true';
    const listing = await publish(2, 'working.io', offerDraft);
    await refreshAgentCatalog(env);
    const publicTerms = await (await fetchGateway(listingPath)).json();
    const snapshot = (await readPublicSale(dbs[2], 'working.io'))!;
    expect(publicTerms.revision).toBe(snapshot.revision);
    const seller = await SalesStore.from({
      DB: dbs[2],
      DOMBOT_SECRET: btoa('x'.repeat(32)),
    });
    const inbox = new SalesInquiryStore(seller, origin + '/w/' + ids[2]);
    const offer = {
      observedRevision: snapshot.revision,
      idempotencyKey: crypto.randomUUID(),
      name: 'Synthetic buyer',
      email: 'buyer@example.com',
      message: 'Offer for the catalog fixture.',
      offer: { amount: '950', currency: 'USD' },
      website: '',
      turnstileToken: 'fixture',
    };
    const receipt = await inbox.intake(offer, snapshot);
    expect(await inbox.intake(offer, snapshot)).toEqual(receipt);
    const [mail] = await inbox.lease();
    const verification = new URL(mail.mail.url);
    const confirmed = await fetchGateway(verification.pathname + '/confirm', {
      method: 'POST',
      headers: { Origin: origin },
    });
    expect(confirmed.status).toBe(303);
    const threadPath = confirmed.headers.get('Location')!;
    expect(threadPath).toMatch(new RegExp('^/w/' + ids[2] + '/t/'));
    expect(await (await fetchGateway(threadPath)).text()).toContain(
      'Awaiting seller review',
    );
    expect(
      (await fetchGateway(threadPath.replace(ids[2], ids[1]))).status,
    ).toBe(403);

    await inbox.message(receipt.id, {
      direction: 'reply',
      revision: (await inbox.lead(receipt.id)).revision,
      body: 'Thanks. Could you share your timeline?',
      idempotencyKey: crypto.randomUUID(),
    });
    await seller.unpublish(listing, (await seller.get(listing)).revision);
    expect((await fetchGateway(listingPath)).status).toBe(404);
    const search = await (
      await fetchGateway('/api/agent/listings?q=payments')
    ).json();
    expect(search.listings).toEqual([]);
    const thread = await fetchGateway(threadPath);
    expect(thread.status).toBe(200);
    const html = await thread.text();
    expect(html).toContain('Seller replied');
    expect(html).toContain('Thanks. Could you share your timeline?');
  });

  it('serves updated prices after explicit review and uses an opaque filter-bound cursor', async () => {
    env.AGENT_CATALOG_ENABLED = 'true';
    const id = await publish(2, 'working.io', offerDraft);
    await publish(2, 'sorted-first.example.com', offerDraft);
    const first = await (
      await fetchGateway('/api/agent/listings?limit=1')
    ).json();
    expect(
      first.listings.map((item: { domain: string }) => item.domain),
    ).toEqual(['sorted-first.example.com']);
    expect(first.nextCursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(first.nextCursor).not.toContain('sorted-first.example.com');
    expect(
      (
        await fetchGateway(
          '/api/agent/listings?limit=1&q=unrelated&cursor=' + first.nextCursor,
        )
      ).status,
    ).toBe(400);
    const second = await (
      await fetchGateway(
        '/api/agent/listings?limit=1&cursor=' + first.nextCursor,
      )
    ).json();
    expect(
      second.listings.map((item: { domain: string }) => item.domain),
    ).toEqual(['working.io']);

    const store = await SalesStore.from({
      DB: dbs[2],
      DOMBOT_SECRET: btoa('x'.repeat(32)),
    });
    const saved = await store.get(id);
    const askingPrice = { amount: '1600.55', currency: 'USD' };
    const revision = await store.save(
      {
        ...saved.draft,
        priceSource: {
          kind: 'override',
          price: askingPrice,
          reason: 'Updated asking price',
        },
      },
      saved.revision,
    );
    expect(await (await fetchGateway(listingPath)).json()).toMatchObject({
      askingPrice: override,
    });
    const review = await store.prepare([{ id, revision }], observation);
    await new PublicDomainDirectory(control).reserve(ids[2], {
      domain: 'working.io',
      listing: id,
      revision: review.items[0].after.revision,
    });
    expect((await fetchGateway(listingPath)).status).toBe(404);
    await store.publish(review.id, observation);
    expect(await (await fetchGateway(listingPath)).json()).toMatchObject({
      askingPrice,
    });
  });

  it('requires the current reviewed revision and forwards structured offers through existing Sales intake', async () => {
    env.AGENT_CATALOG_ENABLED = 'true';
    const listingId = await publish(2, 'working.io', offerDraft);
    const { revision } = await (await fetchGateway(listingPath)).json();
    const id = crypto.randomUUID();
    const data = {
      intent: 'offer',
      observedRevision: revision,
      idempotencyKey: crypto.randomUUID(),
      name: 'Fixture buyer',
      email: 'buyer@example.com',
      turnstileToken: 'fixture-token',
      offer: override,
    };
    const post = (body: object, caller = origin) =>
      fetchGateway(listingPath + '/inquiries', {
        method: 'POST',
        headers: {
          Origin: caller,
          'Content-Type': 'application/json',
          'cf-connecting-ip': '203.0.113.1',
        },
        body: JSON.stringify(body),
      });
    const dispatch = vi.fn(async (request: Request) => {
      const input = await request.json();
      expect(input).toMatchObject({
        offer: override,
        turnstileToken: 'fixture-token',
        observedRevision: revision,
      });
      return Response.json(
        { id, status: 'verification-pending' },
        { status: 202 },
      );
    });
    syntheticIntake = dispatch;
    // Opening an inquiry URL is a read. It must not consume the ten
    // submission slots for this buyer or record a lead.
    for (let i = 0; i < 11; i++) {
      const link = await fetchGateway(
        listingPath + '/inquiries?email=discard',
        { headers: { Accept: 'text/html', 'cf-connecting-ip': '203.0.113.1' } },
      );
      expect(link.status).toBe(303);
      expect(link.headers.get('location')).toBe(
        origin + '/working.io?from=agent#inquiry-confirmation',
      );
    }
    const read = await fetchGateway(listingPath + '/inquiries');
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      method: 'POST',
      buyerVerificationRequired: true,
    });
    expect(dispatch).not.toHaveBeenCalled();
    expect((await post(data, 'https://other.example.com')).status).toBe(403);
    expect(
      (await post({ ...data, observedRevision: crypto.randomUUID() })).status,
    ).toBe(409);
    expect(dispatch).not.toHaveBeenCalled();
    expect((await post(data)).status).toBe(202);
    expect((await post(data)).status).toBe(202);
    expect(dispatch).toHaveBeenCalledTimes(2);
    const counted = await control
      .prepare(
        "SELECT count(*) AS hits FROM agent_catalog_events WHERE event='offer' AND receipt=?",
      )
      .bind(id)
      .first<{ hits: number }>();
    expect(counted?.hits).toBe(1);
    await dbs[2]
      .prepare(
        `
      INSERT INTO sales_leads(id,listing_id,request_hash,payload_hash,email_hash,revision,verification,created_at,updated_at,sealed)
      VALUES(?,?,'request','payload','email',?,'verified',0,0,'fixture')
    `,
      )
      .bind(id, listingId, revision)
      .run();
    const evidence = crypto.randomUUID();
    await dbs[2].batch([
      dbs[2]
        .prepare(
          "INSERT INTO sales_events(id,listing_id,lead_id,kind,created_at,sealed) VALUES(?,?,?,'outcome',?,'fixture')",
        )
        .bind(evidence, listingId, id, Date.now()),
      dbs[2]
        .prepare(
          "INSERT INTO sales_journey_receipts(event,receipt) VALUES('sale-evidence-linked',?)",
        )
        .bind(evidence),
    ]);

    const user = crypto.randomUUID();
    const token = 'a'.repeat(64);
    await control.batch([
      control
        .prepare(
          "INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,'fixture',?)",
        )
        .bind(user, 'owner@example.com', ids[2], Date.now()),
      control
        .prepare(
          'INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)',
        )
        .bind(await tokenHash(token), user, Date.now() + 3600_000),
    ]);
    const ownerPage = () =>
      fetchGateway('/account/agent-listings', {
        headers: { Cookie: '__Host-dd_session=' + token },
      });
    const dashboard = await ownerPage();
    expect(dashboard.status).toBe(200);
    expect(await dashboard.text()).toContain('1 email-verified offers');
    await dbs[2]
      .prepare("UPDATE sale_drafts SET availability='sold' WHERE id=?")
      .bind(listingId)
      .run();
    expect((await fetchGateway(listingPath)).status).toBe(404);
    expect(await (await ownerPage()).text()).toContain(
      '<strong>1</strong><span>Linked sale evidence</span>',
    );
  });
});

it.skipIf(!process.env.DOMBOT_UI_QA_TOOLS)(
  'qualifies the referral handoff and Sales Inbox in desktop and mobile Chrome',
  async () => {
    const workspace = ids[2];
    const domain =
      'referral-qa-' + crypto.randomUUID().slice(0, 8) + '.example';
    const store = await SalesStore.from({
      DB: dbs[2],
      DOMBOT_SECRET: btoa('x'.repeat(32)),
    });
    const inbox = new SalesInquiryStore(store, origin + '/w/' + workspace);
    const directory = new PublicDomainDirectory(control);
    const browserGateway = await mf.getWorker('referral-browser-gateway');
    const request = (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      headers.set('CF-Connecting-IP', '192.0.2.82');
      return browserGateway.fetch(url, {
        ...init,
        headers,
        redirect: 'manual',
      });
    };
    const initialPrice = { amount: '4200.55', currency: 'USD' };
    const revisedPrice = { amount: '4500.30', currency: 'USD' };
    const buyer = 'browser-referral-buyer@fixture.invalid';
    const reviewer = crypto.randomUUID();
    const email = 'browser-referral-seller@fixture.invalid';
    const accounts = new Accounts(control, env.AUTH_PEPPER);
    let listing: string | undefined;
    const evidence = { checks: [], passed: false };
    const browser = await launchReferralBrowser(process.env.DOMBOT_UI_QA_TOOLS);
    try {
      await runReferralQualification(
        browser,
        {
          async prepare() {
            await control
              .prepare(
                "INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,'synthetic-browser',?)",
              )
              .bind(reviewer, email, workspace, Date.now())
              .run();
            await control
              .prepare(
                'INSERT INTO sales_verified_recipients(workspace_id,email_hash,verified_at) VALUES(?,?,?)',
              )
              .bind(workspace, recipientEmailHash(env, email), Date.now())
              .run();
            const token = await accounts.newSession({
              id: reviewer,
              email,
              workspace_id: workspace,
              label: 'Synthetic seller',
              credentialHash: 'synthetic-browser',
            });
            expect(token).toBeTruthy();
            listing = await publish(2, domain, {
              mode: 'offer',
              priceSource: {
                kind: 'override',
                price: initialPrice,
                reason: 'Synthetic fixture',
              },
            });
            return {
              synthetic: true,
              source: execFileSync('git', ['rev-parse', 'HEAD'], {
                encoding: 'utf8',
              }).trim(),
              origin,
              domain,
              buyer,
              workspace,
              initialPrice,
              revisedPrice,
              partnerToken: partnerFixture.AGENT_REFERRAL_PARTNER_TOKEN,
              partnerName: partnerFixture.AGENT_REFERRAL_PARTNER_NAME,
              request,
              trackReceipt() {},
              async signIn(context) {
                await context.addCookies([
                  {
                    name: '__Host-dd_session',
                    value: token!,
                    url: origin,
                    secure: true,
                    httpOnly: true,
                  },
                ]);
              },
              async browserTransport(context) {
                await context.route('**/*', async (route) => {
                  const issued = route.request();
                  const target = new URL(issued.url());
                  if (target.hostname === 'challenges.cloudflare.com') {
                    return route.fulfill({
                      contentType: 'text/javascript',
                      body: `
                  window.turnstile={render(widget,{callback}){const input=document.createElement('input');input.type='hidden';input.name='cf-turnstile-response';input.value='staging-fixture-token';widget.append(input);callback();return 'fixture'},remove(){},reset(){}};
                  window.salesChallengeReady();
                `,
                    });
                  }
                  if (target.origin !== origin) return route.abort();
                  const response = await request(target.href, {
                    method: issued.method(),
                    headers: await issued.allHeaders(),
                    body: issued.postDataBuffer() ?? undefined,
                  });
                  return route.fulfill({
                    status: response.status,
                    headers: Object.fromEntries(response.headers),
                    body: Buffer.from(await response.arrayBuffer()),
                  });
                });
              },
              async verification(receipt: string) {
                const item = (await inbox.lease()).find(
                  (mail) =>
                    mail.leadId === receipt && mail.kind === 'verification',
                );
                expect(item).toBeDefined();
                return item!.mail.url;
              },
              async counts(receipt: string) {
                expect(
                  await dbs[2]
                    .prepare(
                      'SELECT id FROM sales_leads WHERE id=? AND listing_id=?',
                    )
                    .bind(receipt, listing)
                    .first('id'),
                ).toBe(receipt);
                expect(
                  await control
                    .prepare(
                      'SELECT receipt FROM agent_referral_receipts WHERE receipt=? AND listing_id=?',
                    )
                    .bind(receipt, listing)
                    .first('receipt'),
                ).toBe(receipt);
                return {
                  cases: await dbs[2]
                    .prepare(
                      'SELECT count(*) AS n FROM sales_leads WHERE listing_id=?',
                    )
                    .bind(listing)
                    .first('n'),
                  attributions: await control
                    .prepare(
                      'SELECT count(*) AS n FROM agent_referral_receipts WHERE listing_id=?',
                    )
                    .bind(listing)
                    .first('n'),
                };
              },
              async reprice(nextPrice: typeof revisedPrice) {
                const saved = await store.get(listing!);
                const revision = await store.save(
                  {
                    ...saved.draft,
                    priceSource: {
                      kind: 'override',
                      price: nextPrice,
                      reason: 'Revised fixture price',
                    },
                  },
                  saved.revision,
                );
                const review = await store.prepare(
                  [{ id: listing!, revision }],
                  observation,
                );
                await directory.reserve(workspace, {
                  domain,
                  listing: listing!,
                  revision: review.items[0].after.revision,
                });
                await store.publish(review.id, observation);
              },
              async withdraw() {
                const saved = await store.get(listing!);
                await store.unpublish(listing!, saved.revision);
              },
            };
          },
          async cleanup() {
            if (listing) {
              await control.batch([
                ...[
                  'agent_referral_receipts',
                  'agent_referral_optins',
                  'agent_catalog_events',
                  'agent_catalog_index',
                  'agent_catalog_search',
                  'public_domain_routes',
                ].map((table) =>
                  control
                    .prepare('DELETE FROM ' + table + ' WHERE domain=?')
                    .bind(domain),
                ),
              ]);
              await dbs[2].batch([
                dbs[2]
                  .prepare('DELETE FROM sales_leads WHERE listing_id=?')
                  .bind(listing),
                dbs[2]
                  .prepare('DELETE FROM sale_drafts WHERE id=?')
                  .bind(listing),
              ]);
            }
            await control
              .prepare('DELETE FROM users WHERE id=?')
              .bind(reviewer)
              .run();
            const cases = await dbs[2]
              .prepare(
                'SELECT count(*) AS n FROM sales_leads WHERE listing_id=?',
              )
              .bind(listing ?? '')
              .first('n');
            const attributions = await control
              .prepare(
                'SELECT count(*) AS n FROM agent_referral_receipts WHERE domain=?',
              )
              .bind(domain)
              .first('n');
            expect({ cases, attributions }).toEqual({
              cases: 0,
              attributions: 0,
            });
            return { cases, attributions };
          },
        },
        evidence,
      );
    } finally {
      await browser.close();
      console.info(JSON.stringify(evidence));
    }
  },
  120000,
);
