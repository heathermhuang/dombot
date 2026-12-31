import { expect, it } from 'vitest';
import { build } from 'esbuild';
import { exportPKCS8, generateKeyPair } from 'jose';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

it('sends APNs and FCM from workerd without following provider redirects', async () => {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `import { directDelivery } from './src/hosted/mobile-delivery';
        export default {async fetch(request, env) {
          const platform = new URL(request.url).pathname;
          const token = platform === '/ios' ? 'apns:' + 'ab'.repeat(32) : 'fcm:' + 'x'.repeat(140);
          try { return Response.json(await directDelivery(env, token, 'test')); }
          catch { return Response.json('unavailable'); }
        }}`,
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'es2022',
  });
  const key = async (alg: string) =>
    exportPKCS8((await generateKeyPair(alg, { extractable: true })).privateKey);
  const apple = 'api.push.apple.com',
    oauth = 'oauth2.googleapis.com',
    firebase = 'fcm.googleapis.com';
  const calls: string[] = [];
  let redirect = '';
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      workers: [
        {
          name: 'mobile-delivery-test',
          modules: true,
          script: bundle.outputFiles[0].text,
          compatibilityDate: '2026-09-09',
          compatibilityFlags: ['nodejs_compat', 'global_fetch_strictly_public'],
          bindings: {
            MOBILE_APNS: JSON.stringify({
              keyId: 'TEST000001',
              teamId: 'KAN26DP8R6',
              privateKey: await key('ES256'),
            }),
            MOBILE_FCM: JSON.stringify({
              project_id: 'domains-mobile',
              client_email:
                'domains-push@domains-mobile.iam.gserviceaccount.com',
              private_key: await key('RS256'),
            }),
          },
          outboundService: async (req) => {
            const host = new URL(req.url).hostname;
            calls.push(host);
            if (host === redirect)
              return new Response(null, {
                status: 307,
                headers: { location: 'https://unrelated.invalid/' },
              });
            if (host === apple) return new Response(null, { status: 200 });
            if (host === oauth)
              return Response.json({
                access_token: 'test-only',
                expires_in: 3600,
              });
            if (host === firebase)
              return Response.json({
                name: 'projects/domains-mobile/messages/test',
              });
            return new Response(null, { status: 400 });
          },
        },
      ],
    }),
  );
  const send = async (path: string) =>
    (await runtime.dispatchFetch('https://example.test/' + path)).json();
  try {
    redirect = oauth;
    expect(await send('android')).toBe('unavailable');
    redirect = '';
    expect(await send('android')).toBe('accepted');
    expect(await send('ios')).toBe('accepted');
    redirect = apple;
    expect(await send('ios')).toBe('failed');
    redirect = firebase;
    expect(await send('android')).toBe('failed');
    expect(calls).toEqual([oauth, oauth, firebase, apple, apple, firebase]);
  } finally {
    await runtime.dispose();
  }
}, 15000);
