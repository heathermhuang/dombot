import { createHmac } from 'node:crypto';
import {
  refreshManagedDomainCount,
  managedDomainTotal,
} from './managed-domain-count';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Miniflare, convertV4MiniflareOptions, Request } from 'miniflare';
import { build } from 'esbuild';
import { readFileSync, readdirSync } from 'node:fs';
import { tokenHash } from './crypto';
import { signGatewayRequest, PROOF_HEADER } from '../shared/gateway-proof';
import {
  adminSnapshotSchema,
  summarizeAdmin,
  failureCode,
  failedInRun,
} from './admin-metrics';
import { aggregateAdmin, isAdmin } from './admin';
import gatewayWorker from './gateway';
import type {
  Domain,
  DomainEvent,
  ImportedDomain,
  RegistrarMeta,
} from '../shared/ipc';

const workspace = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const key = 'test-admin-gateway-key-'.repeat(3);
const tokens = {
  admin: 'a'.repeat(64),
  user: 'b'.repeat(64),
  old: 'c'.repeat(64),
};
let mf: Miniflare, db: D1Database, gateway: Fetcher, tenant: Fetcher;
async function call(
  path: string,
  who: keyof typeof tokens | null = 'admin',
  method = 'GET',
  body?: Record<string, string>,
  origin = 'http://localhost',
) {
  return gateway.fetch(
    new Request('http://localhost' + path, {
      method,
      redirect: 'manual',
      headers: {
        Origin: origin,
        ...(who ? { Cookie: `dd_session=${tokens[who]}` } : {}),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body ? new URLSearchParams(body) : undefined,
    }),
  );
}
beforeAll(async () => {
  const bundle = async (entry: string) =>
    (
      await build({
        entryPoints: [entry],
        bundle: true,
        write: false,
        platform: 'node',
        format: 'esm',
        external: ['cloudflare:*'],
        logLevel: 'silent',
      })
    ).outputFiles[0].text;
  const [gateScript, tenantScript] = await Promise.all([
    bundle('src/hosted/gateway.ts'),
    bundle('src/hosted/tenant.ts'),
  ]);
  mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      workers: [
        {
          name: 'gateway',
          modules: true,
          script: gateScript,
          compatibilityDate: '2026-09-09',
          compatibilityFlags: ['nodejs_compat'],
          d1Databases: { CONTROL_DB: 'admin-control' },
          serviceBindings: { WORKSPACE_0: 'tenant' },
          bindings: {
            AUTH_PEPPER: 'synthetic-pepper'.repeat(4),
            WORKSPACES: JSON.stringify([
              {
                id: workspace,
                binding: 'WORKSPACE_0',
                label: 'Admin portfolio',
              },
            ]),
            GATEWAY_KEYS: JSON.stringify({ [workspace]: key }),
            ADMIN_USER_IDS: '["admin"]',
          },
        },
        {
          name: 'tenant',
          modules: true,
          script: tenantScript,
          compatibilityDate: '2026-09-09',
          compatibilityFlags: ['nodejs_compat'],
          d1Databases: { DB: 'admin-tenant' },
          durableObjects: {
            WORKSPACE_COORDINATOR: {
              className: 'WorkspaceCoordinator',
              useSQLite: true,
            },
          },
          serviceBindings: { ASSETS: () => new Response('assets') },
          bindings: {
            DOMBOT_AUTH: 'gateway',
            DOMBOT_SECRET: btoa('synthetic-test-root-key-32-bytes!!'),
            DOMBOT_GATEWAY_SECRET: key,
            DOMBOT_WORKSPACE_ID: workspace,
            DOMBOT_PUBLIC_BASE_PATH: `/w/${workspace}`,
          },
        },
      ],
    }),
  );
  db = (await mf.getD1Database(
    'CONTROL_DB',
    'gateway',
  )) as unknown as D1Database;
  const sql = (path: string) =>
    readFileSync(path, 'utf8')
      .replace(/^--.*$/gm, '')
      .replace(/\n/g, ' ');
  for (const file of readdirSync('hosted/migrations')
    .filter((f) => f.endsWith('.sql'))
    .sort())
    await db.exec(sql('hosted/migrations/' + file));
  const tdb = await mf.getD1Database('DB', 'tenant');
  await tdb.exec(sql('migrations/0001_docs.sql'));
  await tdb.exec(sql('migrations/0002_publication.sql'));
  await tdb
    .prepare('INSERT INTO docs(ns,key,value,updated_at) VALUES(?,?,?,?)')
    .bind(
      'imported-domains',
      'private-holding.test',
      JSON.stringify({
        addedAt: Date.now(),
        updatedAt: Date.now(),
        registrar: null,
      }),
      Date.now(),
    )
    .run();
  for (const [id, w] of [
    ['admin', workspace],
    ['user', other],
  ]) {
    await db
      .prepare('INSERT INTO workspaces(id,label) VALUES(?,?)')
      .bind(w, id)
      .run();
    await db
      .prepare(
        'INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,?,?)',
      )
      .bind(id, id + '@example.test', w, 'private-password-hash', Date.now())
      .run();
  }
  for (const [name, token] of Object.entries(tokens))
    await db
      .prepare(
        'INSERT INTO sessions(token_hash,user_id,expires_at,authenticated_at,auth_method) VALUES(?,?,?,?,?)',
      )
      .bind(
        await tokenHash(token),
        name === 'user' ? 'user' : 'admin',
        Date.now() + 86400_000,
        name === 'old' ? Date.now() - 600_000 : Date.now(),
        'password',
      )
      .run();
  gateway = await mf.getWorker('gateway');
  tenant = await mf.getWorker('tenant');
}, 60_000);
afterAll(async () => {
  await mf?.dispose();
});

