import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { expect, it } from 'vitest';

it('links the two hosted scanner pages to the app and leaves non-HTML alone', async () => {
  const result = await build({
    entryPoints: ['src/hosted/scanner-worker.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    external: ['cloudflare:*', 'node:*'],
  });
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      workers: [
        {
          name: 'scanner',
          modules: true,
          script: result.outputFiles[0].text,
          compatibilityDate: '2026-10-08',
          compatibilityFlags: ['nodejs_compat'],
        },
      ],
    }),
  );
  try {
    for (const path of ['/', '/listing-check']) {
      const response = await runtime.dispatchFetch(
        'https://scan.domains.domains' + path,
      );
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(text).toContain('href="https://domains.domains/#mobile"');
      expect(text).toContain('Source · AGPL');
    }
    const missing = await runtime.dispatchFetch(
      'https://scan.domains.domains/missing',
    );
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe('Not found');
  } finally {
    await runtime.dispose();
  }
}, 20000);
