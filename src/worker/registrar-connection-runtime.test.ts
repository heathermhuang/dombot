import { readFileSync, readdirSync } from 'node:fs';
import { build } from 'esbuild';
import { beforeAll, expect, it } from 'vitest';
import {
  CONNECTION_RESULT_CONTRACT,
  CONNECTION_RESULT_HEADER,
} from '../shared/connection-contract';
import { openTenantDocuments } from './storage/d1-doc-store';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const origin = 'https://selfhost.example';
const password = 'synthetic-registrar-runtime-password';
let script: string;

beforeAll(async () => {
  const bundled = await build({
    entryPoints: ['src/worker/index.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    external: ['cloudflare:sockets'],
    plugins: [
      {
        name: 'fixture-registrar-runtime',
        setup(builder) {
          builder.onLoad({ filter: /src\/worker\/index\.ts$/ }, ({ path }) => {
            const source = readFileSync(path, 'utf8');
            const entry =
              'const name = (wrapped ? body?.method : route) as ApiMethodName;';
            const proxy = 'createWorkerProxyFetch(scheduler),';
            if (!source.includes(entry) || !source.includes(proxy))
              throw new Error(
                'Expected authenticated API dispatch and proxy transport',
              );
            return {
              contents: source
                .replace(
                  entry,
                  entry +
                    " if (c.req.header('X-Registrar-Fixture-Wait')) await fetch('https://publication.fixture/wait');",
                )
                .replace(
                  proxy,
                  `(route, url, init) => {
                  const headers = new Headers(init.headers);
                  headers.set('X-Registrar-Fixture-Egress', route.ip);
                  return fetch(url, {...init, headers});
                },`,
                ),
              loader: 'ts',
              resolveDir: 'src/worker',
            };
          });
          builder.onLoad(
            { filter: /src\/worker\/storage\/d1-doc-store\.ts$/ },
            ({ path }) => {
              const source = readFileSync(path, 'utf8');
              const admission =
                'const check = () => this.versionAdmission(expected);';
              const snapshot =
                'const value = (await this.readRow(ns, key))?.value ?? null;';
              if (!source.includes(admission) || !source.includes(snapshot))
                throw new Error('Expected conditional D1 admission');
              return {
                contents: source
                  .replace(
                    admission,
                    admission +
                      `
                if (scoped && projected?.some(({ns}) => ns === 'registrar-proxies'))
                  await fetch('https://publication.fixture/candidate-batch');
              `,
                  )
                  .replace(
                    snapshot,
                    snapshot +
                      `
                if (ns === 'registrars' && key === 'disabled')
                  await fetch('https://publication.fixture/registrar-enablement');
                if (ns === 'bulk-jobs' && key === 'market-job')
                  await fetch('https://publication.fixture/market-claim');
              `,
                  ),
                loader: 'ts',
                resolveDir: 'src/worker/storage',
              };
            },
          );
        },
      },
    ],
  });
  script = bundled.outputFiles[0].text;
}, 30_000);

async function withFixture<T>(
  exercise: (fixture: {
    db: D1Database;
    api(
      worker: 'one' | 'two',
      method: string,
      args: unknown[],
      pause?: boolean,
    ): Promise<Response>;
    connect(
      worker: 'one' | 'two',
      key: string,
      label: string,
    ): Promise<Response>;
    rows(): Promise<D1Result<{ ns: string; key: string }>>;
    validations(): number;
    proxyEgresses: string[];
  }) => Promise<T>,
  validate: (count: number) => Promise<void> = async () => {},
  pauseMutation: (count: number) => Promise<void> = async () => {},
  beforeFollowup: (
    read:
      | 'godaddy inventory'
      | 'inventory'
      | 'candidate batch'
      | 'registrar enablement'
      | 'market claim'
      | 'ownership'
      | 'quote'
      | 'owned renewal'
      | 'shopper rate'
      | 'detail'
      | 'dns fallback'
      | 'registry'
      | 'domain control'
      | 'forwarding read'
      | 'transfer-out read'
      | 'account listings'
      | 'market listing'
      | 'market write',
  ) => Promise<boolean | void> = async () => {},
): Promise<T> {
  const proxyEgresses: string[] = [];
  let validations = 0;
  let mutations = 0;
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      workers: ['one', 'two'].map((name) => ({
        name,
        modules: true,
        script,
        d1Databases: { DB: 'registrar-connection-runtime' },
        bindings: {
          DOMBOT_AUTH: 'password',
          DOMBOT_PASSWORD: password,
          DOMBOT_SECRET: btoa(
            String.fromCharCode(...new Uint8Array(32).fill(10)),
          ),
        },
        serviceBindings: { ASSETS: () => new Response('synthetic assets') },
        outboundService: async (request: Request) => {
          const url = new URL(request.url);
          if (url.origin === 'https://publication.fixture') {
            if (url.pathname === '/candidate-batch') {
              await beforeFollowup('candidate batch');
              return new Response(null);
            }
            if (url.pathname === '/registrar-enablement') {
              await beforeFollowup('registrar enablement');
              return new Response(null);
            }
            if (url.pathname === '/market-claim') {
              await beforeFollowup('market claim');
              return new Response(null);
            }
            await pauseMutation(++mutations);
            return new Response(null);
          }
          if (url.origin === 'https://cloudflare-dns.com') {
            expect(url.searchParams.get('name')).toBe('fallback.ai');
            if ((await beforeFollowup('dns fallback')) === false)
              return Response.json({ Status: 3 });
            return Response.json({
              Status: 0,
              Answer: [{ type: 2, data: 'ns1.fallback.example.' }],
            });
          }
          if (url.href === 'https://data.iana.org/rdap/dns.json')
            return Response.json({
              services: [[['ai'], ['https://registry.fixture.example/rdap/']]],
            });
          if (
            url.href ===
            'https://registry.fixture.example/rdap/domain/fixture.ai'
          ) {
            await beforeFollowup('registry');
            return Response.json({
              objectClassName: 'domain',
              ldhName: 'fixture.ai',
              events: [
                {
                  eventAction: 'registration',
                  eventDate: '2024-01-01T00:00:00Z',
                },
              ],
            });
          }
          if (url.origin === 'https://api.name.com') {
            const egress = request.headers.get('X-Registrar-Fixture-Egress');
            if (egress) proxyEgresses.push(egress);
            if (
              url.pathname === '/core/v1/domains/fixture.ai' &&
              request.method === 'PATCH'
            ) {
              expect(await request.json()).toEqual({ autorenewEnabled: true });
              if ((await beforeFollowup('domain control')) === false)
                return new Response(null, { status: 503 });
              return Response.json({ domainName: 'fixture.ai' });
            }
            if (url.pathname === '/core/v1/domains/fallback.ai')
              return new Response(null, { status: 404 });
            if (url.pathname === '/core/v1/domains/fixture.ai') {
              const autorenewEnabled =
                (await beforeFollowup('detail')) === true;
              return Response.json({
                domainName: 'fixture.ai',
                createDate: '2024-01-01T00:00:00Z',
                expireDate: '2030-01-01T00:00:00Z',
                autorenewEnabled,
                nameservers: ['ns1.fixture.example'],
              });
            }
            if (url.pathname === '/core/v1/domains') {
              await beforeFollowup('inventory');
              return Response.json({
                domains: [
                  {
                    domainName: 'fixture.ai',
                    createDate: '2024-01-01T00:00:00Z',
                    expireDate: '2030-01-01T00:00:00Z',
                  },
                ],
              });
            }
            if (url.pathname === '/core/v1/transfers/eligibility/fixture.ai') {
              await beforeFollowup('ownership');
              return Response.json({ domainName: 'fixture.ai', atName: false });
            }
            expect(url.pathname).toBe('/core/v1/domains/fixture.ai:getPricing');
            if ((await beforeFollowup('quote')) === false)
              return new Response(null, { status: 404 });
            return Response.json({ purchasePrice: 18, renewalPrice: 80 });
          }
          if (url.origin === 'https://api.godaddy.com') {
            if (
              url.pathname === '/v3/domains/domain-names' &&
              (await beforeFollowup('godaddy inventory')) === false
            )
              return new Response(null, {
                status: 401,
                statusText: 'Unauthorized',
              });
            if (url.pathname === '/v3/domains/domain-names')
              return Response.json({
                items: [
                  {
                    domain: 'fixture.com',
                    status: 'ACTIVE',
                    createdAt: '2024-01-01T00:00:00Z',
                    expiresAt: '2030-01-01T00:00:00Z',
                  },
                ],
              });
            if (url.pathname === '/v3/domains/renewal-quotes') {
              expect(request.method).toBe('POST');
              expect(await request.json()).toEqual({
                domain: 'fixture.com',
                period: 1,
              });
              await beforeFollowup('owned renewal');
              return Response.json({
                domain: 'fixture.com',
                period: 1,
                price: { currencyCode: 'JPY', value: 1159 },
                quoteToken: 'fixture-secret',
              });
            }
            expect(url.pathname).toBe('/v3/domains/check-availability');
            await beforeFollowup('shopper rate');
            return Response.json({
              items: [
                {
                  prices: [
                    {
                      period: 1,
                      renewalPrice: { value: 3210, currencyCode: 'USD' },
                    },
                  ],
                },
              ],
            });
          }
          expect(url.origin).toBe('https://api.dynadot.com');
          if (url.pathname === '/restful/v2/domains/fixture.ai') {
            await beforeFollowup('forwarding read');
            return Response.json({
              code: 200,
              data: {
                domain_name: 'fixture.ai',
                domain_info: {
                  domain_name: 'fixture.ai',
                  glue_info: {
                    glue_type: 'REGISTRAR_FORWARDING',
                    forward_url: 'https://redirect.fixture.example',
                    forward_type: 'permanently',
                    email_forward_type: 'MTYPE_FORWARD',
                    email_alias_list: [
                      {
                        username: 'fixture',
                        email: 'receiver@fixture.example',
                      },
                    ],
                  },
                },
              },
            });
          }
          if (
            url.pathname === '/restful/v2/domains/fixture.ai/transfer_status'
          ) {
            await beforeFollowup('transfer-out read');
            expect(url.searchParams.get('transfer_type')).toBe('transfer_away');
            return Response.json({
              code: 200,
              data: {
                domain_transfer_status_list: [
                  {
                    order_id: '423',
                    transfer_status: 'Waiting For Approval',
                    order_created_date: Date.parse('2026-10-29T12:00:00Z'),
                    expiration_date: Date.parse('2026-11-03T12:00:00Z'),
                  },
                ],
              },
            });
          }
          if (
            url.pathname ===
            '/restful/v2/aftermarkets/domains/fixture.ai/for_sales'
          ) {
            expect(request.method).toBe('PUT');
            await beforeFollowup('market write');
            return Response.json({ code: 200, data: {} });
          }
          if (url.pathname === '/restful/v2/domains') {
            await validate(++validations);
            const forSale = (await beforeFollowup('account listings')) === true;
            return Response.json({
              code: 200,
              data: {
                domain_info_list: [
                  {
                    domain_name: 'fixture.ai',
                    is_for_sale: forSale,
                    registration_date: '2024-01-01T00:00:00Z',
                    expiration_date: '2031-01-01T00:00:00Z',
                  },
                ],
              },
            });
          }
          if (url.pathname === '/restful/v2/aftermarket/listings/fixture.ai') {
            await beforeFollowup('market listing');
            return Response.json({
              code: 200,
              data: {
                listing_item: {
                  domain: 'fixture.ai',
                  price: '57',
                  type: 'buy_now',
                  listing_id: '1',
                },
              },
            });
          }
          if (url.pathname.startsWith('/restful/v2/aftermarket/'))
            return Response.json({
              code: 200,
              data: { total_pages: 1, total_count: 0 },
            });
          expect(url.pathname).toBe('/restful/v2/accounts/info');
          expect(request.method).toBe('GET');
          await validate(++validations);
          return Response.json({ code: 200, data: { account_info: {} } });
        },
      })),
    }),
  );

  try {
    const db = await runtime.getD1Database('DB', 'one');
    for (const name of readdirSync('migrations')
      .filter((file) => file.endsWith('.sql'))
      .sort())
      await db.exec(
        readFileSync('migrations/' + name, 'utf8')
          .replace(/^--.*$/gm, '')
          .replace(/\n/g, ' '),
      );
    const call = async (
      name: 'one' | 'two',
      path: string,
      body: unknown,
      cookie?: string,
      pause?: boolean,
    ) =>
      (await runtime.getWorker(name)).fetch(origin + path, {
        method: 'POST',
        headers: {
          Referer: origin + '/',
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '192.0.2.1',
          ...(pause ? { 'X-Registrar-Fixture-Wait': 'true' } : {}),
          ...(path === '/api/connectRegistrarAccount'
            ? { [CONNECTION_RESULT_HEADER]: CONNECTION_RESULT_CONTRACT }
            : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify(body),
      });
    const login = await call('one', '/auth/login', { password });
    expect(login.status, await login.clone().text()).toBe(200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const connect = (worker: 'one' | 'two', key: string, label: string) =>
      call(
        worker,
        '/api/connectRegistrarAccount',
        {
          args: [
            'dynadot',
            { apiKey: key, apiSecret: 'synthetic-secret' },
            label,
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

    return await exercise({
      db,
      connect,
      rows,
      validations: () => validations,
      proxyEgresses,
      api: (name, method, args, pause) =>
        call(name, '/api/' + method, { args }, cookie, pause),
    });
  } finally {
    await runtime.dispose();
  }
}

it('publishes a verified connection and its credentials as one D1 write', async () => {
  await withFixture(async ({ db, connect, rows, validations }) => {
    await db.exec(
      "CREATE TRIGGER fixture_block_account BEFORE INSERT ON docs WHEN NEW.ns = 'registrar-accounts' BEGIN SELECT RAISE(ABORT, 'synthetic account failure'); END;",
    );
    await db.exec(
      "CREATE TRIGGER fixture_block_compensation BEFORE DELETE ON docs WHEN OLD.ns = 'registrar-credentials' BEGIN SELECT RAISE(ABORT, 'synthetic compensation failure'); END;",
    );
    const failure = await connect('one', 'synthetic-key', 'Fixture');
    expect(failure.status).toBe(500);
    await failure.body?.cancel();
    expect((await rows()).results).toEqual([]);

    await db.exec('DROP TRIGGER fixture_block_account');
    const success = await connect('one', 'synthetic-key', 'Fixture');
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
    expect(validations()).toBe(2);
  });
}, 30_000);

it.each([
  [
    'credential identity',
    'first-key',
    'Distinct',
    /credentials are already connected/,
  ],
  ['normalized label', 'second-key', 'fixture', /already named/],
  ['distinct accounts', 'second-key', 'Distinct', null],
] as const)(
  'publishes concurrent verified connections with %s',
  async (_fixture, otherKey, otherLabel, duplicate) => {
    const firstValidation = Promise.withResolvers<void>();
    const secondValidation = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    await withFixture(
      async ({ connect, rows, validations }) => {
        const first = connect('one', 'first-key', 'Fixture');
        let second: Promise<Response> | undefined;
        try {
          await Promise.race([
            firstValidation.promise,
            first.then(() => {
              throw Error('first did not validate');
            }),
          ]);
          second = connect('two', otherKey, otherLabel);
          await Promise.race([
            secondValidation.promise,
            second.then(() => {
              throw Error('second did not validate');
            }),
          ]);
          finish.resolve();
          const responses = await Promise.all([first, second]);
          const statuses = responses.map((response) => response.status).sort();
          expect(statuses).toEqual(duplicate ? [200, 500] : [200, 200]);
          if (duplicate)
            expect(
              await responses
                .find((response) => response.status === 500)!
                .text(),
            ).toMatch(duplicate);
          const persisted = (await rows()).results;
          const accounts = persisted
            .filter(({ ns }) => ns === 'registrar-accounts')
            .map(({ key }) => key);
          const credentials = persisted
            .filter(({ ns }) => ns === 'registrar-credentials')
            .map(({ key }) => key);
          expect(accounts).toHaveLength(duplicate ? 1 : 2);
          expect(credentials.sort()).toEqual(accounts.sort());
          expect(validations()).toBe(2);
        } finally {
          finish.resolve();
          await Promise.allSettled(second ? [first, second] : [first]);
        }
      },
      async (count) => {
        (count === 1 ? firstValidation : secondValidation).resolve();
        await finish.promise;
      },
    );
  },
  30_000,
);

it.each(['create', 'rename', 'automatic rename'] as const)(
  'admits concurrent manual account labels for %s',
  async (operation) => {
    const firstReady = Promise.withResolvers<void>();
    const secondReady = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await withFixture(
      async ({ db, api, validations }) => {
        let firstId: string | undefined;
        let secondId: string | undefined;
        if (operation !== 'create') {
          firstId = (
            await (
              await api('one', 'createRegistrarAccount', ['dynadot', 'First'])
            ).json<{ result: { id: string } }>()
          ).result.id;
          secondId = (
            await (
              await api('two', 'createRegistrarAccount', ['dynadot', 'Second'])
            ).json<{ result: { id: string } }>()
          ).result.id;
        }
        const mutate = (
          worker: 'one' | 'two',
          id: string | undefined,
          label: string,
        ) =>
          operation === 'create'
            ? api(worker, 'createRegistrarAccount', ['dynadot', label], true)
            : api(
                worker,
                'renameRegistrarAccount',
                [id, operation === 'automatic rename' ? '' : label],
                true,
              );
        const first = mutate('one', firstId, 'Fixture');
        let second: Promise<Response> | undefined;
        try {
          await Promise.race([
            firstReady.promise,
            first.then(() => {
              throw Error('first did not reach the barrier');
            }),
          ]);
          second = mutate('two', secondId, 'fixture');
          await Promise.race([
            secondReady.promise,
            second.then(() => {
              throw Error('second did not reach the barrier');
            }),
          ]);
          release.resolve();
          const replies = await Promise.all([first, second]);
          expect(replies.map(({ status }) => status).sort()).toEqual(
            operation === 'automatic rename' ? [200, 200] : [200, 500],
          );
          if (operation !== 'automatic rename')
            expect(
              await replies.find(({ status }) => status === 500)!.text(),
            ).toMatch(/already named/);
          const { store } = await openTenantDocuments(
            db,
            new Uint8Array(32).fill(10),
          );
          const accounts = Object.values(
            await store.list('registrar-accounts'),
          ) as { label: string }[];
          const labels = accounts
            .map(({ label }) => label.toLowerCase())
            .sort();
          if (operation === 'automatic rename')
            expect(labels).toEqual(['account 1', 'account 2']);
          else {
            expect(labels.filter((label) => label === 'fixture')).toHaveLength(
              1,
            );
            expect(labels).toHaveLength(operation === 'create' ? 1 : 2);
          }
          expect(validations()).toBe(0);
        } finally {
          release.resolve();
          await Promise.allSettled(second ? [first, second] : [first]);
        }
      },
      undefined,
      async (count) => {
        (count === 1 ? firstReady : secondReady).resolve();
        await release.promise;
      },
    );
  },
  30_000,
);

it.each([
  'rename',
  'remove',
  'replace credentials',
  'remove after prior sync',
] as const)(
  'preserves a concurrent account %s during inventory sync',
  async (operation) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await withFixture(
      async ({ db, api }) => {
        const account = await api('one', 'createRegistrarAccount', [
          'dynadot',
          'Before',
        ]);
        expect(account.status).toBe(200);
        const { id } = (await account.json<{ result: { id: string } }>())
          .result;
        const creds = await api('one', 'saveRegistrarCredentials', [
          'dynadot',
          { apiKey: 'synthetic', apiSecret: 'synthetic' },
          id,
        ]);
        expect(creds.status).toBe(200);
        await creds.body?.cancel();
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        const afterPriorSync = operation === 'remove after prior sync';
        if (afterPriorSync) {
          const previous = await api('one', 'syncRegistrar', ['dynadot', id]);
          expect(previous.status).toBe(200);
          await previous.body?.cancel();
        }
        const previousBaseline = await store.get('registrar-last-sync', id);
        expect(previousBaseline !== null).toBe(afterPriorSync);
        const sync = api('one', 'syncRegistrar', ['dynadot', id]);
        try {
          await Promise.race([
            entered.promise,
            sync.then(() => {
              throw Error('Expected the inventory fetch');
            }),
          ]);
          const removed = operation === 'remove' || afterPriorSync;
          const mutation =
            operation === 'rename'
              ? await api('two', 'renameRegistrarAccount', [id, 'After'])
              : removed
                ? await api('two', 'removeRegistrarAccount', [id])
                : await api('two', 'saveRegistrarCredentials', [
                    'dynadot',
                    { apiKey: 'new-synthetic', apiSecret: 'synthetic' },
                    id,
                  ]);
          expect(mutation.status).toBe(200);
          await mutation.body?.cancel();
          const changed = await store.get('registrar-accounts', id);
          expect(changed).toMatchObject(
            operation === 'rename'
              ? { label: 'After' }
              : removed
                ? { removed: true }
                : { label: 'Before' },
          );
          release.resolve();
          const response = await sync;
          expect(response.status).toBe(200);
          const { result } = await response.json<{
            result: { domains: { domainName: string }[] };
          }>();
          const after = await store.get('registrar-accounts', id);
          if (operation === 'rename') {
            expect(after).toMatchObject({
              label: 'After',
              trackedSince: expect.any(Number),
            });
            expect(result.domains.map(({ domainName }) => domainName)).toEqual([
              'fixture.ai',
            ]);
            expect(await store.get('registrar-domains', id)).not.toBeNull();
            expect(await store.get('renewal-pricing-jobs', id)).not.toBeNull();
            expect(await store.get('registrar-last-sync', id)).not.toBeNull();
          } else {
            expect(result.domains).toEqual([]);
            expect(after).toEqual(changed);
            expect(await store.get('registrar-domains', id)).toBeNull();
            expect(await store.get('renewal-pricing-jobs', id)).toBeNull();
            expect(await store.get('registrar-last-sync', id)).toEqual(
              previousBaseline,
            );
            expect(await store.get('registrar-credentials', id)).toEqual(
              removed
                ? null
                : { apiKey: 'new-synthetic', apiSecret: 'synthetic' },
            );
            if (!removed) {
              const next = await api('two', 'syncRegistrar', ['dynadot', id]);
              expect(next.status).toBe(200);
              const { result } = await next.json<{
                result: { domains: unknown[] };
              }>();
              expect(result.domains).toHaveLength(1);
              expect(await store.get('registrar-last-sync', id)).not.toBeNull();
            }
          }
        } finally {
          release.resolve();
          await Promise.allSettled([sync]);
        }
      },
      async (count) => {
        if (operation === 'remove after prior sync' && count === 1) return;
        entered.resolve();
        await release.promise;
      },
    );
  },
  30_000,
);

it.each([
  ['ownership', 'remove'],
  ['quote', 'remove'],
  ['quote', 'replace'],
  ['quote', 'remove without a usable quote'],
  ['ownership', 'rename'],
  ['ownership', 'remove after prior sync'],
] as const)(
  'checks connection admission after a Name.com %s read during %s',
  async (followup, operation) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let pause = false;
    await withFixture(
      async ({ db, api }) => {
        async function call(
          worker: 'one' | 'two',
          method: string,
          args: unknown[],
        ) {
          const response = await api(worker, method, args);
          expect(
            response.status,
            response.status !== 200 ? await response.text() : undefined,
          ).toBe(200);
          return response;
        }
        const quoteUnavailable = operation === 'remove without a usable quote';
        if (!quoteUnavailable) {
          const sibling = await call('two', 'saveRegistrarCredentials', [
            'dynadot',
            { apiKey: 'synthetic', apiSecret: 'synthetic' },
            'dynadot',
          ]);
          await sibling.body?.cancel();
          await (
            await call('two', 'syncRegistrar', ['dynadot', 'dynadot'])
          ).body?.cancel();
        }
        const creds = { username: 'fixture', apiToken: 'synthetic' };
        await (
          await call('one', 'saveRegistrarCredentials', [
            'namecom',
            creds,
            'namecom',
          ])
        ).body?.cancel();
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        const inHistory = operation === 'remove after prior sync';
        if (inHistory)
          await (
            await call('one', 'syncRegistrar', ['namecom', 'namecom'])
          ).body?.cancel();
        const baseline = await store.get('registrar-last-sync', 'namecom');
        const siblingBaseline = await store.get(
          'registrar-last-sync',
          'dynadot',
        );
        expect(baseline !== null).toBe(inHistory);
        expect(siblingBaseline !== null).toBe(!quoteUnavailable);
        pause = true;
        const sync = api('one', 'syncRegistrar', ['namecom', 'namecom']);
        try {
          await Promise.race([
            entered.promise,
            sync.then(() => {
              throw Error('Expected the Name.com follow-up read');
            }),
          ]);
          expect(
            await store.get('registrar-domains', 'namecom'),
          ).not.toBeNull();
          const mutation =
            operation === 'rename'
              ? await call('two', 'renameRegistrarAccount', [
                  'namecom',
                  'Name.com after',
                ])
              : operation === 'replace'
                ? await call('two', 'saveRegistrarCredentials', [
                    'namecom',
                    { ...creds, apiToken: 'replacement' },
                    'namecom',
                  ])
                : await call('two', 'removeRegistrarAccount', ['namecom']);
          await mutation.body?.cancel();
          release.resolve();
          const response = await sync;
          expect(response.status).toBe(200);
          const { result } = await response.json<{
            result: { registrars: string[] };
          }>();
          if (operation === 'rename') {
            expect(
              await store.get('registrar-accounts', 'namecom'),
            ).toMatchObject({
              label: 'Name.com after',
              trackedSince: expect.any(Number),
            });
            expect(
              await store.get('registrar-domains', 'namecom'),
            ).toMatchObject({
              data: { externalRegistrations: ['fixture.ai'] },
            });
            expect(
              await store.get('registrar-details', 'namecom:fixture.ai'),
            ).toMatchObject({
              data: { renewalQuote: { renewal: 80, currency: 'USD' } },
            });
            expect(
              await store.get('registrar-last-sync', 'namecom'),
            ).not.toBeNull();
          } else {
            expect(result.registrars).toEqual(
              quoteUnavailable ? [] : ['dynadot'],
            );
            expect(await store.get('registrar-domains', 'namecom')).toBeNull();
            expect(
              await store.get('registrar-details', 'namecom:fixture.ai'),
            ).toBeNull();
            expect(await store.get('registrar-last-sync', 'namecom')).toEqual(
              baseline,
            );
            expect(await store.get('registrar-credentials', 'namecom')).toEqual(
              operation === 'replace'
                ? { ...creds, apiToken: 'replacement' }
                : null,
            );
          }
          expect(await store.get('registrar-last-sync', 'dynadot')).toEqual(
            siblingBaseline,
          );
        } finally {
          release.resolve();
          await Promise.allSettled([sync]);
        }
      },
      undefined,
      undefined,
      async (read) => {
        if (!pause || read !== followup) return;
        entered.resolve();
        await release.promise;
        if (operation === 'remove without a usable quote') return false;
      },
    );
  },
  30_000,
);

it.each(['rename', 'remove'] as const)(
  'checks connection admission after a GoDaddy shopper quote during %s',
  async (operation) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await withFixture(
      async ({ db, api }) => {
        const credentials = await api('one', 'saveRegistrarCredentials', [
          'godaddy',
          { apiToken: 'synthetic' },
          'godaddy',
        ]);
        expect(credentials.status).toBe(200);
        await credentials.body?.cancel();
        const sync = api('one', 'syncRegistrar', ['godaddy', 'godaddy']);
        try {
          await Promise.race([
            entered.promise,
            sync.then(() => {
              throw Error('Expected the GoDaddy shopper quote');
            }),
          ]);
          const mutation =
            operation === 'rename'
              ? await api('two', 'renameRegistrarAccount', [
                  'godaddy',
                  'GoDaddy after',
                ])
              : await api('two', 'removeRegistrarAccount', ['godaddy']);
          expect(mutation.status).toBe(200);
          await mutation.body?.cancel();
          release.resolve();
          const response = await sync;
          expect(response.status).toBe(200);
          await response.body?.cancel();
          const { store } = await openTenantDocuments(
            db,
            new Uint8Array(32).fill(10),
          );
          expect(await store.get('registrar-tld-rates', 'godaddy:com')).toBe(
            operation === 'rename' ? 32.1 : null,
          );
          const baseline = await store.get('registrar-last-sync', 'godaddy');
          expect(baseline !== null).toBe(operation === 'rename');
        } finally {
          release.resolve();
          await Promise.allSettled([sync]);
        }
      },
      undefined,
      undefined,
      async (read) => {
        if (read !== 'shopper rate') return;
        entered.resolve();
        await release.promise;
      },
    );
  },
  30_000,
);

it('removes account quotes admitted after the removal request hydrated', async () => {
  const quote = Promise.withResolvers<void>();
  const releaseQuote = Promise.withResolvers<void>();
  const removal = Promise.withResolvers<void>();
  const releaseRemoval = Promise.withResolvers<void>();
  await withFixture(
    async ({ db, api }) => {
      const creds = await api('one', 'saveRegistrarCredentials', [
        'namecom',
        { username: 'synthetic', apiToken: 'synthetic' },
        'namecom',
      ]);
      expect(creds.status).toBe(200);
      await creds.body?.cancel();
      const sync = api('one', 'syncRegistrar', ['namecom', 'namecom']);
      let retire: Promise<Response> | undefined;
      try {
        await Promise.race([
          quote.promise,
          sync.then(() => {
            throw Error('Expected the Name.com quote');
          }),
        ]);
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        const key = 'namecom:fixture.ai';
        expect(await store.get('registrar-details', key)).toBeNull();
        retire = api('two', 'removeRegistrarAccount', ['namecom'], true);
        await Promise.race([
          removal.promise,
          retire.then(() => {
            throw Error('Expected a hydrated removal');
          }),
        ]);
        const sibling = {
          data: { renewalQuote: { renewal: 42, currency: 'USD' } },
        };
        const manualPrice = { amount: '31', currency: 'USD' };
        await store.put(
          'registrar-details',
          'namecom-sibling:fixture.ai',
          sibling,
        );
        await store.put('domain-prices', 'fixture.ai', manualPrice);
        await store.put('registrar-portal-quotes', key, {
          renewal: 60,
          currency: 'USD',
        });
        releaseQuote.resolve();
        const synced = await sync;
        expect(synced.status).toBe(200);
        await synced.body?.cancel();
        expect(await store.get('registrar-details', key)).toMatchObject({
          data: { renewalQuote: { renewal: 80, currency: 'USD' } },
        });
        const baseline = await store.get('registrar-last-sync', 'namecom');
        expect(baseline).not.toBeNull();
        releaseRemoval.resolve();
        const removed = await retire;
        expect(removed.status).toBe(200);
        await removed.body?.cancel();
        expect(await store.get('registrar-details', key)).toBeNull();
        expect(await store.get('registrar-domains', 'namecom')).toBeNull();
        expect(await store.get('registrar-portal-quotes', key)).toBeNull();
        expect(await store.get('registrar-credentials', 'namecom')).toBeNull();
        expect(await store.get('registrar-last-sync', 'namecom')).toEqual(
          baseline,
        );
        expect(
          await store.get('registrar-details', 'namecom-sibling:fixture.ai'),
        ).toEqual(sibling);
        expect(await store.get('domain-prices', 'fixture.ai')).toEqual(
          manualPrice,
        );
      } finally {
        releaseQuote.resolve();
        releaseRemoval.resolve();
        await Promise.allSettled(retire ? [sync, retire] : [sync]);
      }
    },
    undefined,
    async () => {
      removal.resolve();
      await releaseRemoval.promise;
    },
    async (read) => {
      if (read === 'quote') {
        quote.resolve();
        await releaseQuote.promise;
      }
    },
  );
}, 20000);

it.each(['remove', 'unconfigured sync'] as const)(
  'handles %s after a default account gains credentials and inventory after hydration',
  async (operation) => {
    const removalReady = Promise.withResolvers<void>();
    const releaseRemoval = Promise.withResolvers<void>();
    await withFixture(
      async ({ db, api }) => {
        const remove = operation === 'remove';
        const action = remove
          ? api('two', 'removeRegistrarAccount', ['dynadot'], true)
          : api('two', 'syncRegistrar', ['dynadot', 'dynadot'], true);
        try {
          await Promise.race([
            removalReady.promise,
            action.then(() => {
              throw Error('Expected a hydrated operation');
            }),
          ]);
          const creds = await api('one', 'saveRegistrarCredentials', [
            'dynadot',
            { apiKey: 'synthetic', apiSecret: 'synthetic' },
            'dynadot',
          ]);
          expect(creds.status).toBe(200);
          await creds.body?.cancel();
          const sync = await api('one', 'syncRegistrar', [
            'dynadot',
            'dynadot',
          ]);
          expect(sync.status).toBe(200);
          await sync.body?.cancel();
          const { store } = await openTenantDocuments(
            db,
            new Uint8Array(32).fill(10),
          );
          const tracked = await store.get('registrar-accounts', 'dynadot');
          expect(tracked).toMatchObject({ trackedSince: expect.any(Number) });
          const history = await store.get('registrar-last-sync', 'dynadot');
          expect(history).not.toBeNull();
          expect(
            await store.get('renewal-pricing-jobs', 'dynadot'),
          ).not.toBeNull();
          expect(
            await store.get('registrar-domains', 'dynadot'),
          ).not.toBeNull();

          releaseRemoval.resolve();
          const result = await action;
          expect(result.status).toBe(200);
          await result.body?.cancel();
          expect(await store.get('registrar-accounts', 'dynadot')).toEqual(
            remove ? { ...(tracked as object), removed: true } : tracked,
          );
          for (const namespace of [
            'registrar-credentials',
            'registrar-domains',
            'renewal-pricing-jobs',
          ]) {
            expect((await store.get(namespace, 'dynadot')) === null).toBe(
              remove,
            );
          }
          expect(await store.get('registrar-last-sync', 'dynadot')).toEqual(
            history,
          );
        } finally {
          releaseRemoval.resolve();
          await Promise.allSettled([action]);
        }
      },
      undefined,
      async () => {
        removalReady.resolve();
        await releaseRemoval.promise;
      },
    );
  },
  20_000,
);

it.each(['remove', 'rename'] as const)(
  'rechecks a credential save hydrated before concurrent %s',
  async (mutation) => {
    const ready = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await withFixture(
      async ({ db, api }) => {
        const setup = await api('one', 'saveRegistrarCredentials', [
          'namecom',
          { username: 'fixture', apiToken: 'synthetic' },
          'namecom',
        ]);
        expect(setup.status).toBe(200);
        await setup.body?.cancel();
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        await store.put('registrar-accounts', 'namecom', {
          id: 'namecom',
          registrar: 'namecom',
          label: 'Before',
          proxyId: 'default',
        });
        const replacement = {
          username: 'fixture',
          apiToken: 'synthetic-rotated',
        };
        const save = api(
          'one',
          'saveRegistrarCredentials',
          ['namecom', replacement, 'namecom', false],
          true,
        );
        try {
          await Promise.race([
            ready.promise,
            save.then(() => {
              throw Error('Expected the hydrated credential update');
            }),
          ]);
          const changed =
            mutation === 'remove'
              ? await api('two', 'removeRegistrarAccount', ['namecom'])
              : await api('two', 'renameRegistrarAccount', [
                  'namecom',
                  'After',
                ]);
          expect(changed.status).toBe(200);
          await changed.body?.cancel();
          release.resolve();
          const completed = await save;
          if (mutation === 'remove') {
            expect(completed.status).toBe(500);
            expect((await completed.json<{ error: string }>()).error).toMatch(
              /Unknown account/,
            );
            expect(
              await store.get('registrar-accounts', 'namecom'),
            ).toMatchObject({ removed: true });
            expect(
              await store.get('registrar-credentials', 'namecom'),
            ).toBeNull();
            const repeated = await api('two', 'removeRegistrarAccount', [
              'namecom',
            ]);
            expect(repeated.status).toBe(200);
            await repeated.body?.cancel();
          } else {
            expect(completed.status).toBe(200);
            await completed.body?.cancel();
            expect(await store.get('registrar-accounts', 'namecom')).toEqual({
              id: 'namecom',
              registrar: 'namecom',
              label: 'After',
            });
            expect(await store.get('registrar-credentials', 'namecom')).toEqual(
              replacement,
            );
          }
        } finally {
          release.resolve();
          await Promise.allSettled([save]);
        }
      },
      undefined,
      async () => {
        ready.resolve();
        await release.promise;
      },
    );
  },
  20000,
);

it('rolls back incomplete revocation and retries cleanup after retirement', async () => {
  await withFixture(async ({ db, api }) => {
    const blank = await api('one', 'saveRegistrarCredentials', [
      'namecom',
      {},
      'namecom',
    ]);
    expect(blank.status).toBe(200);
    await blank.body?.cancel();
    const creds = { username: 'fixture', apiToken: 'synthetic' };
    const setup = await api('one', 'saveRegistrarCredentials', [
      'namecom',
      creds,
      'namecom',
    ]);
    expect(setup.status).toBe(200);
    await setup.body?.cancel();
    const { store } = await openTenantDocuments(
      db,
      new Uint8Array(32).fill(10),
    );
    const detailKey = 'namecom:fixture.ai';
    await store.put('registrar-details', detailKey, { data: {}, fetchedAt: 1 });
    await db.exec(
      "CREATE TRIGGER reject_retirement BEFORE INSERT ON docs WHEN NEW.ns = 'registrar-accounts' AND NEW.key = 'namecom' BEGIN SELECT RAISE(ABORT, 'synthetic retirement fault'); END",
    );
    try {
      const failed = await api('two', 'removeRegistrarAccount', ['namecom']);
      expect(failed.status).toBe(500);
      expect((await failed.json<{ error: string }>()).error).toMatch(
        /^(Could not save changes|The request could not be completed)\.$/,
      );
      expect(await store.get('registrar-credentials', 'namecom')).toEqual(
        creds,
      );
      expect(await store.get('registrar-accounts', 'namecom')).toBeNull();
    } finally {
      await db.exec('DROP TRIGGER reject_retirement');
    }
    await db.exec(
      "CREATE TRIGGER reject_cleanup BEFORE DELETE ON docs WHEN OLD.ns = 'registrar-details' AND OLD.key = 'namecom:fixture.ai' BEGIN SELECT RAISE(ABORT, 'synthetic cleanup fault'); END",
    );
    try {
      const failed = await api('two', 'removeRegistrarAccount', ['namecom']);
      expect(failed.status).toBe(500);
      expect((await failed.json<{ error: string }>()).error).toMatch(
        /^(Could not save changes|The request could not be completed)\.$/,
      );
      expect(await store.get('registrar-credentials', 'namecom')).toBeNull();
      expect(await store.get('registrar-accounts', 'namecom')).toMatchObject({
        removed: true,
      });
      expect(await store.get('registrar-details', detailKey)).not.toBeNull();
    } finally {
      await db.exec('DROP TRIGGER reject_cleanup');
    }
    const removed = await api('two', 'removeRegistrarAccount', ['namecom']);
    expect(removed.status).toBe(200);
    await removed.body?.cancel();
    expect(await store.get('registrar-credentials', 'namecom')).toBeNull();
    expect(await store.get('registrar-details', detailKey)).toBeNull();
    expect(await store.get('registrar-accounts', 'namecom')).toMatchObject({
      removed: true,
    });
  });
}, 20_000);

it.each([
  ['detail', 'remove'],
  ['dns fallback', 'remove'],
  ['dns fallback', 'remove with no delegation'],
  ['registry', 'remove'],
  ['detail', 'replace'],
  ['detail', 'sync'],
  ['registry', 'sync'],
  ['detail', 'disable before dispatch'],
  ['detail', 'disable'],
  ['dns fallback', 'disable'],
  ['registry', 'disable'],
  ['detail', 'disable another account'],
] as const)(
  'admits %s results against the connection during %s',
  async (phase, action) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let observed = false;
    let requests = 0;
    const beforeDispatch = action === 'disable before dispatch';
    const disabled = action === 'disable' || beforeDispatch;
    const succeeds = action === 'sync' || action === 'disable another account';
    await withFixture(
      async ({ db, api }) => {
        const creds = { username: 'fixture', apiToken: 'synthetic' };
        const replacement = { ...creds, apiToken: 'replacement' };
        const configured = await api('one', 'saveRegistrarCredentials', [
          'namecom',
          creds,
          'namecom',
        ]);
        expect(configured.status).toBe(200);
        await configured.body?.cancel();
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        const domain = phase === 'dns fallback' ? 'fallback.ai' : 'fixture.ai';
        const key = 'namecom:' + domain;
        const fetchedAt = Date.now();
        if (phase === 'registry') {
          await store.put('registrar-details', key, {
            data: {
              nameservers: ['ns1.cached.example'],
              createdDate: '2090-01-01T00:00:00Z',
            },
            fetchedAt,
          });
        }
        const initialDetail = await store.get('registrar-details', key);
        const detail = api(
          'one',
          'getDomainDetail',
          ['namecom', domain, phase !== 'registry', 'namecom'],
          beforeDispatch,
        );
        try {
          await Promise.race([
            entered.promise,
            detail.then(async (response) => {
              throw Error(
                'Expected the fixture response before detail returned ' +
                  response.status,
              );
            }),
          ]);
          const mutation = action.startsWith('remove')
            ? await api('two', 'removeRegistrarAccount', ['namecom'])
            : action === 'replace'
              ? await api('two', 'saveRegistrarCredentials', [
                  'namecom',
                  replacement,
                  'namecom',
                ])
              : action.startsWith('disable')
                ? await api('two', 'setRegistrarEnabled', [
                    action === 'disable another account' ? 'gandi' : 'namecom',
                    false,
                  ])
                : await api('two', 'syncRegistrar', ['namecom', 'namecom']);
          expect(mutation.status).toBe(200);
          await mutation.body?.cancel();
          if (action === 'sync') {
            expect(await store.get('registrar-details', key)).toMatchObject({
              data: { renewalQuote: { renewal: 80, currency: 'USD' } },
            });
          } else {
            expect(await store.get('registrar-details', key)).toEqual(
              action.startsWith('disable') ? initialDetail : null,
            );
          }
          release.resolve();
          const result = await detail;
          expect(requests).toBe(beforeDispatch ? 0 : 1);
          if (succeeds) {
            expect(result.status).toBe(200);
            await result.body?.cancel();
            expect(await store.get('registrar-details', key)).toMatchObject({
              data: {
                nameservers: [
                  phase === 'registry'
                    ? 'ns1.cached.example'
                    : 'ns1.fixture.example',
                ],
                ...(action === 'sync'
                  ? {
                      renewalQuote: { renewal: 80, currency: 'USD' },
                      renewalQuoteFetchedAt: expect.any(Number),
                    }
                  : {}),
              },
            });
            if (phase === 'registry') {
              expect(await store.get('registrar-details', key)).toMatchObject({
                fetchedAt,
                data: { createdDateSource: { kind: 'registry-rdap' } },
              });
            }
          } else {
            expect(result.status).toBe(500);
            expect((await result.json<{ error: string }>()).error).toMatch(
              /Account changed while loading detail/,
            );
            expect(await store.get('registrar-details', key)).toEqual(
              disabled ? initialDetail : null,
            );
            expect(await store.get('registrar-credentials', 'namecom')).toEqual(
              disabled ? creds : action === 'replace' ? replacement : null,
            );
          }
        } finally {
          release.resolve();
          await Promise.allSettled([detail]);
        }
      },
      undefined,
      async () => {
        entered.resolve();
        await release.promise;
      },
      async (read) => {
        if (read !== phase || observed) return;
        observed = true;
        requests++;
        if (!beforeDispatch) {
          entered.resolve();
          await release.promise;
        }
        if (action === 'remove with no delegation') return false;
      },
    );
  },
  20_000,
);

it.each([
  'remove',
  'replace',
  'replace during an unknown outcome',
  'same connection',
  'cache write fails',
] as const)(
  'keeps registrar control outcomes separate from the cached projection during %s',
  async (action) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let sends = 0;
    let readbacks = 0;
    const unknown = action === 'replace during an unknown outcome';
    await withFixture(
      async ({ db, api }) => {
        const setup = await api('one', 'saveRegistrarCredentials', [
          'namecom',
          { username: 'fixture', apiToken: 'synthetic' },
          'namecom',
        ]);
        expect(setup.status).toBe(200);
        await setup.body?.cancel();
        const inventory = await api('one', 'syncRegistrar', [
          'namecom',
          'namecom',
        ]);
        expect(inventory.status).toBe(200);
        await inventory.body?.cancel();
        const control = api('one', 'applyDomainOp', [
          {
            registrar: 'namecom',
            domainName: 'fixture.ai',
            accountId: 'namecom',
          },
          { kind: 'autoRenew', enabled: true },
        ]);
        let cacheFault = false;
        try {
          await Promise.race([
            entered.promise,
            control.then(() => {
              throw Error('Expected the mock registrar control');
            }),
          ]);
          const { store } = await openTenantDocuments(
            db,
            new Uint8Array(32).fill(10),
          );
          const key = 'namecom:fixture.ai';
          if (action === 'same connection') {
            const refreshed = await api('two', 'syncRegistrar', [
              'namecom',
              'namecom',
            ]);
            expect(refreshed.status).toBe(200);
            await refreshed.body?.cancel();
            await store.put('registrar-details', key, {
              data: { renewalQuote: { renewal: 132, currency: 'USD' } },
              fetchedAt: 1234,
            });
          } else if (action === 'cache write fails') {
            await db.exec(
              "CREATE TRIGGER reject_confirmed_cache BEFORE UPDATE ON docs WHEN NEW.ns = 'registrar-domains' AND NEW.key = 'namecom' BEGIN SELECT RAISE(ABORT, 'synthetic cache fault'); END",
            );
            cacheFault = true;
          } else {
            const mutation =
              action === 'remove'
                ? await api('two', 'removeRegistrarAccount', ['namecom'])
                : await api('two', 'saveRegistrarCredentials', [
                    'namecom',
                    { username: 'fixture', apiToken: 'replacement' },
                    'namecom',
                  ]);
            expect(mutation.status).toBe(200);
            await mutation.body?.cancel();
            expect(await store.get('registrar-details', key)).toBeNull();
            expect(await store.get('registrar-domains', 'namecom')).toBeNull();
          }
          release.resolve();
          const completed = await control;
          expect(completed.status).toBe(200);
          const { result } = await completed.json<{
            result: { status: string };
          }>();
          expect(result.status).toBe(unknown ? 'unknown' : 'ok');
          expect(sends).toBe(1);
          expect(readbacks).toBe(0);
          const events = Object.values(await store.list('domain-events'));
          if (unknown) {
            expect(events).not.toContainEqual(
              expect.objectContaining({ type: 'changed' }),
            );
          } else {
            expect(events).toContainEqual(
              expect.objectContaining({
                domain: 'fixture.ai',
                accountId: 'namecom',
                type: 'changed',
                setting: 'autoRenew',
                before: false,
                after: true,
              }),
            );
          }
          if (action === 'same connection') {
            expect(await store.get('registrar-details', key)).toMatchObject({
              data: {
                autoRenew: true,
                renewalQuote: { renewal: 132, currency: 'USD' },
              },
              fetchedAt: 1234,
            });
            expect(
              await store.get('registrar-domains', 'namecom'),
            ).toMatchObject({
              data: { domains: [expect.objectContaining({ autoRenew: true })] },
            });
          } else if (action === 'cache write fails') {
            expect(
              await store.get('registrar-domains', 'namecom'),
            ).toMatchObject({
              data: {
                domains: [expect.objectContaining({ autoRenew: false })],
              },
            });
            expect(await store.get('registrar-details', key)).toMatchObject({
              data: { renewalQuote: { renewal: 80, currency: 'USD' } },
            });
          } else {
            expect(await store.get('registrar-details', key)).toBeNull();
            expect(await store.get('registrar-domains', 'namecom')).toBeNull();
          }
        } finally {
          release.resolve();
          await Promise.allSettled([control]);
          if (cacheFault) await db.exec('DROP TRIGGER reject_confirmed_cache');
        }
      },
      undefined,
      undefined,
      async (read) => {
        if (read === 'detail') {
          readbacks++;
          return true;
        }
        if (read !== 'domain control') return;
        sends++;
        entered.resolve();
        await release.promise;
        if (unknown) return false;
      },
    );
  },
  20_000,
);

