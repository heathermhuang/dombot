import { readFileSync, readdirSync } from 'node:fs';
import { build } from 'esbuild';
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { openTenantDocuments } from './storage/d1-doc-store';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const password = 'synthetic-renewal-runtime-password';
const origin = 'https://selfhost.example';
const root = new Uint8Array(32).fill(9);
let domains: string[];
let quoteRequests: string[];
let firstQuote: ReturnType<typeof Promise.withResolvers<void>>;
let otherQuote: ReturnType<typeof Promise.withResolvers<void>>;
let finishOtherQuote: ReturnType<typeof Promise.withResolvers<Response>>;
let overlappingQuote: ReturnType<typeof Promise.withResolvers<void>>;
let finishSuccess: ReturnType<typeof Promise.withResolvers<Response>>;
let finishOverlap: ReturnType<typeof Promise.withResolvers<Response>>;
let script: string;
let runtime: Miniflare;

beforeAll(async () => {
  const bundled = await build({
    entryPoints: ['src/worker/index.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    external: ['cloudflare:sockets'],
  });
  script = bundled.outputFiles[0].text;
}, 30_000);

beforeEach(async () => {
  domains = ['first.ai', 'second.ai'];
  quoteRequests = [];
  otherQuote = Promise.withResolvers<void>();
  finishOtherQuote = Promise.withResolvers<Response>();
  firstQuote = Promise.withResolvers<void>();
  overlappingQuote = Promise.withResolvers<void>();
  finishSuccess = Promise.withResolvers<Response>();
  finishOverlap = Promise.withResolvers<Response>();
  const workers = ['one', 'two'].map((name) => ({
    name,
    modules: true,
    script,
    d1Databases: { DB: 'renewal-shared-runtime' },
    bindings: {
      DOMBOT_AUTH: 'password',
      DOMBOT_PASSWORD: password,
      DOMBOT_SECRET: btoa(String.fromCharCode(...root)),
    },
    serviceBindings: { ASSETS: () => new Response('synthetic assets') },
    outboundService: async (request: Request) => {
      const url = new URL(request.url);
      expect(url.hostname).toBe('api.dynadot.com');
      expect(request.method).toBe('GET');
      if (url.pathname === '/restful/v2/domains')
        return Response.json({
          code: 200,
          data: {
            domain_info_list: (request.headers.get('Authorization') ===
            'Bearer synthetic-other'
              ? ['other.ai']
              : domains
            ).map((domain_name) => ({
              domain_name,
              registration_date: '2024-01-01T00:00:00Z',
              expiration_date: '2031-01-01T00:00:00Z',
            })),
          },
        });
      expect(url.pathname).toBe('/api3.json');
      expect(url.searchParams.get('command')).toBe('renew');
      expect(url.searchParams.get('price_check')).toBe('1');
      const name = url.searchParams.get('domain')!;
      quoteRequests.push(name);
      if (name === 'other.ai') {
        otherQuote.resolve();
        return finishOtherQuote.promise;
      }
      if (
        quoteRequests.filter((domain) => domain !== 'other.ai').length === 1
      ) {
        firstQuote.resolve();
        return finishSuccess.promise;
      }
      overlappingQuote.resolve();
      return finishOverlap.promise;
    },
  }));
  runtime = new Miniflare(convertV4MiniflareOptions({ cf: false, workers }));
  const db = await runtime.getD1Database('DB', 'one');
  for (const name of readdirSync('migrations')
    .filter((file) => file.endsWith('.sql'))
    .sort())
    await db.exec(
      readFileSync('migrations/' + name, 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
}, 30_000);
afterEach(async () => {
  await runtime?.dispose();
});

it.each([
  'contended',
  'expired',
  'replaced',
  'completed',
  'refreshed before late 429',
  'refreshed before late quote',
  'refreshed while another account quotes',
  'queue write failed',
  'disabled before late quote',
  'unrelated disable before late quote',
])(
  'fences self-hosted renewal steps across isolates while %s',
  async (scenario) => {
    const one = await runtime.getWorker('one');
    const two = await runtime.getWorker('two');
    const call = (
      worker: typeof one,
      path: string,
      body: unknown,
      cookie?: string,
    ) =>
      worker.fetch(origin + path, {
        method: 'POST',
        headers: {
          Referer: origin + '/',
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '192.0.2.1',
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify(body),
      });
    const login = await call(one, '/auth/login', { password });
    expect(login.status, await login.clone().text()).toBe(200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const api = async (
      worker: typeof one,
      name: string,
      args: unknown[] = [],
    ) => {
      const response = await call(worker, '/api/' + name, { args }, cookie);
      expect(response.status, await response.clone().text()).toBe(200);
      return (await response.json<{ result: unknown }>()).result;
    };
    const { id } = (await api(one, 'createRegistrarAccount', [
      'dynadot',
      'Fixture',
    ])) as { id: string };
    await api(one, 'saveRegistrarCredentials', [
      'dynadot',
      { apiKey: 'synthetic', apiSecret: 'synthetic' },
      id,
    ]);
    await api(one, 'syncRegistrar', ['dynadot', id]);
    expect(await api(one, 'listPortfolio', [false])).toMatchObject({
      renewalPricing: { remaining: 2 },
    });

    let otherId: string | undefined;
    if (scenario === 'refreshed while another account quotes') {
      const other = (await api(one, 'createRegistrarAccount', [
        'dynadot',
        'Other',
      ])) as { id: string };
      otherId = other.id;
      await api(one, 'saveRegistrarCredentials', [
        'dynadot',
        { apiKey: 'synthetic-other', apiSecret: 'synthetic' },
        otherId,
      ]);
      await api(one, 'syncRegistrar', ['dynadot', otherId]);
    }

    const db = await runtime.getD1Database('DB', 'one');
    const quote = () =>
      Response.json({
        RenewResponse: {
          Status: 'price_check_success',
          PriceInfo: 'Renew Fee: 140.00 in USD',
        },
      });
    const limited = () =>
      new Response('Too many requests', {
        status: 429,
        headers: { 'Retry-After': '60' },
      });
    const first = call(one, '/api/stepRenewalPricing', { args: [] }, cookie);
    let second: ReturnType<typeof api> | undefined;
    try {
      await Promise.race([
        firstQuote.promise,
        first.then(() => {
          throw new Error('Expected a quote before the first response');
        }),
      ]);
      if (scenario === 'queue write failed') {
        const { store } = await openTenantDocuments(db, root);
        const pending = await store.get('renewal-pricing-jobs', id);
        expect(pending).toMatchObject({ pending: ['first.ai', 'second.ai'] });
        await db.exec(
          "CREATE TRIGGER fixture_block_quote_queue BEFORE UPDATE ON docs WHEN NEW.ns = 'renewal-pricing-jobs' BEGIN SELECT RAISE(ABORT, 'synthetic queue write failure'); END;",
        );
        finishSuccess.resolve(quote());
        const response = await first;
        expect(response.status).toBe(500);
        await response.body?.cancel();
        expect({
          detail: await store.get('registrar-details', id + ':first.ai'),
          pending: await store.get('renewal-pricing-jobs', id),
        }).toEqual({ detail: null, pending });

        // A later worker can retry the fully rolled-back logical commit.
        await db.exec('DROP TRIGGER fixture_block_quote_queue');
        second = api(two, 'stepRenewalPricing');
        await Promise.race([
          overlappingQuote.promise,
          second.then(() => {
            throw new Error('Expected the pending quote to restart');
          }),
        ]);
        finishOverlap.resolve(quote());
        expect(await second).toMatchObject({ remaining: 1 });
        expect(await store.get('renewal-pricing-jobs', id)).toMatchObject({
          pending: ['second.ai'],
        });
        expect(
          await store.get('registrar-details', id + ':first.ai'),
        ).toMatchObject({
          data: { renewalQuote: { renewal: 70, currency: 'USD' } },
        });
        expect(quoteRequests).toEqual(['first.ai', 'first.ai']);
        return;
      }
      if (
        scenario === 'disabled before late quote' ||
        scenario === 'unrelated disable before late quote'
      ) {
        const disabledId =
          scenario === 'disabled before late quote' ? id : 'gandi';
        const disabled = disabledId === id;
        const { store } = await openTenantDocuments(db, root);
        const pending = await store.get('renewal-pricing-jobs', id);
        await api(two, 'setRegistrarEnabled', [
          disabled ? 'dynadot' : 'gandi',
          false,
          disabledId,
        ]);
        expect(await store.get('registrars', 'disabled')).toEqual([disabledId]);
        finishSuccess.resolve(quote());
        const response = await first;
        expect(response.status).toBe(200);
        expect(
          (await response.json<{ result: unknown }>()).result,
        ).toMatchObject({
          remaining: disabled ? 0 : 1,
          failed: 0,
        });
        const job = await store.get('renewal-pricing-jobs', id);
        const detail = await store.get('registrar-details', id + ':first.ai');
        if (disabled) {
          expect(job).toEqual(pending);
          expect(detail).toBeNull();
        } else {
          expect(job).toMatchObject({ pending: ['second.ai'] });
          expect(detail).toMatchObject({
            data: { renewalQuote: { renewal: 70, currency: 'USD' } },
          });
        }
        expect(quoteRequests).toEqual(['first.ai']);
        return;
      }
      if (scenario.startsWith('refreshed')) {
        if (otherId)
          await Promise.race([
            otherQuote.promise,
            first.then(() => {
              throw new Error('Expected the independent quote');
            }),
          ]);
        domains = ['second.ai'];
        await api(two, 'syncRegistrar', ['dynadot', id]);
        const { store } = await openTenantDocuments(db, root);
        const current = await store.get('renewal-pricing-jobs', id);
        expect(current).toMatchObject({ pending: ['second.ai'] });
        finishSuccess.resolve(
          scenario === 'refreshed before late 429' ? limited() : quote(),
        );
        if (otherId) finishOtherQuote.resolve(quote());
        const response = await first;
        expect({
          status: response.status,
          job: await store.get('renewal-pricing-jobs', id),
          removedQuote: await store.get('registrar-details', id + ':first.ai'),
        }).toEqual({ status: 500, job: current, removedQuote: null });
        await response.body?.cancel();
        if (otherId) {
          expect(
            await store.get('renewal-pricing-jobs', otherId),
          ).toMatchObject({ pending: [] });
          expect(
            await store.get('registrar-details', otherId + ':other.ai'),
          ).toMatchObject({
            data: { renewalQuote: { renewal: 70, currency: 'USD' } },
          });
        }
        expect([...quoteRequests].sort()).toEqual(
          otherId ? ['first.ai', 'other.ai'] : ['first.ai'],
        );
        return;
      }
      if (scenario !== 'contended')
        await db
          .prepare('UPDATE renewal_pricing_lease SET expires_at = 0')
          .run();
      if (scenario === 'expired') {
        finishSuccess.resolve(limited());
        const response = await first;
        expect(response.status).toBe(500);
        await response.body?.cancel();
        expect(await api(two, 'listPortfolio', [false])).toMatchObject({
          renewalPricing: { remaining: 2, failed: 0 },
        });
        expect(
          await db
            .prepare('SELECT COUNT(*) AS total FROM renewal_pricing_lease')
            .first('total'),
        ).toBe(0);
        expect(quoteRequests).toEqual(['first.ai']);
        return;
      }
      second = api(two, 'stepRenewalPricing');
      if (scenario === 'contended') {
        await Promise.race([second, overlappingQuote.promise]);
        finishSuccess.resolve(quote());
        const firstResult = await first;
        expect(firstResult.status).toBe(200);
        expect(
          (await firstResult.json<{ result: unknown }>()).result,
        ).toMatchObject({ remaining: 1 });
        finishOverlap.resolve(limited());
        expect(await second).toMatchObject({ remaining: 2 });
        expect(quoteRequests).toEqual(['first.ai']);
      } else {
        await Promise.race([
          overlappingQuote.promise,
          second.then(() => {
            throw new Error('Expected a replacement owner to start a quote');
          }),
        ]);
        if (scenario === 'completed') {
          finishOverlap.resolve(quote());
          expect(await second).toMatchObject({ remaining: 1 });
        }
        finishSuccess.resolve(limited());
        const firstResult = await first;
        expect(firstResult.status).toBe(500);
        await firstResult.body?.cancel();
        if (scenario === 'replaced') {
          expect(
            await db
              .prepare('SELECT COUNT(*) AS total FROM renewal_pricing_lease')
              .first('total'),
          ).toBe(1);
          finishOverlap.resolve(quote());
          expect(await second).toMatchObject({ remaining: 1 });
        }
        expect(quoteRequests).toEqual(['first.ai', 'first.ai']);
      }
      expect(await api(two, 'listPortfolio', [false])).toMatchObject({
        renewalPricing: { remaining: 1 },
      });
      expect(
        await db
          .prepare('SELECT COUNT(*) AS total FROM renewal_pricing_lease')
          .first('total'),
      ).toBe(0);
    } finally {
      finishSuccess.resolve(new Response(null, { status: 500 }));
      finishOtherQuote.resolve(new Response(null, { status: 500 }));
      finishOverlap.resolve(new Response(null, { status: 500 }));
      await Promise.allSettled(second ? [first, second] : [first]);
    }
  },
  30_000,
);