describe('restricted admin with real gateway, coordinator and isolated D1', () => {
  it('counts a shared holding once and replaces the public total only after a complete refresh', async () => {
    const now = Date.now();
    const first = 'private-holding.test';
    let extra = true;
    const synthetic = async (request: globalThis.Request) => {
      const { key } = (await request.json()) as { key: string };
      const names = extra ? [first, 'other.example'] : [first];
      return Response.json({
        fingerprints: names.map((name) =>
          createHmac('sha256', key).update(name).digest('hex'),
        ),
      });
    };
    const env = {
      CONTROL_DB: db,
      AUTH_PEPPER: 'synthetic-pepper'.repeat(4),
      WORKSPACES: JSON.stringify([
        { id: workspace, binding: 'WORKSPACE_0', label: 'First' },
        { id: other, binding: 'WORKSPACE_1', label: 'Second' },
      ]),
      GATEWAY_KEYS: JSON.stringify({ [workspace]: key, [other]: key }),
      WORKSPACE_0: tenant,
      WORKSPACE_1: { fetch: synthetic },
      CANONICAL_ORIGIN: 'https://localhost',
    } as unknown as HostedEnv;
    await refreshManagedDomainCount(env, now);
    expect(await managedDomainTotal(db, now)).toBe(2);
    const html = await (
      await gatewayWorker.fetch(
        new globalThis.Request('https://localhost/'),
        env,
      )
    ).text();
    expect(html).toContain('2 unique domains managed');
    expect(html).not.toContain(first);
    const later = now + 16 * 60_000;
    await expect(
      refreshManagedDomainCount(
        {
          ...env,
          WORKSPACE_1: {
            fetch: async () => new Response(null, { status: 503 }),
          },
        } as HostedEnv,
        later,
      ),
    ).rejects.toThrow();
    expect(await managedDomainTotal(db, later)).toBe(2);
    extra = false;
    await refreshManagedDomainCount(env, later);
    expect(await managedDomainTotal(db, later)).toBe(1);
    expect(
      await db
        .prepare('SELECT COUNT(*) FROM managed_domain_seen')
        .first('COUNT(*)'),
    ).toBe(0);
    expect(await managedDomainTotal(db, later + 61 * 60_000)).toBeNull();
  });

  it('reconciles overlapping portfolios over multiple ticks and restarts when the eligible roster changes', async () => {
    const now = Date.now() + 2 * 3600_000;
    const additional = Array.from({ length: 11 }, () => crypto.randomUUID());
    const ids = [workspace, other, ...additional];
    const env = {
      CONTROL_DB: db,
      AUTH_PEPPER: key,
      GATEWAY_KEYS: JSON.stringify(
        Object.fromEntries(ids.map((id) => [id, key])),
      ),
      WORKSPACES: JSON.stringify(
        ids.map((id, i) => ({
          id,
          binding: 'WORKSPACE_' + i,
          label: 'Fixture',
        })),
      ),
    } as HostedEnv;
    const portfolios = [
      Array.from({ length: 990 }, (_, i) => 'owned-' + i + '.test'),
      Array.from({ length: 683 }, (_, i) => 'owned-' + i + '.test'),
      Array.from({ length: 160 }, (_, i) => 'separate-' + i + '.test'),
    ];
    for (const [index, id] of ids.entries()) {
      if (index >= 2)
        await db.batch([
          db
            .prepare("INSERT INTO workspaces(id,label) VALUES(?,'Fixture')")
            .bind(id),
          db
            .prepare(
              "INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,'test',?)",
            )
            .bind(id, id + '@example.test', id, now),
        ]);
      Reflect.set(env, 'WORKSPACE_' + index, {
        fetch: async (req: globalThis.Request) => {
          const { key } = (await req.json()) as { key: string };
          return Response.json({
            fingerprints: (portfolios[index] ?? []).map((n) =>
              createHmac('sha256', key).update(n).digest('hex'),
            ),
          });
        },
      });
    }
    try {
      await Promise.all([
        refreshManagedDomainCount(env, now),
        refreshManagedDomainCount(env, now),
      ]);
      expect(await managedDomainTotal(db, now)).toBeNull();
      await refreshManagedDomainCount(env, now + 120000);
      expect(await managedDomainTotal(db, now + 120000)).toBe(1150);
      const later = now + 20 * 60_000;
      portfolios[0].pop();
      await refreshManagedDomainCount(env, later);
      await db
        .prepare('UPDATE workspaces SET enabled=0 WHERE id=?')
        .bind(additional[0])
        .run();
      await refreshManagedDomainCount(env, later + 120000);
      expect(await managedDomainTotal(db, later + 120000)).toBe(989);
    } finally {
      for (const id of additional)
        await db.batch([
          db.prepare('DELETE FROM users WHERE id=?').bind(id),
          db.prepare('DELETE FROM workspaces WHERE id=?').bind(id),
        ]);
      await db.prepare('DELETE FROM managed_domain_total').run();
    }
  });

  it('authorizes only the workspace theme script on script-free operator pages', async () => {
    const { createHash } = await import('node:crypto');
    const { workspaceThemeIntegrity, workspaceThemePath } =
      await import('./workspace-theme');
    const response = await call('/admin');
    expect(
      response.headers
        .get('Content-Security-Policy')
        ?.split(';')
        .map((s) => s.trim())
        .filter((s) => s.startsWith('script-src')),
    ).toEqual([`script-src '${workspaceThemeIntegrity}'`]);
    expect(await response.text()).toContain(
      `src="${workspaceThemePath}" integrity="${workspaceThemeIntegrity}"`,
    );
    const script = await call(workspaceThemePath, null);
    expect(script.status).toBe(200);
    expect(
      'sha256-' +
        createHash('sha256')
          .update(await script.text())
          .digest('base64'),
    ).toBe(workspaceThemeIntegrity);
    const publicPage = await call('/security', null);
    expect(publicPage.headers.get('Content-Security-Policy')).not.toContain(
      workspaceThemeIntegrity,
    );
    expect(await publicPage.text()).not.toContain(workspaceThemePath);
  });
  it('denies anonymous and normal-user access and requires fresh authentication', async () => {
    expect((await call('/admin', null)).headers.get('location')).toBe(
      '/login?next=%2Fadmin',
    );
    expect((await call('/admin', 'user')).status).toBe(403);
    expect((await call('/admin/users/admin', 'user')).status).toBe(403);
    expect((await call('/admin', 'old')).headers.get('location')).toBe(
      '/account/reauth?next=%2Fadmin',
    );
  });
  it('fails closed on absent or malformed operator allowlists', () => {
    const user = { id: 'admin', email: '', workspace_id: workspace, label: '' };
    expect(isAdmin({} as HostedEnv, user)).toBe(false);
    expect(isAdmin({ ADMIN_USER_IDS: 'admin' } as HostedEnv, user)).toBe(false);
    expect(isAdmin({ ADMIN_USER_IDS: '["admin",3]' } as HostedEnv, user)).toBe(
      false,
    );
  });
  it('shows unknown counts before observation and does not leak portfolio or credentials', async () => {
    const response = await call('/admin');
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(html).toContain('Unknown');
    expect(html).toContain('2 enabled');
    expect(html).not.toContain('private-holding.test');
    expect(html).not.toContain('private-password-hash');
  });
  it('rejects cross-origin refresh and customer access to the private observation endpoint', async () => {
    expect(
      (
        await call(
          '/admin/refresh',
          'admin',
          'POST',
          {},
          'https://foreign.test',
        )
      ).status,
    ).toBe(403);
    expect(
      (await call(`/w/${workspace}/platform-internal/admin-snapshot`)).status,
    ).toBe(404);
    expect(
      (await tenant.fetch('http://localhost/platform-internal/admin-snapshot'))
        .status,
    ).toBe(403);
    const request = new Request(
      'http://localhost/platform-internal/admin-snapshot',
    );
    request.headers.set(
      PROOF_HEADER,
      await signGatewayRequest(key, workspace, 'admin', request),
    );
    expect((await tenant.fetch(request)).status).toBe(403);
  });
  it('observes imported holdings through the real engine and leaves unavailable users unknown', async () => {
    const response = await call('/admin/refresh', 'admin', 'POST', {});
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toContain(
      'refreshed=1&unavailable=1',
    );
    const row = await db
      .prepare('SELECT snapshot FROM admin_snapshots WHERE workspace_id=?')
      .bind(workspace)
      .first<{ snapshot: string }>();
    const value = adminSnapshotSchema.parse(JSON.parse(row!.snapshot));
    expect(value.owned).toBe(1);
    expect(value.imported).toBe(1);
    expect(value.accounts).toEqual([]);
    expect(row!.snapshot).not.toContain('private-holding.test');
    const html = await (await call('/admin/users/admin')).text();
    expect(html).toContain('Owned: 1');
    const unknown = await (await call('/admin/users/user')).text();
    expect(unknown).toContain('No observation yet');
    expect(
      await db.prepare('SELECT COUNT(*) n FROM admin_audit').first('n'),
    ).toBeGreaterThan(0);
  });
  it('health probes storage and exposes the bounded scope', async () => {
    const response = await call('/health', null);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      scope: 'gateway-storage',
    });
  });
  it('returns unavailable health when storage fails instead of a fixed OK', async () => {
    const env = {
      CONTROL_DB: {
        prepare() {
          throw Error('storage unavailable');
        },
      },
    } as unknown as HostedEnv;
    const response = await gatewayWorker.fetch(
      new globalThis.Request('http://localhost/health'),
      env,
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      ok: false,
      scope: 'gateway-storage',
    });
  });
  it('records sync outcomes after the engine consumes the request, without recursive observation events', async () => {
    const request = new Request('http://localhost/api/listPortfolio', {
      method: 'POST',
      headers: {
        Origin: 'http://localhost',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ args: [true] }),
    });
    request.headers.set(
      PROOF_HEADER,
      await signGatewayRequest(key, workspace, 'admin', request),
    );
    expect((await tenant.fetch(request)).status).toBe(200);
    await call('/admin/refresh', 'admin', 'POST', { q: 'admin' });
    const row = await db
      .prepare('SELECT snapshot FROM admin_snapshots WHERE workspace_id=?')
      .bind(workspace)
      .first<{ snapshot: string }>();
    expect(
      adminSnapshotSchema.parse(JSON.parse(row!.snapshot)).operations,
    ).toMatchObject([{ kind: 'sync', status: 'ok', code: 'none' }]);
    expect(
      await db
        .prepare('SELECT unavailable FROM admin_snapshots WHERE workspace_id=?')
        .bind(other)
        .first('unavailable'),
    ).toBe(1);
  });
  it('uses the same case-insensitive account selection for the list and refresh', async () => {
    const list = await call('/admin?q=%20ADMIN%40EXAMPLE.TEST%20');
    expect(list.status).toBe(200);
    const html = await list.text();
    expect(html).toContain(
      'href="/admin/users/admin?from=q%3DADMIN%2540EXAMPLE.TEST"',
    );
    expect(html).not.toContain('href="/admin/users/user');

    const refresh = await call('/admin/refresh', 'admin', 'POST', {
      q: ' ADMIN@EXAMPLE.TEST ',
    });
    expect(refresh.status).toBe(303);
    expect(refresh.headers.get('Location')).toBe(
      '/admin?q=ADMIN%40EXAMPLE.TEST&offset=0&refreshed=1&unavailable=0',
    );
  });
  it('refreshes the same accounts shown in the attention filter', async () => {
    await call('/admin/refresh', 'admin', 'POST', {});
    const list = await call('/admin?state=attention');
    const html = await list.text();
    expect(html).toContain('href="/admin/users/user?from=state%3Dattention"');
    expect(html).not.toContain('href="/admin/users/admin');
    const detail = await call('/admin/users/user?from=state%3Dattention');
    expect(await detail.text()).toContain('href="/admin?state=attention"');
    const refresh = await call('/admin/refresh', 'admin', 'POST', {
      state: 'attention',
    });
    expect(refresh.headers.get('Location')).toContain(
      'refreshed=0&unavailable=1&state=attention',
    );
  });
  it('escapes user content, supports search and returns 404 for missing users', async () => {
    await db
      .prepare('UPDATE users SET email=? WHERE id=?')
      .bind('<script>alert(1)</script>@test', 'user')
      .run();
    const html = await (await call('/admin?q=script')).text();
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect((await call('/admin/users/missing')).status).toBe(404);
  });
});

