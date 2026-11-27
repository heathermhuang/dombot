import { readFileSync, readdirSync } from 'node:fs';
import { build } from 'esbuild';
import { expect, it } from 'vitest';
import {
  CONNECTION_RESULT_CONTRACT,
  CONNECTION_RESULT_HEADER,
} from '../shared/connection-contract';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

it('publishes a verified connection and its credentials as one D1 write', async () => {
  const origin = 'https://selfhost.example';
  const password = 'synthetic-registrar-runtime-password';
  const bundled = await build({
    entryPoints: ['src/worker/index.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    external: ['cloudflare:sockets'],
  });
  let validations = 0;
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      workers: [
        {
          name: 'selfhost',
          modules: true,
          script: bundled.outputFiles[0].text,
          d1Databases: { DB: 'registrar-connection-runtime' },
          bindings: {
            DOMBOT_AUTH: 'password',
            DOMBOT_PASSWORD: password,
            DOMBOT_SECRET: btoa(
              String.fromCharCode(...new Uint8Array(32).fill(10)),
            ),
          },
          serviceBindings: { ASSETS: () => new Response('synthetic assets') },
          outboundService: (request: Request) => {
            const url = new URL(request.url);
            expect(url.origin).toBe('https://api.dynadot.com');
            expect(url.pathname).toBe('/restful/v2/accounts/info');
            expect(request.method).toBe('GET');
            validations++;
            return Response.json({ code: 200, data: { account_info: {} } });
          },
        },
      ],
    }),
  );

  try {
    const db = await runtime.getD1Database('DB', 'selfhost');
    for (const name of readdirSync('migrations')
      .filter((file) => file.endsWith('.sql'))
      .sort())
      await db.exec(
        readFileSync('migrations/' + name, 'utf8')
          .replace(/^--.*$/gm, '')
          .replace(/\n/g, ' '),
      );
    const worker = await runtime.getWorker('selfhost');
    const call = (path: string, body: unknown, cookie?: string) =>
      worker.fetch(origin + path, {
        method: 'POST',
        headers: {
          Referer: origin + '/',
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '192.0.2.1',
          ...(path === '/api/connectRegistrarAccount'
            ? { [CONNECTION_RESULT_HEADER]: CONNECTION_RESULT_CONTRACT }
            : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify(body),
      });
    const login = await call('/auth/login', { password });
    expect(login.status, await login.clone().text()).toBe(200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const connect = () =>
      call(
        '/api/connectRegistrarAccount',
        {
          args: [
            'dynadot',
            { apiKey: 'synthetic-key', apiSecret: 'synthetic-secret' },
            'Fixture',
          ],
        },
        cookie,
      );
    const rows = () =>
      db
        .prepare(
          "SELECT ns, key FROM docs WHERE ns IN ('registrar-accounts','registrar-credentials') ORDER BY ns",
        )
        .all<{ ns: string; key: string }>();

    await db.exec(
      "CREATE TRIGGER fixture_block_account BEFORE INSERT ON docs WHEN NEW.ns = 'registrar-accounts' BEGIN SELECT RAISE(ABORT, 'synthetic account failure'); END;",
    );
    await db.exec(
      "CREATE TRIGGER fixture_block_compensation BEFORE DELETE ON docs WHEN OLD.ns = 'registrar-credentials' BEGIN SELECT RAISE(ABORT, 'synthetic compensation failure'); END;",
    );
    const failure = await connect();
    expect(failure.status).toBe(500);
    await failure.body?.cancel();
    expect((await rows()).results).toEqual([]);

    await db.exec('DROP TRIGGER fixture_block_account');
    const success = await connect();
    expect(success.status, await success.clone().text()).toBe(200);
    const { result } = await success.json<{
      result: { success: boolean; account: { id: string; label: string } };
    }>();
    expect(result).toMatchObject({
      success: true,
      account: { label: 'Fixture' },
    });
    expect((await rows()).results).toEqual([
      { ns: 'registrar-accounts', key: result.account.id },
      { ns: 'registrar-credentials', key: result.account.id },
    ]);
    expect(validations).toBe(2);
  } finally {
    await runtime.dispose();
  }
}, 30_000);