it.each(['rotate', 'rollback'] as const)(
  'publishes credential rotation and old cache invalidation together during %s',
  async (action) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await withFixture(
      async ({ db, api }) => {
        const setup = await api('one', 'saveRegistrarCredentials', [
          'namecom',
          { username: 'fixture', apiToken: 'old-synthetic' },
          'namecom',
        ]);
        expect(setup.status).toBe(200);
        await setup.body?.cancel();
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        await store.put('registrar-accounts', 'namecom', {
          id: 'namecom',
          registrar: 'namecom',
          label: 'Before',
        });
        const rotation = api(
          'one',
          'saveRegistrarCredentials',
          [
            'namecom',
            { username: 'replacement', apiToken: 'new-synthetic' },
            'namecom',
            false,
          ],
          true,
        );
        try {
          await Promise.race([
            entered.promise,
            rotation.then(() => {
              throw Error('Expected hydrated rotation');
            }),
          ]);
          const inventory = await api('two', 'syncRegistrar', [
            'namecom',
            'namecom',
          ]);
          expect(inventory.status).toBe(200);
          await inventory.body?.cancel();
          expect(
            await store.get('registrar-domains', 'namecom'),
          ).not.toBeNull();
          expect(
            await store.get('registrar-details', 'namecom:fixture.ai'),
          ).not.toBeNull();
          const priorPortfolio = await store.get(
            'registrar-domains',
            'namecom',
          );
          const priorDetail = await store.get(
            'registrar-details',
            'namecom:fixture.ai',
          );
          const priorHistory = await store.get(
            'registrar-last-sync',
            'namecom',
          );
          const userPrice = { amount: '53', currency: 'USD' };
          const siblingQuote = {
            data: { renewalQuote: { renewal: 90, currency: 'USD' } },
            fetchedAt: 1,
          };
          await store.put('domain-prices', 'fixture.ai', userPrice);
          await store.put(
            'registrar-details',
            'namecom-sibling:fixture.ai',
            siblingQuote,
          );
          await store.put('registrar-portal-quotes', 'namecom:fixture.ai', {
            renewal: 47,
            currency: 'USD',
          });
          if (action === 'rollback')
            await db.exec(
              "CREATE TRIGGER fail_rotation_cleanup BEFORE DELETE ON docs WHEN OLD.ns='registrar-details' AND OLD.key='namecom:fixture.ai' BEGIN SELECT RAISE(ABORT, 'synthetic rotation cleanup fault'); END",
            );
          release.resolve();
          const completed = await rotation;
          if (action === 'rollback') {
            expect(completed.status).toBe(500);
            expect((await completed.json<{ error: string }>()).error).toMatch(
              /^(Could not save changes|The request could not be completed)\.$/,
            );
          } else {
            expect(completed.status).toBe(200);
            await completed.body?.cancel();
          }
          const current = await store.get('registrar-credentials', 'namecom');
          expect(current).toMatchObject({
            username: action === 'rotate' ? 'replacement' : 'fixture',
          });
          expect(await store.get('registrar-domains', 'namecom')).toEqual(
            action === 'rotate' ? null : priorPortfolio,
          );
          expect(
            await store.get('registrar-details', 'namecom:fixture.ai'),
          ).toEqual(action === 'rotate' ? null : priorDetail);
          const cachedResponse = await api('two', 'listPortfolio', [false]);
          expect(cachedResponse.status).toBe(200);
          const cached = await cachedResponse.json<{
            result: { domains: unknown[] };
          }>();
          expect(cached.result.domains).toHaveLength(
            action === 'rotate' ? 0 : 1,
          );
          expect(await store.get('registrar-last-sync', 'namecom')).toEqual(
            priorHistory,
          );
          expect(await store.get('domain-prices', 'fixture.ai')).toEqual(
            userPrice,
          );
          expect(
            await store.get('registrar-details', 'namecom-sibling:fixture.ai'),
          ).toEqual(siblingQuote);
          if (action === 'rotate')
            expect(
              await store.get('registrar-portal-quotes', 'namecom:fixture.ai'),
            ).toBeNull();
        } finally {
          release.resolve();
          await Promise.allSettled([rotation]);
        }
      },
      undefined,
      async () => {
        entered.resolve();
        await release.promise;
      },
    );
  },
  20000,
);