describe('admin metric meaning', () => {
  it('reads legacy recovery snapshots and preserves new restriction deadlines for owner/admin status', () => {
    const legacy = summarizeAdmin(
      [],
      {},
      [],
      [
        {
          name: 'dynadot',
          accountId: 'a',
          configured: true,
          enabled: true,
          sync: {
            domainCount: 666,
            lastSyncedAt: 100,
            lastError: 'rate limit',
            recovery: { state: 'failed', attempts: 3 },
          },
        } as RegistrarMeta,
      ],
      1440,
      [],
      1000,
    );
    expect(adminSnapshotSchema.parse(legacy).accounts[0].recovery).toEqual({
      state: 'failed',
      attempts: 3,
    });
    const restriction = {
      state: 'open' as const,
      scope: 'global' as const,
      reason: 'failed_request_ip' as const,
      probes: 0,
      notBefore: 1800000,
    };
    legacy.accounts[0].recovery = {
      state: 'deferred',
      attempts: 3,
      retryAt: restriction.notBefore,
      restriction,
    };
    expect(adminSnapshotSchema.parse(legacy).accounts[0]).toMatchObject({
      domains: 666,
      lastSyncedAt: 100,
      recovery: { restriction, retryAt: 1800000 },
    });
  });
  it('deduplicates names within a user and keeps sold names held at the registrar owned until transfer', () => {
    const domains = [
      { domainName: 'one.test', source: 'registrar' },
      { domainName: 'ONE.test', source: 'registrar' },
      { domainName: 'sold.test', source: 'registrar' },
    ] as Domain[];
    const imported = {
      'one.test': { addedAt: 1 },
      'two.test': { addedAt: 1 },
    } as Record<string, ImportedDomain>;
    const events = [
      { id: '1', domain: 'sold.test', type: 'sold' },
    ] as DomainEvent[];
    const s = summarizeAdmin(domains, imported, events, [], 1440, []);
    expect(s).toMatchObject({ owned: 3, imported: 1, archived: 0 });
  });
  it('classifies failures without persisting secret messages and preserves failed, never and disabled states', () => {
    const meta = ['failed', 'never', 'disabled', 'stale'].map((state, n) => ({
      name: 'dynadot',
      configured: true,
      enabled: state !== 'disabled',
      sync: {
        domainCount: n,
        lastSyncedAt: state === 'never' ? null : 1,
        lastError:
          state === 'failed' ? '429 https://secret.test/?key=private' : null,
      },
    })) as RegistrarMeta[];
    const s = summarizeAdmin([], {}, [], meta, 60, [], 200_000_000);
    expect(s.accounts.map((a) => a.state)).toEqual([
      'failed',
      'never',
      'disabled',
      'stale',
    ]);
    expect(JSON.stringify(s)).not.toContain('private');
    expect(failureCode('proxy timed out')).toBe('network');
  });
  it('classifies imported ownership at the supplied metric snapshot time', () => {
    const at = Date.parse('2026-01-20T00:00:00Z');
    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse('2026-11-27T00:00:00Z'));
    try {
      const imported = {
        'import.test': {
          registrar: null,
          expirationDate: '2026-01-19',
          addedAt: at,
          updatedAt: null,
        },
      };
      expect(summarizeAdmin([], imported, [], [], 60, [], at)).toMatchObject({
        at,
        owned: 1,
        imported: 1,
      });
    } finally {
      clock.mockRestore();
    }
  });
  it('keeps unknown, stale and disabled users separate from observed totals', () => {
    const s = summarizeAdmin([], {}, [], [], 1440, [], 1);
    const rows = [1, 2, 3].map((n) => ({
      id: String(n),
      email: '',
      workspace_id: '',
      created_at: 0,
      enabled: n === 3 ? 0 : 1,
      snapshot: n === 2 ? null : JSON.stringify({ ...s, owned: 7 }),
      observed_at: 1,
    }));
    expect(aggregateAdmin(rows, 2_000_000)).toMatchObject({
      users: 3,
      observed: 1,
      unknown: 1,
      stale: 1,
      owned: 7,
    });
  });
});

