import { expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { sealPlatformKey } from './platform-keys';
import { workspaceConnection } from './workspaces';
import { portfolioReader } from './mobile-portfolio';
import { verifyGatewayRequest } from '../shared/gateway-proof';
const id = crypto.randomUUID(),
  owner = crypto.randomUUID(),
  key = crypto.randomUUID();
const snapshot = { portfolio: null, pricing: {}, detail: {} };
const cache = {
  snapshot,
  imports: {},
  accounts: [],
  events: [],
  sales: [],
  listings: [],
};
async function fixture(mode: 'new' | 'previous' | 'denied' | 'invalid') {
  const paths: string[] = [];
  const env = {
    WORKSPACES: JSON.stringify([{ id, binding: 'WORKSPACE_0', label: 'Test' }]),
    GATEWAY_KEYS: JSON.stringify({ [id]: key }),
    CONTROL_DB: {
      prepare() {
        return {
          bind() {
            return { first: async () => null };
          },
        };
      },
    },
    WORKSPACE_0: {
      async fetch(req: Request) {
        const proof = await verifyGatewayRequest(key, id, req);
        expect(proof?.owner).toBe(owner);
        const path = new URL(req.url).pathname;
        paths.push(path);
        if (path === '/api/mobile-portfolio') {
          if (mode === 'previous')
            return Response.json({ error: 'Unknown method' }, { status: 404 });
          if (mode === 'denied')
            return Response.json({ error: 'Denied' }, { status: 403 });
          if (mode === 'invalid') return Response.json({ imports: {} });
          return Response.json(cache);
        }
        if (path === '/sales/listings')
          return Response.json({ items: [], cursor: null });
        return Response.json({
          result:
            path === '/api/hydrateFromCache'
              ? snapshot
              : path === '/api/getImportedDomains'
                ? {}
                : [],
        });
      },
    },
  } as unknown as HostedEnv;
  const reader = await portfolioReader(env, { id: owner, workspace_id: id });
  return { paths, read: () => reader!.holdings() };
}
it('uses one snapshot instead of six reads while preserving old deployment compatibility', async () => {
  const current = await fixture('new'),
    previous = await fixture('previous');
  expect((await current.read()).portfolio).toEqual(
    (await previous.read()).portfolio,
  );
  expect(current.paths).toEqual(['/api/mobile-portfolio', '/sales/listings']);
  expect(previous.paths).toHaveLength(8);
});
it.each(['denied', 'invalid'] as const)(
  'never retries through legacy methods for %s results',
  async (mode) => {
    const f = await fixture(mode);
    await expect(f.read()).rejects.toThrow();
    expect(f.paths).toEqual(['/api/mobile-portfolio']);
  },
);

it('resolves the enabled deployment in one read, without bypassing qualification or reusing another workspace key', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE workspaces (id TEXT PRIMARY KEY,enabled INTEGER);');
    db.exec(
      readFileSync('hosted/migrations/0009_platform_workspaces.sql', 'utf8'),
    );
    const pepper = crypto.randomUUID();
    const box = await sealPlatformKey(pepper, id, key);
    db.prepare('INSERT INTO workspaces VALUES(?,1)').run(id);
    db.prepare(
      'INSERT INTO platform_workspaces (workspace_id,database_id,gateway_key_box,engine_version,created_at) VALUES(?,?,?,?,?)',
    ).run(id, 'database', box, 'fixture', Date.now());
    let reads = 0;
    const service = { fetch: async () => new Response('fixture') };
    const env = {
      WORKSPACES: '[]',
      AUTH_PEPPER: pepper,
      PLATFORM_ENABLED: 'true',
      DISPATCHER: {
        get: (name: string) => {
          expect(name).toBe('dombot-wfp-' + id);
          return service;
        },
      },
      CONTROL_DB: {
        prepare(sql: string) {
          return {
            bind(workspace: string) {
              return {
                async first() {
                  reads++;
                  return db.prepare(sql).get({ '1': workspace }) ?? null;
                },
              };
            },
          };
        },
      },
    } as unknown as HostedEnv;
    expect(await workspaceConnection(env, id)).toBeNull();
    db.exec('UPDATE platform_workspaces SET qualified_at=1');
    reads = 0;
    expect(await workspaceConnection(env, id)).toEqual({ service, key });
    expect(reads).toBe(1);
    db.exec('UPDATE workspaces SET enabled=0');
    expect(await workspaceConnection(env, id)).toBeNull();
    db.exec('UPDATE workspaces SET enabled=1');
    db.prepare('UPDATE platform_workspaces SET gateway_key_box=?').run(
      await sealPlatformKey(pepper, crypto.randomUUID(), key),
    );
    await expect(workspaceConnection(env, id)).rejects.toThrow();
  } finally {
    db.close();
  }
});