it.each([
  'same live credentials',
  'different live credentials',
  'unreadable live credentials',
] as const)(
  'evaluates Namecheap cache retention using %s',
  async (state) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await withFixture(
      async ({ db, api }) => {
        const credentials = {
          username: 'fixture',
          apiKey: 'synthetic-key',
          clientIp: '192.0.2.25',
        };
        const initial = await api('one', 'saveRegistrarCredentials', [
          'namecheap',
          credentials,
          'namecheap',
        ]);
        expect(initial.status).toBe(200);
        await initial.body?.cancel();
        const update = api(
          'one',
          'saveRegistrarCredentials',
          [
            'namecheap',
            { ...credentials, clientIp: '192.0.2.26' },
            'namecheap',
          ],
          true,
        );
        try {
          await Promise.race([
            entered.promise,
            update.then(() => {
              throw Error('Expected the hydrated Namecheap save');
            }),
          ]);
          if (state === 'different live credentials') {
            const rotated = await api('two', 'saveRegistrarCredentials', [
              'namecheap',
              { ...credentials, apiKey: 'another-key' },
              'namecheap',
            ]);
            expect(rotated.status).toBe(200);
            await rotated.body?.cancel();
          }
          const { store, raw } = await openTenantDocuments(
            db,
            new Uint8Array(32).fill(10),
          );
          if (state === 'unreadable live credentials') {
            await raw.put('registrar-credentials', 'namecheap', {
              __sealed: 1,
              alg: 'aes-gcm',
              ct: 'AAAA',
            });
          }
          const key = 'namecheap:fixture.ai';
          const detail = {
            data: { renewalQuote: { renewal: 58, currency: 'USD' } },
            fetchedAt: 123,
          };
          await store.put('registrar-details', key, detail);
          release.resolve();
          const saved = await update;
          expect(saved.status).toBe(200);
          await saved.body?.cancel();
          expect(await store.get('registrar-details', key)).toEqual(
            state === 'same live credentials' ? detail : null,
          );
          expect(
            await store.get('registrar-credentials', 'namecheap'),
          ).toMatchObject({
            apiKey: 'synthetic-key',
            clientIp: '192.0.2.26',
          });
        } finally {
          release.resolve();
          await Promise.allSettled([update]);
        }
      },
      undefined,
      async () => {
        entered.resolve();
        await release.promise;
      },
    );
  },
  20_000,
);