it('restricts retained sync diagnostics to the freshly authenticated sole admin', async () => {
  expect((await call('/admin/sync-monitor', 'user')).status).toBe(403);
  expect((await call('/admin/sync-monitor', 'old')).status).toBe(303);
  expect((await call('/admin/sync-monitor', null)).status).toBe(303);
  const response = await call('/admin/sync-monitor');
  expect(response.status).toBe(200);
  expect(await response.text()).toContain(
    'Successful retries do not erase retained failures',
  );
});

it('shows only a fresh admin the targeted user inventory and audits the read', async () => {
  for (const who of ['user', 'old', null] as const)
    expect((await call('/admin/users/admin/domains', who)).status).toBe(
      who === 'user' ? 403 : 303,
    );
  const response = await call('/admin/users/admin/domains');
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const html = await response.text();
  expect(html).toContain('private-holding.test');
  expect(html).toContain('Known annual renewal subtotal');
  expect(html).toContain('Unknown price');
  expect(html).not.toContain('private-password-hash');
  const audit = await db
    .prepare(
      'SELECT actor_id,target_user_id FROM admin_audit WHERE target_user_id=? ORDER BY created_at DESC LIMIT 1',
    )
    .bind('admin')
    .first();
  expect(audit).toMatchObject({ actor_id: 'admin', target_user_id: 'admin' });
  const values = (
    await db
      .prepare('SELECT snapshot FROM admin_snapshots')
      .all<{ snapshot: string }>()
  ).results;
  expect(JSON.stringify(values)).not.toContain('private-holding.test');
});
it('does not substitute zero when the inventory cannot be reached', async () => {
  const response = await call('/admin/users/user/domains');
  expect(response.status).toBe(503);
  expect(await response.text()).toContain(
    'no domains or prices have been replaced with zero',
  );
});

