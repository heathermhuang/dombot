import { expect, it } from 'vitest';
import { build } from 'esbuild';
import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
it('keeps unexpected API error details out of responses and logs', async () => {
  const script = (
    await build({
      stdin: {
        resolveDir: process.cwd(),
        contents: `
 import {buildAuthConfig,createSession,SESSION_COOKIE} from './src/worker/auth.ts';
 import {parseRootSecret} from './src/worker/keys.ts';
 import worker from './src/worker/index.ts';
 import {D1DocStore} from './src/worker/storage/d1-doc-store.ts';
 import {webApi} from './src/worker/api.ts';
 let sentinel;
 let copied=false;
 console.error=(...args)=>{if(args.some(arg=>String(arg).includes(sentinel)))copied=true};
 webApi.ping.handler=async()=>{throw new Error('https://example.invalid/?key='+sentinel)};
 export default {async fetch(req,env,ctx){
 copied=false;
 sentinel=crypto.randomUUID();
 if(new URL(req.url).searchParams.has('hydrate')){
 D1DocStore.prototype.loadAll=async()=>{throw new Error(sentinel)};
 }
 const cfg=await buildAuthConfig(env,parseRootSecret(env.DOMBOT_SECRET));
 req=new Request(req); req.headers.set('cookie',SESSION_COOKIE+'='+await createSession(cfg.sessionKey));
 const response=await worker.fetch(req,env,ctx);
 const body=await response.text();
 return Response.json({status:response.status,log:copied,body:body.includes(sentinel)});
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
        DOMBOT_AUTH: 'password',
        DOMBOT_PASSWORD: crypto.randomUUID(),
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
    for (const file of readdirSync('migrations')
      .filter((x) => x.endsWith('.sql'))
      .sort())
      await db.exec(
        readFileSync('migrations/' + file, 'utf8')
          .replace(/^--.*$/gm, '')
          .replace(/\n/g, ' '),
      );
    for (const suffix of ['', '?hydrate']) {
      const r = await mf.dispatchFetch(
        'https://local.example/api/ping' + suffix,
        {
          method: 'POST',
          headers: {
            Origin: 'https://local.example',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ args: [] }),
        },
      );
      expect(await r.json()).toEqual({ status: 500, log: false, body: false });
    }
  } finally {
    await mf.dispose();
  }
}, 30_000);