it.each([
  'retire first',
  'link first',
  'replace first',
  'existing market account',
] as const)(
  'orders market link publication against registrar lifecycle during %s',
  async (action) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let validating = false;
    await withFixture(
      async ({ db, api }) => {
        const registrarKey = { apiKey: 'synthetic', apiSecret: 'synthetic' };
        const creds = await api('one', 'saveRegistrarCredentials', [
          'dynadot',
          registrarKey,
          'dynadot',
        ]);
        expect(creds.status).toBe(200);
        await creds.body?.cancel();
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        const directKey = {
          apiKey: 'synthetic-independent',
          apiSecret: 'synthetic-independent',
        };
        let existingId: string | undefined;
        if (action === 'existing market account') {
          const own = await api('one', 'connectMarketAccount', [
            'dynadot',
            directKey,
            'Standalone',
            null,
          ]);
          expect(own.status, await own.clone().text()).toBe(200);
          existingId = (await own.json<{ result: { id: string }[] }>())
            .result[0].id;
        }
        const connect = () =>
          existingId
            ? api('one', 'linkMarketAccount', [existingId, 'dynadot'])
            : api('one', 'connectMarketAccount', [
                'dynadot',
                {},
                'Fixture market',
                'dynadot',
              ]);
        const retire = (pause = false) =>
          api('two', 'removeRegistrarAccount', ['dynadot'], pause);
        const linkWins = action === 'link first';
        validating = !linkWins;
        const waiting = linkWins ? retire(true) : connect();
        try {
          await Promise.race([
            entered.promise,
            waiting.then(() => {
              throw Error('Expected the lifecycle barrier');
            }),
          ]);
          if (linkWins) {
            const linked = await connect();
            expect(linked.status).toBe(200);
            const { result } = await linked.json<{
              result: { id: string; registrarAccountId: string }[];
            }>();
            expect(result[0].registrarAccountId).toBe('dynadot');
            const marketId = result[0].id;
            const cacheKey = marketId + ':fixture.ai';
            await store.put('market-listings', cacheKey, {});
            await store.put('market-sales', marketId + ':confirmed-sale', {
              domain: 'fixture.ai',
            });
            release.resolve();
            const removed = await waiting;
            expect(removed.status).toBe(200);
            await removed.body?.cancel();
            expect(await store.list('market-accounts')).toEqual({});
            expect(await store.get('market-last-sync', marketId)).toBeNull();
            expect(await store.get('market-listings', cacheKey)).toBeNull();
            expect(
              await store.get('market-sales', marketId + ':confirmed-sale'),
            ).toEqual({ domain: 'fixture.ai' });
          } else {
            const mutation =
              action === 'replace first'
                ? await api('two', 'saveRegistrarCredentials', [
                    'dynadot',
                    { ...registrarKey, apiKey: 'synthetic-replacement' },
                    'dynadot',
                  ])
                : await retire();
            expect(mutation.status).toBe(200);
            await mutation.body?.cancel();
            release.resolve();
            const linked = await waiting;
            expect(linked.status).toBe(500);
            expect((await linked.json<{ error: string }>()).error).toMatch(
              /connection changed during validation/,
            );
            if (existingId) {
              expect(
                await store.get('market-accounts', existingId),
              ).not.toHaveProperty('registrarAccountId');
              expect(await store.get('market-credentials', existingId)).toEqual(
                directKey,
              );
            } else {
              expect(await store.list('market-accounts')).toEqual({});
              expect(await store.list('market-last-sync')).toEqual({});
            }
          }
        } finally {
          release.resolve();
          await Promise.allSettled([waiting]);
        }
      },
      async () => {
        if (!validating) return;
        validating = false;
        entered.resolve();
        await release.promise;
      },
      async () => {
        entered.resolve();
        await release.promise;
      },
    );
  },
  20_000,
);

it.each(['two new accounts', 'new and existing account'] as const)(
  'admits one market link after concurrent validation of %s',
  async (caseType) => {
    const ready = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let validating = false;
    let validated = 0;
    await withFixture(
      async ({ db, api }) => {
        const creds = await api('one', 'saveRegistrarCredentials', [
          'dynadot',
          { apiKey: 'synthetic', apiSecret: 'synthetic' },
          'dynadot',
        ]);
        expect(creds.status).toBe(200);
        await creds.body?.cancel();
        const oldKey = { apiKey: 'own-synthetic', apiSecret: 'own-synthetic' };
        let existingId: string | undefined;
        if (caseType === 'new and existing account') {
          const own = await api('one', 'connectMarketAccount', [
            'dynadot',
            oldKey,
            'Own',
            null,
          ]);
          expect(own.status).toBe(200);
          existingId = (await own.json<{ result: { id: string }[] }>())
            .result[0].id;
        }
        validating = true;
        const attempts = [
          api('one', 'connectMarketAccount', [
            'dynadot',
            {},
            'First',
            'dynadot',
          ]),
          existingId
            ? api('two', 'linkMarketAccount', [existingId, 'dynadot'])
            : api('two', 'connectMarketAccount', [
                'dynadot',
                {},
                'Second',
                'dynadot',
              ]),
        ];
        try {
          await Promise.race([
            ready.promise,
            ...attempts.map((a) =>
              a.then((r) => {
                throw Error('Expected both validation requests: ' + r.status);
              }),
            ),
          ]);
          release.resolve();
          const responses = await Promise.all(attempts);
          expect(responses.map(({ status }) => status).sort()).toEqual([
            200, 500,
          ]);
          for (const response of responses) {
            if (response.status === 500) {
              expect((await response.json<{ error: string }>()).error).toMatch(
                /already uses that registrar account/,
              );
            } else await response.body?.cancel();
          }
          const { store } = await openTenantDocuments(
            db,
            new Uint8Array(32).fill(10),
          );
          const rows = Object.values(await store.list('market-accounts')) as {
            registrarAccountId?: string;
          }[];
          expect(
            rows.filter((row) => row.registrarAccountId === 'dynadot'),
          ).toHaveLength(1);
          if (existingId) {
            expect(await store.get('market-credentials', existingId)).toEqual(
              responses[1].status === 200 ? null : oldKey,
            );
          }
        } finally {
          release.resolve();
          await Promise.allSettled(attempts);
        }
      },
      async () => {
        if (!validating || validated >= 2) return;
        if (++validated === 2) ready.resolve();
        await release.promise;
      },
    );
  },
  20000,
);