it('renders dated portal provenance through the actual admin inventory route', async () => {
  const tdb = await mf.getD1Database('DB', 'tenant');
  const observedAt = Date.now() - 2 * 86400_000;
  for (const [ns, key, value] of [
    [
      'imported-domains',
      'portal-holding.test',
      { addedAt: observedAt, updatedAt: observedAt, registrar: 'godaddy' },
    ],
    [
      'registrar-portal-quotes',
      'godaddy:portal-holding.test',
      { renewal: 45.5, currency: 'USD', observedAt },
    ],
  ] as const) {
    await tdb
      .prepare('INSERT INTO docs(ns,key,value,updated_at) VALUES(?,?,?,?)')
      .bind(ns, key, JSON.stringify(value), Date.now())
      .run();
  }
  try {
    const response = await call('/admin/users/admin/domains?q=portal-holding');
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('Registrar portal snapshot');
    expect(html).toContain('USD 45.50');
    expect(html).toContain('Stale quote');
    expect(html).toContain(new Date(observedAt).toISOString().slice(0, 10));
  } finally {
    await tdb
      .prepare('DELETE FROM docs WHERE (ns=? AND key=?) OR (ns=? AND key=?)')
      .bind(
        'imported-domains',
        'portal-holding.test',
        'registrar-portal-quotes',
        'godaddy:portal-holding.test',
      )
      .run();
  }
});

