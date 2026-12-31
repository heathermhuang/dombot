import { it, expect } from 'vitest';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
it('checks premium status in workerd and never follows external redirects', async () => {
  const bundle = await build({
    stdin: {
      contents: `import {comparePrice} from './src/core/services/renewal-evidence';
 export default {async fetch(req){
  try {return Response.json(await comparePrice({registrar:'dynadot',domain:'sample.app'}))}
  catch {return new Response(null,{status:502})}
 }}`,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false,
  });
  let redirect = false;
  const calls: string[] = [];
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: '2026-10-01',
      outboundService: async (req) => {
        calls.push(req.url);
        return redirect
          ? Response.redirect('https://other.invalid/')
          : Response.json({
              domain: 'sample.app',
              premium: true,
              checkedAt: new Date(),
            });
      },
    }),
  );
  try {
    const first = await mf.dispatchFetch('https://test.invalid/');
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ premium: true });
    redirect = true;
    expect((await mf.dispatchFetch('https://test.invalid/')).status).toBe(502);
    expect(calls).toEqual(
      Array(2).fill(
        'https://www.cheapest.domains/api/v1/availability?name=sample&tld=app',
      ),
    );
  } finally {
    await mf.dispose();
  }
}, 20000);