it.each([
  'retirement',
  'credential replacement',
  'retirement during targeted refresh',
] as const)(
  'keeps a late market refresh out of cache after %s',
  async (action) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let pause = false;
    let held = false;
    const targeted = action === 'retirement during targeted refresh';
    const retiring = action.startsWith('retirement');
    await withFixture(
      async ({ db, api }) => {
        const creds = await api('one', 'saveRegistrarCredentials', [
          'dynadot',
          { apiKey: 'synthetic', apiSecret: 'synthetic' },
          'dynadot',
        ]);
        expect(creds.status).toBe(200);
        await creds.body?.cancel();
        const configured = await api('one', 'connectMarketAccount', [
          'dynadot',
          {},
          'Fixture market',
          'dynadot',
        ]);
        expect(configured.status).toBe(200);
        const {
          result: [account],
        } = await configured.json<{ result: { id: string }[] }>();
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        if (targeted)
          await store.put('market-listings', account.id + ':fixture.ai', {
            accountId: account.id,
            market: 'dynadot',
            name: 'fixture.ai',
            status: 'active',
            forSale: true,
          });
        pause = true;
        const sync = targeted
          ? api('one', 'refreshMarketListings', [['fixture.ai']])
          : api('one', 'syncMarketAccount', [account.id]);
        try {
          await Promise.race([
            entered.promise,
            sync.then(async (r) => {
              throw Error(
                'Expected a market read: ' +
                  (await r.clone().text()).slice(0, 200),
              );
            }),
          ]);
          const historyKey = account.id + ':fixture-sale';
          const history = {
            id: 'fixture-sale',
            accountId: account.id,
            market: 'dynadot',
            name: 'fixture.ai',
          };
          await store.put('market-sales', historyKey, history);
          const before = await store.get('market-last-sync', account.id);
          expect(before).not.toBeNull();
          const changed = retiring
            ? await api('two', 'removeRegistrarAccount', ['dynadot'])
            : await api('two', 'saveRegistrarCredentials', [
                'dynadot',
                {
                  apiKey: 'synthetic-replacement',
                  apiSecret: 'synthetic',
                },
                'dynadot',
              ]);
          expect(changed.status).toBe(200);
          await changed.body?.cancel();
          release.resolve();
          const completed = await sync;
          expect(completed.status).toBe(200);
          await completed.body?.cancel();
          expect(await store.get('market-last-sync', account.id)).toEqual(
            retiring ? null : before,
          );
          expect(await store.get('market-sales', historyKey)).toEqual(history);
          expect(await store.list('market-listings')).toEqual({});
          if (retiring) {
            expect(await store.get('market-accounts', account.id)).toBeNull();
            expect(await store.get('market-stats', account.id)).toBeNull();
          }
        } finally {
          release.resolve();
          await Promise.allSettled([sync]);
        }
      },
      async () => {
        if (targeted || !pause || held) return;
        held = true;
        entered.resolve();
        await release.promise;
      },
      undefined,
      async (read) => {
        if (targeted && pause && read === 'market listing') {
          entered.resolve();
          await release.promise;
        }
        return read === 'account listings' && pause && !targeted;
      },
    );
  },
  20000,
);

it.each([
  'retire after list',
  'rotate after list',
  'rotate after delist',
  'cache write fault',
  'route reassignment',
] as const)(
  'preserves the confirmed market result without stale cache changes during %s',
  async (action) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let sends = 0;
    await withFixture(
      async ({ db, api }) => {
        const creds = await api('one', 'saveRegistrarCredentials', [
          'dynadot',
          { apiKey: 'synthetic', apiSecret: 'synthetic' },
          'dynadot',
        ]);
        expect(creds.status).toBe(200);
        await creds.body?.cancel();
        const started = await api('one', 'connectMarketAccount', [
          'dynadot',
          {},
          'Fixture',
          'dynadot',
        ]);
        expect(started.status).toBe(200);
        const {
          result: [account],
        } = await started.json<{ result: { id: string }[] }>();
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        const key = account.id + ':fixture.ai';
        const newerListing = {
          accountId: account.id,
          market: 'dynadot',
          name: 'fixture.ai',
          status: 'active',
          forSale: true,
          price: '98',
          currency: 'USD',
        };
        if (action === 'rotate after delist') {
          await store.put('market-listings', key, {
            ...newerListing,
            price: '57',
          });
        }
        const listingChange = {
          name: 'fixture.ai',
          price: '57',
          buyNow: true,
          forSale: true,
          currency: 'USD',
        };
        const write =
          action === 'rotate after delist'
            ? api('one', 'deleteMarketListings', [account.id, ['fixture.ai']])
            : api('one', 'writeMarketListings', [
                account.id,
                action === 'retire after list'
                  ? [listingChange, { ...listingChange, name: 'later.ai' }]
                  : [listingChange],
              ]);
        let cacheFault = false;
        try {
          await Promise.race([
            entered.promise,
            write.then(async (response) => {
              throw Error(
                'Expected a fake provider write: ' +
                  (await response.clone().text()).slice(0, 250),
              );
            }),
          ]);
          if (action === 'retire after list') {
            const retired = await api('two', 'removeRegistrarAccount', [
              'dynadot',
            ]);
            expect(retired.status).toBe(200);
            await retired.body?.cancel();
          } else if (action.startsWith('rotate')) {
            const saved = await api('two', 'saveRegistrarCredentials', [
              'dynadot',
              { apiKey: 'next-synthetic', apiSecret: 'synthetic' },
              'dynadot',
            ]);
            expect(saved.status).toBe(200);
            await saved.body?.cancel();
            await store.put('market-listings', key, newerListing);
          } else if (action === 'route reassignment') {
            await assignDynadotFixtureProxy(db);
          } else {
            await db.exec(
              "CREATE TRIGGER fail_market_cache BEFORE INSERT ON docs WHEN NEW.ns='market-listings' BEGIN SELECT RAISE(ABORT, 'synthetic cache write fault'); END",
            );
            cacheFault = true;
          }
          release.resolve();
          const completed = await write;
          expect(completed.status).toBe(200);
          const { result } = await completed.json<{ result: unknown[] }>();
          expect(result).toMatchObject(
            action === 'retire after list'
              ? [
                  { ok: true },
                  { name: 'later.ai', ok: false, error: { code: 'NOT_SENT' } },
                ]
              : [{ ok: true }],
          );
          expect(sends).toBe(1);
          expect(await store.get('market-listings', key)).toEqual(
            action.startsWith('rotate') ? newerListing : null,
          );
        } finally {
          release.resolve();
          await Promise.allSettled([write]);
          if (cacheFault) await db.exec('DROP TRIGGER fail_market_cache');
        }
      },
      undefined,
      undefined,
      async (read) => {
        if (read !== 'market write') return;
        sends++;
        entered.resolve();
        await release.promise;
      },
    );
  },
  20_000,
);

async function assignDynadotFixtureProxy(db: D1Database) {
  const { store } = await openTenantDocuments(db, new Uint8Array(32).fill(10));
  const account = await store.get('registrar-accounts', 'dynadot');
  await store.put('registrar-proxies', 'default', {
    id: 'default',
    label: 'Fixture',
    url: 'https://fixture:synthetic@1.1.1.1:8080/',
    egressIp: '1.0.0.1',
  });
  await store.put('registrar-accounts', 'dynadot', {
    ...(account as object),
    id: 'dynadot',
    registrar: 'dynadot',
    label: 'Default',
    proxyId: 'default',
  });
}

it.each([
  'credential replacement',
  'market rename',
  'route reassignment',
] as const)(
  'keeps a resumed market job bound to its queued connection during %s',
  async (mutation) => {
    let writes = 0;
    await withFixture(
      async ({ db, api }) => {
        const setup = await api('one', 'saveRegistrarCredentials', [
          'dynadot',
          { apiKey: 'synthetic', apiSecret: 'synthetic' },
          'dynadot',
        ]);
        expect(setup.status).toBe(200);
        await setup.body?.cancel();
        const market = await api('one', 'connectMarketAccount', [
          'dynadot',
          {},
          'Fixture',
          'dynadot',
        ]);
        expect(market.status).toBe(200);
        const {
          result: [account],
        } = await market.json<{ result: { id: string }[] }>();
        const job = await api('one', 'startMarketBulk', [
          [
            {
              accountId: account.id,
              name: 'fixture.ai',
              change: {
                name: 'fixture.ai',
                price: '57',
                buyNow: true,
                forSale: true,
                currency: 'USD',
              },
            },
          ],
          { kind: 'write' },
        ]);
        expect(job.status).toBe(200);
        const queued = await job.json<{ result: { status: string } }>();
        expect(queued.result.status).toBe('running');
        expect(queued.result).not.toHaveProperty('connections');
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        const checkpoint = await store.get('bulk-jobs', 'market-job');
        expect(checkpoint).toMatchObject({
          connections: {
            [account.id]: expect.stringMatching(/^[0-9a-f]{64}$/),
          },
        });
        expect(JSON.stringify(checkpoint)).not.toContain('synthetic');
        expect(writes).toBe(0);
        if (mutation === 'route reassignment')
          await assignDynadotFixtureProxy(db);
        else {
          const changed =
            mutation === 'credential replacement'
              ? await api('two', 'saveRegistrarCredentials', [
                  'dynadot',
                  { apiKey: 'next-synthetic', apiSecret: 'synthetic' },
                  'dynadot',
                ])
              : await api('two', 'renameMarketAccount', [
                  account.id,
                  'Renamed',
                ]);
          expect(changed.status).toBe(200);
          await changed.body?.cancel();
        }
        const advanced = await api('two', 'advanceMarketBulk', []);
        expect(advanced.status).toBe(200);
        const { result } = await advanced.json<{
          result: { status: string; counts: unknown; results: unknown[] };
        }>();
        expect(result.status).toBe('done');
        expect(writes).toBe(mutation === 'market rename' ? 1 : 0);
        if (mutation !== 'market rename') {
          expect(result.counts).toMatchObject({ failed: 1, ok: 0 });
          expect(result.results).toMatchObject([
            { code: 'CONNECTION_CHANGED' },
          ]);
        } else {
          expect(result.counts).toMatchObject({ failed: 0, ok: 1 });
        }
      },
      undefined,
      undefined,
      async (read) => {
        if (read === 'market write') writes++;
      },
    );
  },
  20000,
);

it('sends a queued market target once when two Workers advance the same snapshot', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let writes = 0;
  await withFixture(
    async ({ db, api }) => {
      const setup = await api('one', 'saveRegistrarCredentials', [
        'dynadot',
        { apiKey: 'synthetic', apiSecret: 'synthetic' },
        'dynadot',
      ]);
      expect(setup.status).toBe(200);
      await setup.body?.cancel();
      const market = await api('one', 'connectMarketAccount', [
        'dynadot',
        {},
        'Fixture',
        'dynadot',
      ]);
      expect(market.status).toBe(200);
      const {
        result: [account],
      } = await market.json<{ result: { id: string }[] }>();
      const queued = await api('one', 'startMarketBulk', [
        [
          {
            accountId: account.id,
            name: 'fixture.ai',
            change: {
              name: 'fixture.ai',
              price: '57',
              buyNow: true,
              forSale: true,
              currency: 'USD',
            },
          },
        ],
        { kind: 'write' },
      ]);
      expect(queued.status).toBe(200);
      await queued.body?.cancel();
      const attempts = [
        api('one', 'advanceMarketBulk', [], true),
        api('two', 'advanceMarketBulk', [], true),
      ];
      try {
        await Promise.race([
          entered.promise,
          ...attempts.map((attempt) =>
            attempt.then((r) => {
              throw Error('Expected both hydrated Worker steps: ' + r.status);
            }),
          ),
        ]);
        expect(writes).toBe(0);
        release.resolve();
        const responses = await Promise.all(attempts);
        const statuses = responses.map((r) => r.status);
        await Promise.all(responses.map((r) => r.body?.cancel()));
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        expect(statuses).toEqual([200, 200]);
        expect(writes).toBe(1);
        expect(await store.get('bulk-jobs', 'market-job')).toMatchObject({
          status: 'done',
          counts: { ok: 1, cancelled: 0 },
        });
      } finally {
        release.resolve();
        await Promise.allSettled(attempts);
      }
    },
    undefined,
    async (count) => {
      if (count === 2) entered.resolve();
      await release.promise;
    },
    async (read) => {
      if (read === 'market write') writes++;
    },
  );
}, 20000);

it.each(['cancel while active', 'recover after expiry'] as const)(
  'preserves the durable market claim when another Worker must %s',
  async (action) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let writes = 0;
    await withFixture(
      async ({ db, api }) => {
        const setup = await api('one', 'saveRegistrarCredentials', [
          'dynadot',
          { apiKey: 'synthetic', apiSecret: 'synthetic' },
          'dynadot',
        ]);
        expect(setup.status).toBe(200);
        await setup.body?.cancel();
        const market = await api('one', 'connectMarketAccount', [
          'dynadot',
          {},
          'Fixture',
          'dynadot',
        ]);
        expect(market.status).toBe(200);
        const {
          result: [account],
        } = await market.json<{ result: { id: string }[] }>();
        const names =
          action === 'cancel while active'
            ? ['fixture.ai', 'later.ai']
            : ['fixture.ai'];
        const queued = await api('one', 'startMarketBulk', [
          names.map((name) => ({
            accountId: account.id,
            name,
            change: {
              name,
              price: '57',
              buyNow: true,
              forSale: true,
              currency: 'USD',
            },
          })),
          { kind: 'write' },
        ]);
        expect(queued.status).toBe(200);
        const {
          result: { id },
        } = await queued.json<{ result: { id: string } }>();
        const running = api('one', 'advanceMarketBulk', []);
        try {
          await Promise.race([
            entered.promise,
            running.then(() => {
              throw Error('Expected a claimed market write');
            }),
          ]);
          const { store } = await openTenantDocuments(
            db,
            new Uint8Array(32).fill(10),
          );
          const readJob = async () =>
            (await store.get('bulk-jobs', 'market-job')) as {
              claim: { id: string; expiresAt: number };
              status: string;
              results: { name: string; status: string; message: string }[];
            };
          const held = await readJob();
          expect(held.claim.expiresAt).toBeGreaterThan(Date.now());
          if (action === 'recover after expiry') {
            await store.put('bulk-jobs', 'market-job', {
              ...held,
              claim: { ...held.claim, expiresAt: 1 },
            });
          }
          const contender = await api('two', 'advanceMarketBulk', []);
          expect(contender.status).toBe(200);
          const { result } = await contender.json<{
            result: { status: string; results: unknown[] };
          }>();
          if (action === 'cancel while active') {
            expect(result).toMatchObject({ status: 'running', results: [] });
            expect((await readJob()).claim).toEqual(held.claim);
            const cancelled = await api('two', 'cancelMarketBulk', [id]);
            expect(cancelled.status).toBe(200);
            await cancelled.body?.cancel();
          } else {
            expect(result).toMatchObject({
              status: 'done',
              results: [
                {
                  name: 'fixture.ai',
                  status: 'cancelled',
                  message: expect.stringContaining('outcome unknown'),
                },
              ],
            });
          }
          release.resolve();
          const completed = await running;
          expect(completed.status).toBe(200);
          await completed.body?.cancel();
          expect(writes).toBe(1);
          const finished = await readJob();
          expect(finished).not.toHaveProperty('claim');
          if (action === 'cancel while active') {
            expect(finished).toMatchObject({
              status: 'cancelled',
              results: [
                { name: 'fixture.ai', status: 'ok' },
                { name: 'later.ai', status: 'cancelled' },
              ],
            });
          } else {
            expect(finished).toMatchObject(result);
          }
        } finally {
          release.resolve();
          await Promise.allSettled([running]);
        }
      },
      undefined,
      undefined,
      async (read) => {
        if (read !== 'market write') return;
        writes++;
        entered.resolve();
        await release.promise;
      },
    );
  },
  20_000,
);