it('limits analytics to recently verified admins and excludes internal activity', async () => {
  const { activityAction, activityReport, recordActivity } =
    await import('./activity');
  const env = { CONTROL_DB: db, ADMIN_USER_IDS: '["admin"]' } as HostedEnv;
  expect(activityAction('getRevisions', 200)).toBeUndefined();
  expect(activityAction('importDomains', 503)).toBe('import_error');
  expect(activityAction('connectRegistrarAccount', 401)).toBeUndefined();
  for (const id of ['admin', 'user', 'user'])
    await recordActivity(env, id, 'open');
  await recordActivity(env, 'user', 'open', Date.now() - 7 * 86400000);
  const report = await activityReport(env);
  expect(report.counts).toMatchObject({
    daily: 1,
    weekly: 1,
    returning_users: 1,
  });
  expect(report.actions).toEqual([{ action: 'open', users: 1, hits: 2 }]);
  expect((await call('/admin/analytics', 'user')).status).toBe(403);
  expect((await call('/admin/analytics', 'old')).status).toBe(303);
  const r = await call('/admin/analytics');
  expect(r.status).toBe(200);
  expect(r.headers.get('cache-control')).toContain('no-store');
  const html = await r.text();
  expect(html).toContain('Usage and operations');
  expect(html).not.toContain('private-holding.test');
  expect(html).not.toContain('user@example.test');
});

