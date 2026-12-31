import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { expect, it } from 'vitest';

it('checks public availability in Workers and reuses the result across requests', async () => {
  const result = await build({
    stdin: {
      contents: `import {appleAvailable} from './src/hosted/mobile-downloads';
      export default {async fetch(){
        const work = [];
        const shown = await appleAvailable(task => work.push(task));
        await Promise.all(work);
        return Response.json(shown);
      }};`,
      resolveDir: process.cwd(),
    },
    bundle: true,
    format: 'esm',
    write: false,
  });
  const requests: string[] = [];
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      workers: [
        {
          name: 'store-check',
          modules: true,
          script: result.outputFiles[0].text,
          compatibilityDate: '2026-09-09',
          outboundService: async (request) => {
            requests.push(request.url);
            return Response.json({
              results: [
                {
                  trackId: 6852303903,
                  bundleId: 'domains.domains.mobile',
                  kind: 'software',
                },
              ],
            });
          },
        },
      ],
    }),
  );
  try {
    const check = async () =>
      (await runtime.dispatchFetch('https://domains.domains/support')).json();
    expect(await check()).toBe(false);
    expect(await check()).toBe(true);
    expect(requests).toEqual([
      'https://itunes.apple.com/lookup?id=6852303903&country=sg',
    ]);
  } finally {
    await runtime.dispose();
  }
}, 30000);