it.each(['rotate', 'rename', 'legacy job', 'legacy credentials'] as const)(
  'uses the credential version authorized by a queued registrar job after %s',
  async (action) => {
    let writes = 0;
    await withFixture(
      async ({ db, api }) => {
        const setup = await api('one', 'saveRegistrarCredentials', [
          'namecom',
          { username: 'fixture', apiToken: 'synthetic' },
          'namecom',
        ]);
        expect(setup.status).toBe(200);
        await setup.body?.cancel();
        const { raw, store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        if (action === 'legacy credentials')
          await raw.put('registrar-credentials', 'namecom', {
            username: 'fixture',
            apiToken: 'synthetic',
          });
        const synced = await api('one', 'syncRegistrar', [
          'namecom',
          'namecom',
        ]);
        expect(synced.status).toBe(200);
        await synced.body?.cancel();
        const started = await api('one', 'startBulk', [
          [
            {
              registrar: 'namecom',
              accountId: 'namecom',
              domainName: 'fixture.ai',
            },
          ],
          { kind: 'autoRenew', enabled: true },
        ]);
        if (action === 'legacy credentials') {
          expect(started.status).toBe(500);
          expect(
            await store.get('registrar-credentials', 'namecom'),
          ).toBeNull();
          expect(
            await raw.get('registrar-credentials', 'namecom'),
          ).not.toBeNull();
          expect(writes).toBe(0);
          return;
        }
        expect(started.status).toBe(200);
        const { result: job } = await started.json<{
          result: { id: string };
        }>();
        expect(job).not.toHaveProperty('connections');
        const saved = (await store.get('bulk-jobs', 'job')) as Record<
          string,
          unknown
        >;
        expect(saved.connections).toEqual({ namecom: expect.any(String) });
        if (action === 'legacy job') {
          delete saved.connections;
          await store.put('bulk-jobs', 'job', saved);
        } else {
          const changed =
            action === 'rotate'
              ? await api('two', 'saveRegistrarCredentials', [
                  'namecom',
                  { username: 'fixture', apiToken: 'replacement' },
                  'namecom',
                ])
              : await api('two', 'renameRegistrarAccount', [
                  'namecom',
                  'Renamed',
                ]);
          expect(changed.status).toBe(200);
          await changed.body?.cancel();
        }
        const stepped = await api('two', 'stepBulk', [job.id]);
        expect(stepped.status).toBe(200);
        const { result } = await stepped.json<{ result: { job: unknown } }>();
        const shouldSend = action === 'rename';
        expect(writes).toBe(shouldSend ? 1 : 0);
        expect(result.job).not.toHaveProperty('connections');
        expect(result.job).toMatchObject({
          status: 'done',
          results: [
            shouldSend
              ? { status: 'ok' }
              : {
                  status: 'failed',
                  message: expect.stringMatching(
                    /No (request|operation) was sent/,
                  ),
                },
          ],
        });
        expect(await store.get('bulk-jobs', 'job')).toMatchObject({
          status: 'done',
          results: [
            expect.objectContaining({ status: shouldSend ? 'ok' : 'failed' }),
          ],
        });
      },
      undefined,
      undefined,
      async (read) => {
        if (read === 'domain control') writes++;
      },
    );
  },
  20_000,
);

async function assignNamecomFixtureProxy(db: D1Database) {
  const { store } = await openTenantDocuments(db, new Uint8Array(32).fill(10));
  const account = await store.get('registrar-accounts', 'namecom');
  await store.put('registrar-proxies', 'default', {
    id: 'default',
    label: 'Fixture',
    url: 'https://fixture:synthetic@1.1.1.1:8080/',
    egressIp: '1.0.0.1',
  });
  await store.put('registrar-accounts', 'namecom', {
    ...(account as object),
    id: 'namecom',
    registrar: 'namecom',
    label: 'Default',
    proxyId: 'default',
  });
}

it.each([
  'before send',
  'before response',
  'unrelated account',
  'route reassignment',
] as const)(
  'admits inventory and follow-ups against current connection authority during %s',
  async (timing) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let inventoryRequests = 0;
    let quotes = 0;
    await withFixture(
      async ({ db, api }) => {
        const setup = await api('one', 'saveRegistrarCredentials', [
          'namecom',
          { username: 'fixture', apiToken: 'synthetic' },
          'namecom',
        ]);
        expect(setup.status).toBe(200);
        await setup.body?.cancel();
        const sync = api(
          'one',
          'syncRegistrar',
          ['namecom', 'namecom'],
          timing === 'before send',
        );
        try {
          await Promise.race([
            entered.promise,
            sync.then(() => {
              throw Error('Expected the inventory refresh to pause');
            }),
          ]);
          if (timing === 'route reassignment')
            await assignNamecomFixtureProxy(db);
          else {
            const id = timing === 'unrelated account' ? 'gandi' : 'namecom';
            const disabled = await api('two', 'setRegistrarEnabled', [
              id,
              false,
              id,
            ]);
            expect(disabled.status).toBe(200);
            await disabled.body?.cancel();
          }
          release.resolve();
          const response = await sync;
          expect(response.status).toBe(200);
          await response.body?.cancel();
          const { store } = await openTenantDocuments(
            db,
            new Uint8Array(32).fill(10),
          );
          expect(inventoryRequests).toBe(timing === 'before send' ? 0 : 1);
          const allowed = timing === 'unrelated account';
          expect(quotes).toBe(allowed ? 1 : 0);
          for (const ns of ['registrar-domains', 'registrar-last-sync'])
            expect((await store.get(ns, 'namecom')) !== null).toBe(allowed);
          expect(
            (await store.get('registrar-details', 'namecom:fixture.ai')) !==
              null,
          ).toBe(allowed);
        } finally {
          release.resolve();
          await Promise.allSettled([sync]);
        }
      },
      undefined,
      async () => {
        entered.resolve();
        await release.promise;
      },
      async (read) => {
        if (read === 'inventory') {
          inventoryRequests++;
          if (timing !== 'before send') {
            entered.resolve();
            await release.promise;
          }
        }
        if (read === 'quote') quotes++;
      },
    );
  },
  20_000,
);

it.each([
  'disable before dispatch',
  'disable during response',
  'rotate during response',
  'rename during response',
] as const)(
  'reads an exact registrar quote only from the current connection during %s',
  async (scenario) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const beforeDispatch = scenario === 'disable before dispatch';
    let observing = false;
    let requests = 0;
    await withFixture(
      async ({ db, api }) => {
        const setup = await api('one', 'saveRegistrarCredentials', [
          'namecom',
          { username: 'fixture', apiToken: 'synthetic' },
          'namecom',
        ]);
        expect(setup.status).toBe(200);
        await setup.body?.cancel();
        const synced = await api('one', 'syncRegistrar', [
          'namecom',
          'namecom',
        ]);
        expect(synced.status).toBe(200);
        await synced.body?.cancel();
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        const cached = await store.get(
          'registrar-details',
          'namecom:fixture.ai',
        );
        observing = true;
        const pending = api(
          'one',
          'getRegistrarRenewalQuote',
          [
            {
              registrar: 'namecom',
              accountId: 'namecom',
              domainName: 'fixture.ai',
            },
          ],
          beforeDispatch,
        );
        try {
          await Promise.race([
            entered.promise,
            pending.then(() => {
              throw Error('Expected the quote request to pause');
            }),
          ]);
          let changed: Response;
          if (scenario === 'rotate during response') {
            changed = await api('two', 'saveRegistrarCredentials', [
              'namecom',
              { username: 'fixture', apiToken: 'replacement' },
              'namecom',
            ]);
          } else if (scenario === 'rename during response') {
            changed = await api('two', 'renameRegistrarAccount', [
              'namecom',
              'Renamed',
            ]);
          } else {
            changed = await api('two', 'setRegistrarEnabled', [
              'namecom',
              false,
              'namecom',
            ]);
          }
          expect(changed.status).toBe(200);
          await changed.body?.cancel();
          release.resolve();
          const response = await pending;
          expect(response.status).toBe(200);
          const { result } = await response.json<{ result: unknown }>();
          expect(requests).toBe(beforeDispatch ? 0 : 1);
          if (scenario === 'rename during response') {
            expect(result).toMatchObject({
              domain: 'fixture.ai',
              renewal: 80,
              source: 'api',
            });
          } else {
            expect(result).toBeNull();
          }
          expect(
            await store.get('registrar-details', 'namecom:fixture.ai'),
          ).toEqual(scenario === 'rotate during response' ? null : cached);
        } finally {
          release.resolve();
          await Promise.allSettled([pending]);
        }
      },
      undefined,
      async () => {
        entered.resolve();
        await release.promise;
      },
      async (read) => {
        if (read !== 'quote' || !observing) return;
        requests++;
        entered.resolve();
        await release.promise;
      },
    );
  },
  20_000,
);

it.each([
  ['getUrlForwarding', 'disable before dispatch'],
  ['getEmailForwarding', 'disable during response'],
  ['getTransferOut', 'rotate during response'],
  ['getTransferOut', 'rename during response'],
] as const)(
  'qualifies %s against the holding connection during %s',
  async (method, scenario) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const beforeDispatch = scenario === 'disable before dispatch';
    const expectedRead =
      method === 'getTransferOut' ? 'transfer-out read' : 'forwarding read';
    let requests = 0;
    await withFixture(
      async ({ api }) => {
        const setup = await api('one', 'saveRegistrarCredentials', [
          'dynadot',
          { apiKey: 'synthetic', apiSecret: 'synthetic' },
          'dynadot',
        ]);
        expect(setup.status).toBe(200);
        await setup.body?.cancel();
        const pending = api(
          'one',
          method,
          [
            {
              registrar: 'dynadot',
              accountId: 'dynadot',
              domainName: 'fixture.ai',
            },
          ],
          beforeDispatch,
        );
        try {
          await Promise.race([
            entered.promise,
            pending.then(async (response) => {
              throw Error(
                'Expected the control read to pause: ' +
                  response.status +
                  ' ' +
                  (await response.clone().text()),
              );
            }),
          ]);
          let changed: Response;
          if (scenario === 'rotate during response') {
            changed = await api('two', 'saveRegistrarCredentials', [
              'dynadot',
              { apiKey: 'replacement', apiSecret: 'synthetic' },
              'dynadot',
            ]);
          } else if (scenario === 'rename during response') {
            changed = await api('two', 'renameRegistrarAccount', [
              'dynadot',
              'Renamed',
            ]);
          } else {
            changed = await api('two', 'setRegistrarEnabled', [
              'dynadot',
              false,
              'dynadot',
            ]);
          }
          expect(changed.status).toBe(200);
          await changed.body?.cancel();
          release.resolve();
          const response = await pending;
          expect(requests).toBe(beforeDispatch ? 0 : 1);
          if (scenario === 'rename during response') {
            expect(response.status).toBe(200);
            expect((await response.json<{ result: unknown }>()).result).toEqual(
              {
                status: 'pending',
                rawStatus: 'Waiting For Approval',
                requestedAt: '2026-10-29T12:00:00.000Z',
                expiresAt: '2026-11-03T12:00:00.000Z',
                completedAt: null,
              },
            );
          } else {
            expect(response.status).toBe(500);
            expect(await response.json()).toMatchObject({
              error: beforeDispatch
                ? expect.stringMatching(/disabled.*No operation was sent/)
                : expect.stringMatching(/connection changed while reading/),
            });
          }
        } finally {
          release.resolve();
          await Promise.allSettled([pending]);
        }
      },
      undefined,
      async () => {
        entered.resolve();
        await release.promise;
      },
      async (read) => {
        if (read !== expectedRead) return;
        requests++;
        if (!beforeDispatch) {
          entered.resolve();
          await release.promise;
        }
      },
    );
  },
  20_000,
);

it.each([
  'disable before dispatch',
  'rotate during response',
  'rename during response',
] as const)(
  'admits a registration quote against the connected account during %s',
  async (scenario) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const beforeDispatch = scenario === 'disable before dispatch';
    let calls = 0;
    await withFixture(
      async ({ api }) => {
        const configured = await api('one', 'saveRegistrarCredentials', [
          'namecom',
          { username: 'fixture', apiToken: 'synthetic' },
          'namecom',
        ]);
        expect(configured.status).toBe(200);
        await configured.body?.cancel();
        const pending = api(
          'one',
          'getRegistrationQuote',
          ['namecom', 'fixture.ai', 'namecom'],
          beforeDispatch,
        );
        try {
          await Promise.race([
            entered.promise,
            pending.then(() => {
              throw Error('Expected the registration quote to pause');
            }),
          ]);
          const updated = beforeDispatch
            ? await api('two', 'setRegistrarEnabled', [
                'namecom',
                false,
                'namecom',
              ])
            : scenario === 'rotate during response'
              ? await api('two', 'saveRegistrarCredentials', [
                  'namecom',
                  { username: 'fixture', apiToken: 'replacement' },
                  'namecom',
                ])
              : await api('two', 'renameRegistrarAccount', [
                  'namecom',
                  'Renamed',
                ]);
          expect(updated.status).toBe(200);
          await updated.body?.cancel();
          release.resolve();
          const response = await pending;
          expect(calls).toBe(beforeDispatch ? 0 : 1);
          if (scenario === 'rename during response') {
            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({
              result: { amount: '18.00', currency: 'USD' },
            });
          } else {
            expect(response.status).toBe(500);
            expect(await response.json()).toMatchObject({
              error: beforeDispatch
                ? expect.stringMatching(/disabled.*No operation was sent/)
                : expect.stringMatching(/connection changed while reading/),
            });
          }
        } finally {
          release.resolve();
          await Promise.allSettled([pending]);
        }
      },
      undefined,
      async () => {
        entered.resolve();
        await release.promise;
      },
      async (read) => {
        if (read !== 'quote') return;
        calls++;
        if (!beforeDispatch) {
          entered.resolve();
          await release.promise;
        }
      },
    );
  },
  20_000,
);