it('reads only the signed-in portfolio for health and recovery', async () => {
  expect((await call('/account/health', null)).status).toBe(303);
  const own = await call('/account/health');
  expect(own.status).toBe(200);
  expect(await own.text()).toContain('private-holding.test');
  const foreign = await call('/account/health?workspace=' + workspace, 'user');
  expect(await foreign.text()).not.toContain('private-holding.test');
});

it('distinguishes never-synced empty holdings, missing observations and failed account syncs', async () => {
  const { healthPage } = await import('./portfolio-health');
  const { adminInventorySchema, adminInventoryQuerySchema } =
    await import('../shared/admin-inventory');
  const empty = adminInventorySchema.parse({
    at: Date.now(),
    available: false,
    owned: 0,
    archived: 0,
    unobservedAccounts: 0,
    failedAccounts: 0,
    staleAccounts: 0,
    priced: 0,
    unpriced: 0,
    ambiguous: 0,
    stalePrices: 0,
    totals: [],
    matched: 0,
    rows: [],
    query: adminInventoryQuerySchema.parse({}),
  });
  expect(healthPage(workspace, empty)).toContain('Resume import');
  const gap = healthPage(
    workspace,
    { ...empty, available: true, owned: 1, priced: 1 },
    true,
  );
  expect(gap).toContain('Your registrar could not quote every renewal');
  expect(gap).toContain('href="/account/renewal-capture"');
  expect(
    healthPage(workspace, { ...empty, available: true, owned: 1, priced: 1 }),
  ).not.toContain('could not quote every renewal');
  expect(healthPage(workspace, { ...empty, unobservedAccounts: 1 })).toContain(
    'Check the connection',
  );
  expect(healthPage(workspace, null)).toContain('Inventory unavailable');
  expect(healthPage(workspace, null)).not.toContain('Resume import');
});

