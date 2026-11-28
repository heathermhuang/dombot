import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { openTenantDocuments } from './storage/d1-doc-store';
import type { DocStore } from '../core/storage/doc-store';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
let runtime: Miniflare;
let dnssecReads = 0;
let documents: DocStore;

type Mode = 'read' | 'read-disabled' | 'before-write' | 'write-receipt';
let gate:
  | {
      mode: Mode;
      entered: PromiseWithResolvers<void>;
      release: PromiseWithResolvers<void>;
      sends: number;
    }
  | undefined;
const root = new Uint8Array(32).fill(8);
const cloudflareId = 'b'.repeat(32);
beforeAll(async () => {
  const compiled = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
      import {DynadotDnsSetup} from './src/worker/dynadot-dns-setup';
      import {LanderHosting} from './src/hosted/lander-hosting';
      import {LanderCloudflare} from './src/core/services/lander-cloudflare';
      import {LanderDynadot} from './src/core/services/lander-dynadot';
      import {LanderDnsError} from './src/core/services/lander-dns-connection';
      import {D1ReadGuard,openTenantDocuments} from './src/worker/storage/d1-doc-store';
      import {MemoryDocStore} from './src/core/storage/doc-store';
      import {configureStore,hydrateStores} from './src/core/storage/namespace';
      import {createAccount} from './src/core/services/accounts';
      let cachedDocuments;
      export default {async fetch(request, env) {
        try {
          const url = new URL(request.url), path = url.pathname; const transport = url.searchParams.has('explicit') ? fetch : undefined;
          if (path === '/hosting') return Response.json(await new LanderHosting(env,transport).zoneCall('/custom_hostnames'));
          if (path === '/cached-authority') {
            cachedDocuments ??= await openTenantDocuments(env.DB, new Uint8Array(32).fill(8));
            configureStore(cachedDocuments.store);
            await hydrateStores();
            const lease = new D1ReadGuard(env.DB, () => env.DB.prepare('SELECT 1'));
            return Response.json(await new LanderCloudflare('cloudflare',transport,lease).call('/zones','POST'));
          }
          if (path.startsWith('/authority/')) {
            const mode = url.searchParams.get('mode');
            const db = mode === 'before-write' ? new Proxy(env.DB, {
              get(target, property) {
                if (property === 'batch') return async (statements) => {
                  await fetch('https://fixture-gate.internal/pause');
                  return target.batch(statements);
                };
                const value = Reflect.get(target, property, target);
                return typeof value === 'function' ? value.bind(target) : value;
              },
            }) : env.DB;
            const { store } = await openTenantDocuments(db, new Uint8Array(32).fill(8));
            configureStore(store);
            await hydrateStores();
            const method = mode.startsWith('read') ? 'GET' : 'POST';
            const lease = new D1ReadGuard(db, () => db.prepare('SELECT 1'));
            const result = path.endsWith('cloudflare')
              ? await new LanderCloudflare('cloudflare',transport,lease).call('/zones',method)
              : await new LanderDynadot('dynadot',transport,lease).call('fixture.example','/records',method);
            return Response.json({ result });
          }
          configureStore(new MemoryDocStore()); await hydrateStores();
          if(path === '/cloudflare') {
            await createAccount('cloudflare','Synthetic',{apiToken:'fixture-token',accountId:'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'},undefined,'cloudflare');
            return Response.json(await new LanderCloudflare('cloudflare',transport).call('/zones'));
          }
          await createAccount('dynadot','Synthetic',{apiKey:'fixture-key',apiSecret:'fixture-secret'},undefined,'dynadot');
          return Response.json(await new DynadotDnsSetup({...env,DYNDNS_SETUP_FIXTURE:JSON.stringify({workspace:env.DOMBOT_WORKSPACE_ID,domain:'fixture.example',accountId:'dynadot',requestId:'22222222-2222-4222-8222-222222222222',expiresAt:Date.now()+3600000})},transport).inspect());
        } catch(error) {
          return Response.json(error instanceof LanderDnsError
            ? { error: error.message, code: error.code, uncertain: error.uncertain }
            : { error: error.message }, {status:500});
        }
      }};`,
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    external: ['cloudflare:*', 'node:*'],
  });
  runtime = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      workers: [
        {
          name: 'lander-default-fetch',
          modules: true,
          script: compiled.outputFiles[0].text,
          compatibilityDate: '2026-09-09',
          compatibilityFlags: ['nodejs_compat'],
          d1Databases: { DB: 'runtime-fetch' },
          bindings: {
            DOMBOT_WORKSPACE_ID: '11111111-1111-4111-8111-111111111111',
            DOMBOT_SECRET: btoa(
              String.fromCharCode(...new Uint8Array(32).fill(8)),
            ),
            SALES_CF_ZONE_ID: 'a'.repeat(32),
            SALES_CF_API_TOKEN: 'fixture-token',
            SALES_CNAME_TARGET: 'origin.example',
          },
          outboundService: async (request) => {
            const u = new URL(request.url);
            if (gate) {
              if (u.hostname !== 'fixture-gate.internal') gate.sends++;
              if (
                u.hostname === 'fixture-gate.internal' ||
                gate.mode !== 'before-write'
              ) {
                gate.entered.resolve();
                await gate.release.promise;
              }
              if (u.hostname === 'fixture-gate.internal')
                return new Response(null);
              return u.hostname === 'api.cloudflare.com'
                ? Response.json({
                    success: true,
                    result: ['synthetic receipt'],
                  })
                : Response.json({ code: 200, data: ['synthetic receipt'] });
            }
            if (
              u.hostname === 'api.cloudflare.com' &&
              request.method === 'POST'
            )
              return Response.json({
                success: true,
                result: ['synthetic receipt'],
              });
            expect(request.method).toBe('GET');
            if (u.hostname === 'cloudflare-dns.com') {
              dnssecReads++;
              return Response.json({ Status: 0 });
            }
            if (u.hostname === 'api.cloudflare.com')
              return Response.json({ success: true, result: [] });
            expect(u.hostname).toBe('api.dynadot.com');
            const ns = {
              nameserver_list: [
                { server_name: 'a.dns.park.io' },
                { server_name: 'b.dns.park.io' },
              ],
            };
            const data = u.pathname.endsWith('/nameservers')
              ? ns
              : u.pathname.endsWith('/dnssec')
                ? { dnssec_info_list: [] }
                : { glue_info: { glue_type: 'NAME_SERVERS', ...ns } };
            return Response.json({ code: 200, data });
          },
        },
      ],
    }),
  );
  const db = await runtime.getD1Database('DB', 'lander-default-fetch');
  await db.exec(
    readFileSync('migrations/0001_docs.sql', 'utf8')
      .replace(/^--.*$/gm, '')
      .replace(/\n/g, ' '),
  );
  ({ store: documents } = await openTenantDocuments(db, root));
}, 30000);
afterAll(async () => runtime?.dispose());
it.each(['', '?explicit=1'])(
  'runs the native DNS preflight using ambient Worker fetch %s, with no registrar mutation',
  async (query) => {
    const before = dnssecReads;
    const r = await runtime.dispatchFetch(
      'https://fixture.internal/setup' + query,
    );
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ preflight: { ready: true } });
    expect(dnssecReads).toBe(before + 1);
  },
  20000,
);
it.each(['', '?explicit=1'])(
  'reads lander hosting through ambient Worker fetch %s',
  async (query) => {
    const r = await runtime.dispatchFetch(
      'https://fixture.internal/hosting' + query,
    );
    expect(await r.json()).toMatchObject({ result: [] });
    expect(r.status).toBe(200);
  },
);
it.each(['', '?explicit=1'])(
  'reads the Cloudflare DNS adapter through ambient Worker fetch %s',
  async (query) => {
    const r = await runtime.dispatchFetch(
      'https://fixture.internal/cloudflare' + query,
    );
    expect(await r.json()).toEqual({ success: true, result: [] });
    expect(r.status).toBe(200);
  },
);

it('admits a same-database lease with tenant documents reused across Worker requests', async () => {
  await documents.put('registrar-credentials', 'cloudflare', {
    apiToken: 'synthetic',
    accountId: cloudflareId,
  });
  for (let request = 0; request < 2; request++) {
    const result = await runtime.dispatchFetch(
      'https://fixture.internal/cached-authority',
    );
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({
      success: true,
      result: ['synthetic receipt'],
    });
  }
});

describe.each(['cloudflare', 'dynadot'] as const)(
  '%s native DNS admission',
  (provider) => {
    it.each([
      'read',
      'read-disabled',
      'before-write',
      'write-receipt',
    ] as const)(
      'binds the %s to the captured connection',
      async (mode) => {
        const original =
          provider === 'cloudflare'
            ? { apiToken: 'synthetic-before', accountId: cloudflareId }
            : { apiKey: 'synthetic-before', apiSecret: 'fixture-secret' };
        const replacement =
          provider === 'cloudflare'
            ? { ...original, apiToken: 'synthetic-after' }
            : { ...original, apiKey: 'synthetic-after' };
        await documents.put('registrar-credentials', provider, original);
        const test = {
          mode,
          entered: Promise.withResolvers<void>(),
          release: Promise.withResolvers<void>(),
          sends: 0,
        };
        gate = test;
        const request = runtime.dispatchFetch(
          `https://fixture.internal/authority/${provider}?mode=${mode}`,
        );
        try {
          await Promise.race([
            test.entered.promise,
            request.then(() => {
              throw new Error('Expected native DNS to pause.');
            }),
          ]);
          if (mode === 'read-disabled')
            await documents.put('registrars', 'disabled', [provider]);
          else
            await documents.put('registrar-credentials', provider, replacement);
          test.release.resolve();
          const response = await request;
          const result = await response.json();
          if (mode === 'write-receipt') {
            expect(response.status).toBe(200);
            expect(result).toMatchObject(
              provider === 'cloudflare'
                ? { result: { result: ['synthetic receipt'] } }
                : { result: ['synthetic receipt'] },
            );
          } else {
            expect(response.status).toBe(500);
            expect(result).toMatchObject({
              code: 'DNS_CONNECTION',
              uncertain: false,
            });
          }
          expect(test.sends).toBe(mode === 'before-write' ? 0 : 1);
        } finally {
          test.release.resolve();
          await Promise.allSettled([request]);
          gate = undefined;
          if (mode === 'read-disabled')
            await documents.delete('registrars', 'disabled');
        }
      },
      12000,
    );
  },
);