it.each([
  'disable before dispatch',
  'disable during reply',
  'rotate during reply',
  'assign proxy during reply',
  'rename during reply',
] as const)(
  'qualifies the saved-account Web diagnostic during %s',
  async (scenario) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const beforeDispatch = scenario === 'disable before dispatch';
    let calls = 0;
    await withFixture(
      async ({ api, db }) => {
        const configured = await api('one', 'saveRegistrarCredentials', [
          'namecom',
          { username: 'fixture', apiToken: 'synthetic' },
          'namecom',
        ]);
        expect(configured.status).toBe(200);
        await configured.body?.cancel();
        const pending = api(
          'one',
          'testRegistrarAccount',
          ['namecom', 'namecom'],
          beforeDispatch,
        );
        try {
          await Promise.race([
            entered.promise,
            pending.then(() => {
              throw Error('Expected the diagnostic to pause');
            }),
          ]);
          if (scenario === 'assign proxy during reply') {
            await assignNamecomFixtureProxy(db);
          } else {
            const changed =
              scenario === 'rotate during reply'
                ? await api('two', 'saveRegistrarCredentials', [
                    'namecom',
                    { username: 'fixture', apiToken: 'replacement' },
                    'namecom',
                  ])
                : scenario === 'rename during reply'
                  ? await api('two', 'renameRegistrarAccount', [
                      'namecom',
                      'Renamed',
                    ])
                  : await api('two', 'setRegistrarEnabled', [
                      'namecom',
                      false,
                      'namecom',
                    ]);
            expect(changed.status).toBe(200);
            await changed.body?.cancel();
          }
          release.resolve();
          const response = await pending;
          expect(calls).toBe(beforeDispatch ? 0 : 1);
          if (scenario === 'rename during reply') {
            expect(response.status).toBe(200);
            expect(await response.json()).toEqual({
              result: { success: true, message: 'Connection successful' },
            });
          } else {
            expect(response.status).toBe(500);
            expect(await response.json()).toMatchObject({
              error: beforeDispatch
                ? expect.stringMatching(/disabled.*No operation was sent/)
                : expect.stringMatching(/connection changed while reading/i),
            });
          }
        } finally {
          release.resolve();
          await Promise.allSettled([pending]);
        }
      },
      undefined,
      async () => {
        entered.resolve();
        await release.promise;
      },
      async (read) => {
        if (read !== 'inventory') return;
        calls++;
        if (!beforeDispatch) {
          entered.resolve();
          await release.promise;
        }
      },
    );
  },
  20_000,
);

it('leaves queued registrar writes unsent when their selected route changes before dispatch', async () => {
  let writes = 0;
  await withFixture(
    async ({ api, db }) => {
      const credentials = { username: 'fixture', apiToken: 'synthetic' };
      const configured = await api('one', 'saveRegistrarCredentials', [
        'namecom',
        credentials,
        'namecom',
      ]);
      expect(configured.status).toBe(200);
      await configured.body?.cancel();
      const setup = await api('one', 'syncRegistrar', ['namecom', 'namecom']);
      expect(setup.status).toBe(200);
      await setup.body?.cancel();
      const started = await api('one', 'startBulk', [
        [
          {
            registrar: 'namecom',
            domainName: 'fixture.ai',
            accountId: 'namecom',
          },
        ],
        { kind: 'autoRenew', enabled: true },
      ]);
      expect(started.status).toBe(200);
      const {
        result: { id },
      } = await started.json<{ result: { id: string } }>();
      const { store } = await openTenantDocuments(
        db,
        new Uint8Array(32).fill(10),
      );
      await assignNamecomFixtureProxy(db);
      expect(await store.get('registrar-credentials', 'namecom')).toEqual(
        credentials,
      );

      const response = await api('two', 'stepBulk', [id]);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        result: {
          job: {
            status: 'done',
            results: [
              {
                status: 'failed',
                message: expect.stringMatching(
                  /connection changed.*No operation was sent/,
                ),
              },
            ],
          },
        },
      });
      expect(writes).toBe(0);
    },
    undefined,
    undefined,
    async (read) => {
      if (read === 'domain control') writes++;
    },
  );
}, 20_000);

it('merges concurrent enable and disable updates from two Workers', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await withFixture(
    async ({ db, api }) => {
      const { store } = await openTenantDocuments(
        db,
        new Uint8Array(32).fill(10),
      );
      await store.put('registrars', 'disabled', ['gandi', 'porkbun']);
      const attempts = [
        api('one', 'setRegistrarEnabled', ['namecom', false, 'namecom'], true),
        api('two', 'setRegistrarEnabled', ['gandi', true, 'gandi'], true),
      ];
      try {
        await Promise.race([
          entered.promise,
          ...attempts.map((attempt) =>
            attempt.then(() => {
              throw Error('Expected both hydrated writes');
            }),
          ),
        ]);
        release.resolve();
        const responses = await Promise.all(attempts);
        expect(responses.map((response) => response.status)).toEqual([
          200, 200,
        ]);
        await Promise.all(responses.map((response) => response.body?.cancel()));
        const disabled = (await store.get(
          'registrars',
          'disabled',
        )) as string[];
        expect(disabled.sort()).toEqual(['namecom', 'porkbun']);
      } finally {
        release.resolve();
        await Promise.allSettled(attempts);
      }
    },
    undefined,
    async (count) => {
      if (count === 2) entered.resolve();
      await release.promise;
    },
  );
}, 20_000);

it.each(['queued', 'direct'] as const)(
  'blocks a hydrated %s registrar write after another Worker durably disables the account',
  async (path) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let writes = 0;
    await withFixture(
      async ({ db, api }) => {
        const setup = await api('one', 'saveRegistrarCredentials', [
          'namecom',
          { username: 'fixture', apiToken: 'synthetic' },
          'namecom',
        ]);
        expect(setup.status).toBe(200);
        await setup.body?.cancel();
        const inventory = await api('one', 'syncRegistrar', [
          'namecom',
          'namecom',
        ]);
        expect(inventory.status).toBe(200);
        await inventory.body?.cancel();
        const target = {
          registrar: 'namecom',
          accountId: 'namecom',
          domainName: 'fixture.ai',
        };
        const operation = { kind: 'autoRenew', enabled: true };
        let request: Promise<Response>;
        if (path === 'queued') {
          const start = await api('one', 'startBulk', [[target], operation]);
          expect(start.status).toBe(200);
          const { result: job } = await start.json<{
            result: { id: string };
          }>();
          request = api('one', 'stepBulk', [job.id], true);
        } else {
          request = api('one', 'applyDomainOp', [target, operation], true);
        }
        try {
          await Promise.race([
            entered.promise,
            request.then(() => {
              throw Error('Expected the operation to wait after hydration');
            }),
          ]);
          const disabled = await api('two', 'setRegistrarEnabled', [
            'namecom',
            false,
            'namecom',
          ]);
          expect(disabled.status).toBe(200);
          await disabled.body?.cancel();
          const { store } = await openTenantDocuments(
            db,
            new Uint8Array(32).fill(10),
          );
          expect(await store.get('registrars', 'disabled')).toEqual([
            'namecom',
          ]);
          release.resolve();
          const response = await request;
          expect(response.status).toBe(200);
          const { result } = await response.json<{ result: unknown }>();
          expect(writes).toBe(0);
          const failure = {
            status: 'failed',
            message: expect.stringMatching(/disabled.*No operation was sent/i),
          };
          if (path === 'queued')
            expect(result).toMatchObject({
              job: { status: 'done', results: [failure] },
            });
          else expect(result).toMatchObject(failure);
        } finally {
          release.resolve();
          await Promise.allSettled([request]);
        }
      },
      undefined,
      async () => {
        entered.resolve();
        await release.promise;
      },
      async (read) => {
        if (read === 'domain control') writes++;
      },
    );
  },
  20_000,
);

it('claims a queued registrar target once across concurrent Workers', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let writes = 0;
  await withFixture(
    async ({ db, api }) => {
      const setup = await api('one', 'saveRegistrarCredentials', [
        'namecom',
        { username: 'fixture', apiToken: 'synthetic' },
        'namecom',
      ]);
      expect(setup.status).toBe(200);
      await setup.body?.cancel();
      const inventory = await api('one', 'syncRegistrar', [
        'namecom',
        'namecom',
      ]);
      expect(inventory.status).toBe(200);
      await inventory.body?.cancel();
      const start = await api('one', 'startBulk', [
        [
          {
            registrar: 'namecom',
            accountId: 'namecom',
            domainName: 'fixture.ai',
          },
        ],
        { kind: 'autoRenew', enabled: true },
      ]);
      expect(start.status).toBe(200);
      const {
        result: { id },
      } = await start.json<{ result: { id: string } }>();
      const attempts = [
        api('one', 'stepBulk', [id], true),
        api('two', 'stepBulk', [id], true),
      ];
      try {
        await Promise.race([
          entered.promise,
          ...attempts.map((attempt) =>
            attempt.then((r) => {
              throw Error('Expected both hydrated steps: ' + r.status);
            }),
          ),
        ]);
        expect(writes).toBe(0);
        release.resolve();
        const results = await Promise.all(attempts);
        const statuses = results.map((r) => r.status);
        await Promise.all(results.map((r) => r.body?.cancel()));
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        expect(statuses).toEqual([200, 200]);
        expect(writes).toBe(1);
        expect(await store.get('bulk-jobs', 'job')).toMatchObject({
          status: 'done',
          counts: { ok: 1, cancelled: 0 },
        });
      } finally {
        release.resolve();
        await Promise.allSettled(attempts);
      }
    },
    undefined,
    async (count) => {
      if (count === 2) entered.resolve();
      await release.promise;
    },
    async (read) => {
      if (read === 'domain control') writes++;
    },
  );
}, 20000);

it('keeps an expired registrar claim unknown while recording its late confirmed history', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let writes = 0;
  await withFixture(
    async ({ db, api }) => {
      const setup = await api('one', 'saveRegistrarCredentials', [
        'namecom',
        { username: 'fixture', apiToken: 'synthetic' },
        'namecom',
      ]);
      expect(setup.status).toBe(200);
      await setup.body?.cancel();
      const inventory = await api('one', 'syncRegistrar', [
        'namecom',
        'namecom',
      ]);
      expect(inventory.status).toBe(200);
      await inventory.body?.cancel();
      const start = await api('one', 'startBulk', [
        [
          {
            registrar: 'namecom',
            accountId: 'namecom',
            domainName: 'fixture.ai',
          },
        ],
        { kind: 'autoRenew', enabled: true },
      ]);
      expect(start.status).toBe(200);
      const {
        result: { id },
      } = await start.json<{ result: { id: string } }>();
      const sending = api('one', 'stepBulk', [id]);
      try {
        await Promise.race([
          entered.promise,
          sending.then(() => {
            throw Error('Expected the claimed provider request');
          }),
        ]);
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        const claimed = (await store.get('bulk-jobs', 'job')) as {
          claim: { id: string; expiresAt: number };
        };
        const checkedAt = Date.now();
        const contender = await api('two', 'stepBulk', [id]);
        expect(contender.status).toBe(200);
        const live = await contender.json<{
          result: { job: { status: string }; nextAt: number };
        }>();
        expect(live.result).toMatchObject({
          job: { status: 'running', results: [] },
        });
        expect(live.result.nextAt).toBeGreaterThanOrEqual(checkedAt);
        expect(live.result.nextAt).toBeLessThanOrEqual(Date.now() + 5000);
        expect(live.result.nextAt).toBeLessThan(claimed.claim.expiresAt);
        expect(writes).toBe(1);
        await store.put('bulk-jobs', 'job', {
          ...claimed,
          claim: { ...claimed.claim, expiresAt: 1 },
        });
        const recovery = await api('two', 'stepBulk', [id]);
        expect(recovery.status).toBe(200);
        const recovered = await recovery.json<{
          result: { job: { status: string } };
        }>();
        expect(recovered.result.job).toMatchObject({
          status: 'done',
          results: [
            {
              status: 'cancelled',
              message: expect.stringContaining('outcome unknown'),
            },
          ],
        });
        release.resolve();
        const completed = await sending;
        expect(completed.status).toBe(200);
        await completed.body?.cancel();
        expect(writes).toBe(1);
        const final = await store.get('bulk-jobs', 'job');
        expect(final).toMatchObject({
          status: 'done',
          counts: { ok: 0, cancelled: 1 },
          results: [
            {
              status: 'cancelled',
              message: expect.stringContaining('outcome unknown'),
            },
          ],
        });
        expect(final).not.toHaveProperty('claim');
        expect(Object.values(await store.list('domain-events'))).toContainEqual(
          expect.objectContaining({
            type: 'changed',
            domain: 'fixture.ai',
            accountId: 'namecom',
            setting: 'autoRenew',
            after: true,
          }),
        );
      } finally {
        release.resolve();
        await Promise.allSettled([sending]);
      }
    },
    undefined,
    undefined,
    async (read) => {
      if (read !== 'domain control') return;
      writes++;
      entered.resolve();
      await release.promise;
    },
  );
}, 20000);

it.each(['assignment', 'removal'] as const)(
  'keeps proxy references consistent when a competing Worker commits %s first',
  async (first) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    await withFixture(
      async ({ api, db }) => {
        const original = { username: 'fixture', apiToken: 'original' };
        const replacement = { ...original, apiToken: 'replacement' };
        const save = (worker: 'one' | 'two', pause?: boolean) =>
          api(
            worker,
            'saveRegistrarCredentials',
            ['namecom', replacement, 'namecom', true],
            pause,
          );
        const remove = (worker: 'one' | 'two', pause?: boolean) =>
          api(worker, 'removeProxySettings', [], pause);
        const consume = async (response: Response, status = 200) => {
          expect(response.status, await response.text()).toBe(status);
        };
        await consume(
          await api('one', 'saveProxySettings', [
            { url: 'https://proxy:fixture@1.1.1.1:8080/', egressIp: '1.0.0.1' },
          ]),
        );
        await consume(
          await api('one', 'saveRegistrarCredentials', [
            'namecom',
            original,
            'namecom',
            false,
          ]),
        );
        await consume(
          await api('one', 'renameRegistrarAccount', [
            'namecom',
            'Fixture account',
          ]),
        );
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        const market = {
          id: 'market-fixture',
          market: 'spaceship',
          label: 'Market fixture',
          proxyId: 'default',
          enabled: false,
          createdAt: 1,
        };
        const paused =
          first === 'assignment' ? remove('one', true) : save('one', true);
        try {
          await Promise.race([
            entered.promise,
            paused.then(() => {
              throw new Error('Expected the hydrated request to pause.');
            }),
          ]);
          // Insert a standalone market account after Worker one's hydration.
          await store.put('market-accounts', market.id, market);
          if (first === 'assignment') {
            await consume(await save('two'));
            expect(
              await store.get('registrar-accounts', 'namecom'),
            ).toMatchObject({ proxyId: 'default' });
          } else {
            await consume(await remove('two'));
          }
          release.resolve();
          const resumed = await paused;
          const body = await resumed.text();
          if (first === 'removal') {
            expect(resumed.ok, body).toBe(false);
            expect(body).toMatch(/no proxy is configured/);
          } else {
            expect(resumed.status, body).toBe(200);
          }
          expect(await store.get('registrar-proxies', 'default')).toBeNull();
          expect(await store.get('registrar-accounts', 'namecom')).toEqual({
            id: 'namecom',
            registrar: 'namecom',
            label: 'Fixture account',
          });
          expect(await store.get('registrar-credentials', 'namecom')).toEqual(
            first === 'assignment' ? replacement : original,
          );
          expect(await store.get('market-accounts', market.id)).toEqual({
            ...market,
            proxyId: null,
          });
        } finally {
          release.resolve();
          await Promise.allSettled([paused]);
        }
      },
      undefined,
      async () => {
        entered.resolve();
        await release.promise;
      },
    );
  },
  20_000,
);