it('suppresses small samples and deduplicates material weekly changes', async () => {
  const { declines, checkPortfolioSignals } =
    await import('./portfolio-signals');
  expect(
    declines([{ week: 1, signups: 9, activated: 4, publishers: 1 }]),
  ).toEqual([]);
  expect(
    declines([
      { week: 1, signups: 12, activated: 6, publishers: 0 },
      { week: 0, signups: 12, activated: 2, publishers: 0 },
    ]),
  ).toHaveLength(1);
  const now = Date.parse('2026-12-21T00:17:00Z');
  const env = {
    CONTROL_DB: db,
    ADMIN_USER_IDS: '["admin"]',
    OPS_TELEGRAM_QUEUE: {},
  } as HostedEnv;
  await db
    .prepare('INSERT OR IGNORE INTO ops_telegram_settings(id) VALUES(1)')
    .run();
  for (let i = 0; i < 10; i++) {
    const id = 'weekly' + i;
    await db.batch([
      db.prepare('INSERT INTO workspaces(id,label) VALUES(?,?)').bind(id, id),
      db
        .prepare('INSERT INTO users VALUES(?,?,?,?,?)')
        .bind(id, id + '@example.test', id, 'dummy', now - 12 * 86400000),
    ]);
  }
  try {
    await checkPortfolioSignals(env, now);
    await checkPortfolioSignals(env, now);
    expect(
      await db
        .prepare(
          "SELECT count(*) n FROM ops_telegram_events WHERE kind='adoption'",
        )
        .first('n'),
    ).toBe(1);
  } finally {
    await db.exec(
      "DELETE FROM users WHERE id LIKE 'weekly%'; DELETE FROM workspaces WHERE id LIKE 'weekly%';",
    );
  }
});

it('keeps the rejection on the account without reporting failed operations during a hold', () => {
  const account = {
    configured: true,
    enabled: true,
    sync: {
      authentication: { state: 'paused' },
      lastError: 'HTTP 401',
      lastErrorAt: 300,
    },
  } as RegistrarMeta;
  expect(failedInRun(account, 299)).toBe(true);
  expect(failedInRun(account, 301)).toBe(false);
  account.sync.authentication = { state: 'retry', retryAt: 500 };
  expect(failedInRun(account, 350)).toBe(false);
});
