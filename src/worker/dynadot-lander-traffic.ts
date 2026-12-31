import { importPKCS8, SignJWT } from 'jose';
import { z } from 'zod';
import { isDomainKey, toAscii } from '../shared/domain-name';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import type { DynadotLanderTraffic } from '../shared/markets';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const LANDER_HOST = 'forsale.dynadot.com';
const READ_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const LANDER_PATH_PREFIXES = ['/', '/forsale/'];
const REPORT_LIMIT = 365 * 100 * LANDER_PATH_PREFIXES.length * 2;
const configSchema = z.object({
  propertyId: z.string().regex(/^[1-9][0-9]{0,19}$/),
  clientEmail: z.email().max(254),
  privateKey: z.string().startsWith('-----BEGIN PRIVATE KEY-----').max(16_000),
  domains: z
    .array(z.string().transform(toAscii).refine(isDomainKey))
    .min(1)
    .max(100),
});
const responseSchema = z.object({
  rowCount: z.number().int().min(0).max(REPORT_LIMIT).optional(),
  rows: z
    .array(
      z.object({
        dimensionValues: z.tuple([
          z.object({ value: z.string() }),
          z.object({ value: z.string() }),
        ]),
        metricValues: z.tuple([z.object({ value: z.string().regex(/^\d+$/) })]),
      }),
    )
    .max(REPORT_LIMIT)
    .default([]),
  metadata: z
    .object({
      subjectToThresholding: z.boolean().optional(),
      dataLossFromOtherRow: z.boolean().optional(),
      samplingMetadatas: z.array(z.unknown()).optional(),
    })
    .optional(),
});

export function dynadotLanderTrafficConfig(value: string | undefined) {
  if (!value) return null;
  try {
    return configSchema.parse(JSON.parse(value));
  } catch {
    return null;
  }
}

export async function readDynadotLanderTraffic(
  config: z.infer<typeof configSchema>,
  selectedNames: ReadonlySet<string>,
  through: string,
  request: typeof fetch = fetch,
): Promise<DynadotLanderTraffic | undefined> {
  const domains = [...new Set(config.domains)].filter((domain) =>
    selectedNames.has(domain),
  );
  if (!domains.length) return undefined;
  const paths = new Set(
    domains.flatMap((domain) =>
      LANDER_PATH_PREFIXES.flatMap((prefix) => [
        prefix + domain,
        prefix + domain + '/',
      ]),
    ),
  );
  const start = new Date(through);
  start.setUTCDate(start.getUTCDate() - 364);
  const from = start.toISOString().slice(0, 10);
  try {
    const assertion = await new SignJWT({ scope: READ_SCOPE })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(config.clientEmail)
      .setAudience(TOKEN_URL)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(await importPKCS8(config.privateKey, 'RS256'));
    const tokenResponse = await request(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    const token = z
      .object({ access_token: z.string().min(1) })
      .parse(await jsonResponse(tokenResponse, 16_384));
    const exact = (fieldName: string, value: string) => ({
      filter: {
        fieldName,
        stringFilter: { matchType: 'EXACT', value, caseSensitive: true },
      },
    });
    const report = await request(
      'https://analyticsdata.googleapis.com/v1beta/properties/' +
        config.propertyId +
        ':runReport',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token.access_token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dimensions: [{ name: 'date' }, { name: 'pagePath' }],
          metrics: [{ name: 'eventCount' }],
          dateRanges: [{ startDate: from, endDate: through }],
          limit: String(365 * paths.size),
          dimensionFilter: {
            andGroup: {
              expressions: [
                exact('hostName', LANDER_HOST),
                exact('eventName', 'page_view'),
                {
                  filter: {
                    fieldName: 'pagePath',
                    inListFilter: { values: [...paths], caseSensitive: true },
                  },
                },
              ],
            },
          },
        }),
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      },
    );
    const { rowCount, rows, metadata } = responseSchema.parse(
      await jsonResponse(report, 6_000_000),
    );
    if (
      (rowCount ?? 0) !== rows.length ||
      metadata?.subjectToThresholding ||
      metadata?.dataLossFromOtherRow ||
      metadata?.samplingMetadatas?.length
    )
      return { status: 'unavailable' };
    const counts = new Map<string, number>();
    const seen = new Set<string>();
    for (const row of rows) {
      const [{ value: day }, { value: path }] = row.dimensionValues;
      const views = Number(row.metricValues[0].value);
      const date = day.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
      const key = date + path;
      if (
        !paths.has(path) ||
        date === day ||
        date < from ||
        date > through ||
        !Number.isSafeInteger(views) ||
        seen.has(key)
      )
        return { status: 'unavailable' };
      seen.add(key);
      const sum = (counts.get(date) ?? 0) + views;
      if (!Number.isSafeInteger(sum)) return { status: 'unavailable' };
      if (sum) counts.set(date, sum);
    }
    return {
      status: 'ready',
      days: [...counts]
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([date, views]) => ({ date, views })),
    };
  } catch {
    return { status: 'unavailable' };
  }
}

// Workers support manual redirects. Reject every non-2xx response here so
// signed assertions and bearer tokens only reach their configured Google endpoints.
async function jsonResponse(
  response: Response,
  maxBytes: number,
): Promise<unknown> {
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Google Analytics request failed.');
  }
  return JSON.parse(await readBoundedUtf8(response.body, maxBytes));
}