it.each([
  ['proxy URL', 'inventory'],
  ['proxy egress', 'inventory'],
  ['display label', 'inventory'],
  ['proxy URL', 'candidate batch'],
  ['display label', 'candidate batch'],
] as const)(
  'qualifies candidate publication after another Worker changes the %s at %s',
  async (change, stage) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let calls = 0;
    await withFixture(
      async ({ api, db, rows, proxyEgresses }) => {
        const initial = {
          url: 'https://proxy:fixture@1.1.1.1:8080/',
          egressIp: '1.0.0.1',
        };
        const profile = await api('one', 'saveProxySettings', [initial]);
        expect(profile.status, await profile.text()).toBe(200);
        const connect = () =>
          api('one', 'connectRegistrarAccount', [
            'namecom',
            { username: 'fixture', apiToken: 'synthetic' },
            'Proxy candidate',
            true,
          ]);
        const candidate = connect();
        const namespace = 'registrar-proxies';
        const id = 'default';
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        try {
          await Promise.race([
            entered.promise,
            candidate.then(() => {
              throw new Error(
                'Expected candidate validation or publication to pause.',
              );
            }),
          ]);
          if (change === 'display label') {
            const existing = (await store.get(namespace, id)) as object;
            await store.put(namespace, id, {
              ...existing,
              label: 'Renamed proxy',
            });
          } else {
            const next =
              change === 'proxy URL'
                ? {
                    ...initial,
                    url: 'https://replacement:fixture@8.8.8.8:8080/',
                  }
                : { ...initial, egressIp: '8.8.4.4' };
            const response = await api('two', 'saveProxySettings', [next]);
            expect(response.status, await response.text()).toBe(200);
          }
          release.resolve();
          const response = await candidate;
          if (change === 'display label') {
            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({
              result: { success: true, account: { proxyId: id } },
            });
          } else {
            expect(response.ok).toBe(false);
            expect(await response.text()).toMatch(
              /connection route changed during validation/,
            );
            expect((await rows()).results).toEqual([]);
            const fresh = await connect();
            expect(fresh.status).toBe(200);
            expect(await fresh.json()).toMatchObject({
              result: { success: true, account: { proxyId: id } },
            });
          }
          expect((await rows()).results).toHaveLength(2);
          expect(proxyEgresses).toEqual(
            change === 'display label'
              ? [initial.egressIp]
              : [
                  initial.egressIp,
                  change === 'proxy egress' ? '8.8.4.4' : initial.egressIp,
                ],
          );
        } finally {
          release.resolve();
          await Promise.allSettled([candidate]);
        }
      },
      undefined,
      undefined,
      async (kind) => {
        if (kind !== stage || ++calls !== 1) return;
        entered.resolve();
        await release.promise;
      },
    );
  },
  20_000,
);

it.each(['rotate credentials', 'disable account', 'disable sibling'] as const)(
  'checks saved dispatch against a concurrent D1 change to %s',
  async (action) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let enablementReads = 0;
    let inventoryCalls = 0;
    await withFixture(
      async ({ api, proxyEgresses }) => {
        const profile = await api('one', 'saveProxySettings', [
          { url: 'https://proxy:fixture@1.1.1.1:8080/', egressIp: '1.0.0.1' },
        ]);
        expect(profile.status, await profile.text()).toBe(200);
        const setup = await api('one', 'saveRegistrarCredentials', [
          'namecom',
          { username: 'fixture', apiToken: 'synthetic-original' },
          'namecom',
          true,
        ]);
        expect(setup.status, await setup.text()).toBe(200);

        const pending = api('one', 'testRegistrarAccount', [
          'namecom',
          'namecom',
        ]);
        try {
          await Promise.race([
            entered.promise,
            pending.then(() => {
              throw new Error('Expected the final enablement read to pause.');
            }),
          ]);
          const changed =
            action === 'rotate credentials'
              ? await api('two', 'saveRegistrarCredentials', [
                  'namecom',
                  { username: 'fixture', apiToken: 'synthetic-replacement' },
                  'namecom',
                ])
              : await api('two', 'setRegistrarEnabled', [
                  action === 'disable sibling' ? 'gandi' : 'namecom',
                  false,
                  action === 'disable sibling' ? 'gandi' : 'namecom',
                ]);
          expect(changed.status, await changed.text()).toBe(200);
          release.resolve();
          const response = await pending;
          const body = await response.json();
          if (action === 'disable sibling') {
            expect(response.status).toBe(200);
            expect(body).toMatchObject({ result: { success: true } });
            expect(inventoryCalls).toBe(1);
            expect(proxyEgresses).toEqual(['1.0.0.1']);
          } else {
            expect(response.status).toBe(500);
            expect(body).toMatchObject({
              error: expect.stringMatching(/connection changed while reading/i),
            });
            expect(inventoryCalls).toBe(0);
            expect(proxyEgresses).toEqual([]);
          }
        } finally {
          release.resolve();
          await Promise.allSettled([pending]);
        }
      },
      undefined,
      undefined,
      async (read) => {
        if (read === 'inventory') inventoryCalls++;
        if (read !== 'registrar enablement' || ++enablementReads !== 2) return;
        entered.resolve();
        await release.promise;
      },
    );
  },
  20_000,
);

it.each([
  ['registrar', 'recover expired claim'],
  ['market', 'recover expired claim'],
  ['market', 'cancel before send'],
  ['market', 'rotate linked credentials'],
] as const)(
  'checks %s ownership and connection together when a second Worker must %s',
  async (kind, action) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const market = kind === 'market';
    const registrar = market ? 'dynadot' : 'namecom';
    const credentials = market
      ? { apiKey: 'synthetic-original', apiSecret: 'fixture-secret' }
      : { username: 'fixture', apiToken: 'synthetic-original' };
    const key = market ? 'market-job' : 'job';
    const step = market ? 'advanceMarketBulk' : 'stepBulk';
    const selectedCheck = market ? 'market claim' : 'registrar enablement';
    let armed = false;
    let checks = 0;
    let providerCalls = 0;

    await withFixture(
      async ({ db, api }) => {
        const consume = async (response: Response) => {
          expect(response.status, await response.clone().text()).toBe(200);
          return response;
        };
        await consume(
          await api('one', 'saveRegistrarCredentials', [
            registrar,
            credentials,
            registrar,
          ]),
        );
        let start: Response;
        if (market) {
          const connected = await consume(
            await api('one', 'connectMarketAccount', [
              registrar,
              {},
              'Fixture',
              registrar,
            ]),
          );
          const {
            result: [{ id: accountId }],
          } = await connected.json<{ result: { id: string }[] }>();
          start = await consume(
            await api('one', 'startMarketBulk', [
              [
                {
                  accountId,
                  name: 'fixture.ai',
                  change: {
                    name: 'fixture.ai',
                    price: '57',
                    buyNow: true,
                    forSale: true,
                    currency: 'USD',
                  },
                },
              ],
              { kind: 'write' },
            ]),
          );
        } else {
          await consume(
            await api('one', 'syncRegistrar', [registrar, registrar]),
          );
          start = await consume(
            await api('one', 'startBulk', [
              [{ registrar, accountId: registrar, domainName: 'fixture.ai' }],
              { kind: 'autoRenew', enabled: true },
            ]),
          );
        }
        const {
          result: { id },
        } = await start.json<{ result: { id: string } }>();
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        const args = market ? [] : [id];
        armed = true;
        const pending = api('one', step, args);
        try {
          await Promise.race([
            entered.promise,
            pending.then(() => {
              throw new Error(
                'Expected the last admission before the provider to pause.',
              );
            }),
          ]);
          expect(providerCalls).toBe(0);
          if (action === 'recover expired claim') {
            const held = (await store.get('bulk-jobs', key)) as {
              claim: { id: string; expiresAt: number };
            };
            expect(held.claim.expiresAt).toBeGreaterThan(Date.now());
            await store.put('bulk-jobs', key, {
              ...held,
              claim: { ...held.claim, expiresAt: 1 },
            });
            const response = await consume(await api('two', step, args));
            const recovered = await response.json();
            expect(recovered).toMatchObject(
              market
                ? {
                    result: {
                      status: 'done',
                      results: [
                        {
                          status: 'cancelled',
                          message: expect.stringContaining('outcome unknown'),
                        },
                      ],
                    },
                  }
                : {
                    result: {
                      job: {
                        status: 'done',
                        results: [
                          {
                            status: 'cancelled',
                            message: expect.stringContaining('outcome unknown'),
                          },
                        ],
                      },
                    },
                  },
            );
          } else if (action === 'cancel before send') {
            await consume(await api('two', 'cancelMarketBulk', [id]));
          } else {
            await consume(
              await api('two', 'saveRegistrarCredentials', [
                registrar,
                { ...credentials, apiKey: 'synthetic-replacement' },
                registrar,
              ]),
            );
          }
          release.resolve();
          await consume(await pending);
          expect(providerCalls).toBe(0);
          const finished = await store.get('bulk-jobs', key);
          expect(finished).toMatchObject({ counts: { ok: 0 } });
          if (action === 'recover expired claim')
            expect(finished).toMatchObject({
              results: [
                {
                  status: 'cancelled',
                  message: expect.stringContaining('outcome unknown'),
                },
              ],
            });
        } finally {
          release.resolve();
          await Promise.allSettled([pending]);
        }
      },
      undefined,
      undefined,
      async (read) => {
        if (!armed) return;
        if (
          read === 'domain control' ||
          read === 'market listing' ||
          read === 'market write' ||
          read === 'account listings'
        )
          providerCalls++;
        if (read !== selectedCheck || ++checks !== 2) return;
        entered.resolve();
        await release.promise;
      },
    );
  },
  20_000,
);

it.each(['stable', 'credentials', 'route'] as const)(
  'binds the packaged GoDaddy quote to its connection during %s',
  async (scenario) => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let requests = 0;
    await withFixture(
      async ({ db, api }) => {
        const setup = await api('one', 'saveRegistrarCredentials', [
          'godaddy',
          { apiToken: 'synthetic' },
          'godaddy',
        ]);
        expect(setup.status, await setup.text()).toBe(200);
        const synced = await api('one', 'syncRegistrar', [
          'godaddy',
          'godaddy',
        ]);
        expect(synced.status, await synced.text()).toBe(200);
        const { store } = await openTenantDocuments(
          db,
          new Uint8Array(32).fill(10),
        );
        const before = await store.get(
          'registrar-details',
          'godaddy:fixture.com',
        );
        const pending = api('one', 'getRegistrarRenewalQuote', [
          {
            registrar: 'godaddy',
            accountId: 'godaddy',
            domainName: 'fixture.com',
          },
        ]);
        try {
          await Promise.race([
            entered.promise,
            pending.then(() => {
              throw Error('Expected one owned quote');
            }),
          ]);
          if (scenario === 'route') {
            const profile = await api('two', 'saveProxySettings', [
              {
                url: 'https://proxy:fixture@1.1.1.1:8080/',
                egressIp: '1.0.0.1',
              },
            ]);
            expect(profile.status, await profile.text()).toBe(200);
          }
          if (scenario !== 'stable') {
            const changed = await api('two', 'saveRegistrarCredentials', [
              'godaddy',
              { apiToken: scenario === 'route' ? 'synthetic' : 'replacement' },
              'godaddy',
              scenario === 'route',
            ]);
            expect(changed.status, await changed.text()).toBe(200);
          }
          release.resolve();
          const response = await pending;
          expect(response.status).toBe(200);
          const { result } = await response.json<{ result: unknown }>();
          expect(requests).toBe(1);
          if (scenario === 'stable')
            expect(result).toMatchObject({
              domain: 'fixture.com',
              accountId: 'godaddy',
              renewal: 1159,
              currency: 'JPY',
              source: 'api',
              observedAt: expect.any(Number),
              inventoryAt: expect.any(Number),
            });
          else expect(result).toBeNull();
          expect(JSON.stringify(result)).not.toContain('fixture-secret');
          expect(
            await store.get('registrar-details', 'godaddy:fixture.com'),
          ).toEqual(before);
        } finally {
          release.resolve();
          await Promise.allSettled([pending]);
        }
      },
      undefined,
      undefined,
      async (read) => {
        if (read === 'owned renewal') {
          requests++;
          entered.resolve();
          await release.promise;
        }
      },
    );
  },
  30000,
);

it('keeps last-good GoDaddy data across repeated 401s and a rejected replacement, then recovers on the original connection', async () => {
  let reject = false;
  await withFixture(
    async ({ api }) => {
      const save = (apiToken: string) =>
        api('one', 'saveRegistrarCredentials', [
          'godaddy',
          { apiToken },
          'godaddy',
        ]);
      const sync = async () =>
        (await api('one', 'syncRegistrar', ['godaddy', 'godaddy'])).json<{
          result: { domains: { domainName: string }[]; errors: unknown[] };
        }>();
      const meta = async () =>
        (
          await (
            await api('two', 'getRegistrarMetadata', [])
          ).json<{ result: import('../shared/ipc').RegistrarMeta[] }>()
        ).result.find((m) => m.name === 'godaddy')!.sync;
      expect((await save('synthetic')).status).toBe(200);
      expect((await sync()).result.domains[0].domainName).toBe('fixture.com');
      const last = (await meta()).lastSyncedAt!;
      reject = true;
      for (const state of ['retry', 'paused']) {
        expect((await sync()).result.domains[0].domainName).toBe('fixture.com');
        expect(await meta()).toMatchObject({
          authentication: { state },
          lastSyncedAt: last,
        });
      }
      expect((await save('invalid-replacement')).status).toBeGreaterThanOrEqual(
        400,
      );
      expect(await meta()).toMatchObject({
        authentication: { state: 'paused' },
        lastSyncedAt: last,
        domainCount: 1,
      });
      reject = false;
      expect((await save('valid-replacement')).status).toBe(200);
      expect((await sync()).result.errors).toEqual([]);
      const fresh = await meta();
      expect(fresh.lastSyncedAt).toBeGreaterThan(last);
      expect(fresh.authentication).toBeUndefined();
      expect(fresh.lastError).toBeFalsy();
    },
    undefined,
    undefined,
    async (read) => (read === 'godaddy inventory' ? !reject : undefined),
  );
}, 30000);
