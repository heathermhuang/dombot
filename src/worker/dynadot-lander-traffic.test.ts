import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { exportPKCS8, generateKeyPair, jwtVerify } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  dynadotLanderTrafficConfig,
  readDynadotLanderTraffic,
} from './dynadot-lander-traffic';

const tokenUrl = 'https://oauth2.googleapis.com/token';
const reportUrl =
  'https://analyticsdata.googleapis.com/v1beta/properties/123:runReport';
const clientEmail = 'test@example.com';
const through = '2026-12-07';
let key: Awaited<ReturnType<typeof generateKeyPair>>;
let config: NonNullable<ReturnType<typeof dynadotLanderTrafficConfig>>;

beforeAll(async () => {
  key = await generateKeyPair('RS256', { extractable: true });
  const settings = dynadotLanderTrafficConfig(
    JSON.stringify({
      propertyId: '123',
      clientEmail,
      privateKey: await exportPKCS8(key.privateKey),
      domains: ['a.example', 'b.example', 'c.example'],
    }),
  );
  if (!settings) throw Error('Invalid fixture.');
  config = settings;
});

function row(date: string, path: string, count: string) {
  return {
    dimensionValues: [{ value: date }, { value: path }],
    metricValues: [{ value: count }],
  };
}

describe('Dynadot lander traffic', () => {
  it('requests one property and counts only its selected Dynadot lander paths', async () => {
    const checked = vi.fn<typeof fetch>(async (request, init) => {
      if (request === tokenUrl) {
        const assertion = (init?.body as URLSearchParams).get('assertion');
        const { payload } = await jwtVerify(assertion!, key.publicKey, {
          audience: tokenUrl,
          issuer: clientEmail,
        });
        expect(payload.scope).toBe(
          'https://www.googleapis.com/auth/analytics.readonly',
        );
        return Response.json({ access_token: 'mock-access-token' });
      }
      expect(request).toBe(reportUrl);
      expect(new Headers(init?.headers).get('Authorization')).toBe(
        'Bearer mock-access-token',
      );
      const report = JSON.parse(String(init?.body));
      expect(report.dateRanges).toEqual([
        { startDate: '2025-12-08', endDate: through },
      ]);
      expect(
        report.dimensionFilter.andGroup.expressions.map(({ filter }) => filter),
      ).toEqual([
        {
          fieldName: 'hostName',
          stringFilter: {
            matchType: 'EXACT',
            value: 'forsale.dynadot.com',
            caseSensitive: true,
          },
        },
        {
          fieldName: 'eventName',
          stringFilter: {
            matchType: 'EXACT',
            value: 'page_view',
            caseSensitive: true,
          },
        },
        {
          fieldName: 'pagePath',
          inListFilter: {
            values: [
              '/a.example',
              '/a.example/',
              '/forsale/a.example',
              '/forsale/a.example/',
              '/b.example',
              '/b.example/',
              '/forsale/b.example',
              '/forsale/b.example/',
            ],
            caseSensitive: true,
          },
        },
      ]);
      return Response.json({
        rowCount: 3,
        rows: [
          row('20261206', '/a.example', '2'),
          row('20261207', '/a.example/', '3'),
          row('20261206', '/forsale/b.example', '4'),
        ],
      });
    });
    expect(
      await readDynadotLanderTraffic(
        config,
        new Set(['unrelated.example', 'b.example', 'a.example']),
        through,
        checked,
      ),
    ).toEqual({
      status: 'ready',
      days: [
        { date: through, views: 3 },
        { date: '2026-12-06', views: 6 },
      ],
    });
    expect(checked).toHaveBeenCalledTimes(2);
  });

  it('reads reports through the Worker fetch implementation', async () => {
    const script = await build({
      stdin: {
        resolveDir: process.cwd(),
        contents: `
          import { dynadotLanderTrafficConfig, readDynadotLanderTraffic } from './src/worker/dynadot-lander-traffic';
          export default { async fetch(_request, env) {
            const config = dynadotLanderTrafficConfig(env.TEST_GA4_CONFIG);
            return Response.json(await readDynadotLanderTraffic(config, new Set(['a.example']), '2026-12-07'));
          } };
        `,
      },
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      external: ['cloudflare:*', 'node:*'],
    });
    const calls: string[] = [];
    const runtime = new Miniflare(
      convertV4MiniflareOptions({
        cf: false,
        workers: [
          {
            name: 'dynadot-ga4-test',
            modules: true,
            script: script.outputFiles[0].text,
            compatibilityDate: '2026-09-09',
            compatibilityFlags: ['nodejs_compat'],
            bindings: { TEST_GA4_CONFIG: JSON.stringify(config) },
            outboundService: async (request) => {
              calls.push(request.url);
              if (request.url === tokenUrl)
                return Response.json({ access_token: 'fixture-token' });
              if (request.url === reportUrl)
                return Response.json({
                  rowCount: 1,
                  rows: [row('20261207', '/a.example', '2')],
                });
              return new Response(null, { status: 403 });
            },
          },
        ],
      }),
    );
    try {
      const response = await runtime.dispatchFetch('https://worker.test/');
      expect(await response.json()).toEqual({
        status: 'ready',
        days: [{ date: through, views: 2 }],
      });
      expect(calls).toEqual([tokenUrl, reportUrl]);
    } finally {
      await runtime.dispose();
    }
  });

  it('rejects a token redirect without making a report request', async () => {
    const checked = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(null, {
        status: 307,
        headers: { location: 'https://example.com/not-google' },
      }),
    );
    expect(
      await readDynadotLanderTraffic(
        config,
        new Set(['a.example']),
        through,
        checked,
      ),
    ).toEqual({
      status: 'unavailable',
    });
    expect(checked).toHaveBeenCalledExactlyOnceWith(
      tokenUrl,
      expect.objectContaining({ redirect: 'manual' }),
    );
  });

  it('skips Google completely when none of the current listings are configured', async () => {
    const checked = vi.fn<typeof fetch>();
    expect(
      await readDynadotLanderTraffic(
        config,
        new Set(['elsewhere.example']),
        through,
        checked,
      ),
    ).toBeUndefined();
    expect(checked).not.toHaveBeenCalled();
  });

  it.each([
    { rowCount: 2, rows: [row('20261206', '/a.example', '2')] },
    { rowCount: 1, rows: [row('20261206', '/forsale/b.example', '2')] },
    { rowCount: 0, metadata: { subjectToThresholding: true } },
  ])('rejects incomplete or out-of-scope data', async (reply) => {
    const checked = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ access_token: 'mock-access-token' }),
      )
      .mockResolvedValueOnce(Response.json(reply));
    expect(
      await readDynadotLanderTraffic(
        config,
        new Set(['a.example']),
        through,
        checked,
      ),
    ).toEqual({ status: 'unavailable' });
  });
});
