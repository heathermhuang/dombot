import { expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { PROOF_HEADER, signGatewayRequest } from '../shared/gateway-proof';

it('reads a fixed portfolio snapshot under one owner admission, with no caller-selected methods', async () => {
  const workspace = crypto.randomUUID(),
    owner = crypto.randomUUID(),
    key = crypto.randomUUID();
  const script = (
    await build({
      stdin: {
        resolveDir: process.cwd(),
        contents: `
 import worker from './src/worker/index';
 import {D1DocStore} from './src/worker/storage/d1-doc-store';
 const original=D1DocStore.prototype.loadAll;
 let loads=0;
 D1DocStore.prototype.loadAll=function(...args){loads++;return original.apply(this,args)};
 export default {async fetch(req,env,ctx){
 loads=0;
 const res=await worker.fetch(req,env,ctx);
 const result=new Response(res.body,res);result.headers.set('x-test-loads',String(loads));return result;
 }}`,
      },
      bundle: true,
      write: false,
      platform: 'browser',
      target: 'es2022',
      format: 'esm',
      external: ['cloudflare:sockets'],
    })
  ).outputFiles[0].text;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      script,
      d1Databases: ['DB'],
      bindings: {
        DOMBOT_AUTH: 'gateway',
        DOMBOT_NOTIFICATION_V1: 'true',
        DOMBOT_GATEWAY_SECRET: key,
        DOMBOT_WORKSPACE_ID: workspace,
        DOMBOT_SECRET: Buffer.from(
          crypto.getRandomValues(new Uint8Array(32)),
        ).toString('base64'),
      },
      outboundService: () => new Response(null, { status: 403 }),
      serviceBindings: { ASSETS: () => new Response(null, { status: 404 }) },
    }),
  );
  try {
    const db = await mf.getD1Database('DB');
    for (const f of readdirSync('migrations')
      .filter((f) => f.endsWith('.sql'))
      .sort())
      await db.exec(
        readFileSync('migrations/' + f, 'utf8')
          .replace(/^--.*$/gm, '')
          .replace(/\n/g, ' '),
      );
    const send = async (
      subject: string | null,
      audience = workspace,
      payload: object = {},
      origin = 'https://workspace.internal',
      method = 'mobile-portfolio',
    ) => {
      const url = 'https://workspace.internal/api/' + method;
      const init = {
        method: 'POST',
        headers: new Headers({
          Origin: origin,
          'Content-Type': 'application/json',
        }),
        body: JSON.stringify(payload),
      };
      init.headers.set(
        PROOF_HEADER,
        await signGatewayRequest(
          key,
          audience,
          subject,
          new Request(url, init),
        ),
      );
      return mf.dispatchFetch(url, {
        ...init,
        headers: Object.fromEntries(init.headers),
      });
    };
    expect((await send(null)).status).toBe(401);
    expect((await send(owner, crypto.randomUUID())).status).toBe(401);
    expect(
      (await send(owner, workspace, {}, 'https://other.invalid')).status,
    ).toBe(403);
    const ok = await send(owner);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toContain('no-store');
    expect(ok.headers.get('x-test-loads')).toBe('1');
    const data = (await ok.json()) as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual([
      'accounts',
      'events',
      'imports',
      'listings',
      'sales',
      'salesEnabled',
      'snapshot',
    ]);
    expect(data.snapshot).toEqual({ portfolio: null, pricing: {}, detail: {} });
    expect(data.imports).toEqual({});
    expect(data.salesEnabled).toBe(false);
    expect(JSON.stringify(data)).not.toContain(key);
    const rows = [
      {
        line: 1,
        domain: 'manual.example',
        registration: { expirationDate: '2027-02-02', autoRenew: false },
      },
      { line: 2, domain: 'undated.example' },
    ];
    const saved = await send(
      owner,
      workspace,
      { args: [rows, { importId: 'mobile-test-existing-holdings' }] },
      undefined,
      'importDomains',
    );
    expect(saved.status).toBe(200);
    const checkExpiry = (payload: object, subject: string | null = owner) =>
      send(subject, workspace, payload, undefined, 'registry-expiries');
    const review = {
      mode: 'check',
      names: ['manual.example', 'undated.example', 'absent.example'],
    };
    expect((await checkExpiry(review, null)).status).toBe(401);
    const reviewed = await (
      await checkExpiry(review)
    ).json<{ eligible: { domain: string; addedAt: number }[] }>();
    expect(reviewed.eligible.map((e) => e.domain)).toEqual(['undated.example']);
    const item = { ...reviewed.eligible[0], date: '2090-03-05' };
    expect(
      (
        await checkExpiry({
          mode: 'save',
          items: [item, { ...item, domain: 'absent.example' }],
        })
      ).status,
    ).toBe(409);
    expect((await checkExpiry({ mode: 'save', items: [item] })).status).toBe(
      200,
    );
    expect(
      (
        await checkExpiry({
          mode: 'save',
          items: [{ ...item, date: '2090-03-06' }],
        })
      ).status,
    ).toBe(409);
    const expires = new Date(Date.now() + 10 * 86400000)
      .toISOString()
      .slice(0, 10);
    const due = Array.from({ length: 43 }, (_, i) => ({
      line: i + 1,
      domain: 'due' + i + '.example',
      registration: { expirationDate: expires, autoRenew: false },
    }));
    const added = await send(
      owner,
      workspace,
      { args: [due, { importId: 'mobile-test-upcoming-holdings' }] },
      undefined,
      'importDomains',
    );
    expect(added.status).toBe(200);
    const decisions = async (query: string, subject: string | null = owner) => {
      const url =
        'https://workspace.internal/notifications/decisions?timeZone=UTC' +
        query;
      const headers = {
        [PROOF_HEADER]: await signGatewayRequest(
          key,
          workspace,
          subject,
          new Request(url),
        ),
      };
      return mf.dispatchFetch(url, { headers });
    };
    expect((await decisions('&limit=1000', null)).status).toBe(403);
    const web = await decisions('');
    expect(web.status).toBe(200);
    const first = await web.json<{ items: unknown[]; count: number }>();
    expect(first.items).toHaveLength(20);
    expect(
      (await (await decisions('&limit=1001')).json<{ items: unknown[] }>())
        .items,
    ).toHaveLength(20);
    const batch = await decisions('&limit=1000');
    expect(batch.headers.get('x-test-loads')).toBe('1');
    const all = await batch.json<{ items: unknown[]; count: number }>();
    expect(all.count).toBeGreaterThanOrEqual(43);
    expect(all.items).toHaveLength(all.count);
    expect(all.items.slice(0, 20)).toEqual(first.items);
    const combined = await send(owner);
    const legacy = await send(
      owner,
      workspace,
      { args: [] },
      undefined,
      'getImportedDomains',
    );
    const { result } = await legacy.json<{ result: Record<string, unknown> }>();
    expect(Object.keys(result).sort()).toEqual([
      ...due.map((row) => row.domain).sort(),
      'manual.example',
      'undated.example',
    ]);
    expect(
      (await combined.json<{ imports: Record<string, unknown> }>()).imports,
    ).toEqual(result);
    expect(combined.headers.get('x-test-loads')).toBe('1');
    expect(
      (await send(owner, workspace, { method: 'getRegistrarCredentials' }))
        .status,
    ).toBe(400);
  } finally {
    await mf.dispose();
  }
}, 30000);
