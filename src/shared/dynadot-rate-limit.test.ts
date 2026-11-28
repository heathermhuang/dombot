import { describeDynadotRequest } from './dynadot-request';
import { describe, expect, it } from 'vitest';
import {
  dynadotRetryAfter,
  inspectDynadotRateLimit,
  encodeDynadotRateLimit,
  encodeDynadotUncertainRecovery,
  setDynadotCircuitHeader,
  takeDynadotCircuitHeader,
  readDynadotRateLimit,
} from './dynadot-rate-limit';
const bytes = (value: string) => new TextEncoder().encode(value);
describe('safe Dynadot 429 diagnostics', () => {
  it.each([
    ['Too many failed requests from your IP address.', 'failed_request_ip'],
    [
      'You have reached the maximum allowed requests within the concurrent limit of your account.',
      'concurrency',
    ],
    [
      'Daily quota for the command has been reached. Please try again tomorrow.',
      'daily_quota',
    ],
    [
      'Too many requests. Rate limit exceeded. Please try again after 60 seconds.',
      'request_rate',
    ],
    ['PRIVATE_KEY customer.example', 'unknown'],
  ])(
    'classifies without retaining response description: %s',
    (description, reason) => {
      const d = inspectDynadotRateLimit(
        describeDynadotRequest(
          'https://api.dynadot.com/restful/v2/domains?key=PRIVATE_KEY',
        ).route.endpoint,
        new Headers({
          'Retry-After': '180',
          'X-Request-ID': '3bf56232-7150-4ad1-8d45-ef7533e0d024',
          'CF-Ray': '1234567890abcdef-SIN',
        }),
        bytes(JSON.stringify({ code: 429, error: { description } })),
      );
      expect(d).toMatchObject({
        reason,
        endpoint: 'inventory',
        format: 'json',
        retryAfterSeconds: 180,
        retryAfterSource: 'seconds',
      });
      expect(JSON.stringify(d)).not.toMatch(
        /PRIVATE_KEY|customer\.example|https|description/,
      );
      expect(
        readDynadotRateLimit(
          new Error('HTTP 429 ' + encodeDynadotRateLimit(d)),
        ),
      ).toEqual(d);
    },
  );
  it('distinguishes edge HTML and discards arbitrary correlation headers', () => {
    const d = inspectDynadotRateLimit(
      describeDynadotRequest(
        'https://api.dynadot.com/restful/v2/domains/customer.example',
      ).route.endpoint,
      new Headers({
        'X-Request-ID': 'PRIVATE_KEY',
        'CF-Ray': 'email@example.test',
      }),
      bytes('<html>Cloudflare cf-chl-challenge PRIVATE_KEY</html>'),
    );
    expect(d).toMatchObject({
      reason: 'edge_challenge',
      format: 'html',
      endpoint: 'other',
      retryAfterSource: 'fallback',
    });
    expect(d.requestId).toBeUndefined();
    expect(d.edgeRequestId).toBeUndefined();
    expect(JSON.stringify(d)).not.toMatch(/PRIVATE_KEY|example/);
  });
  it('does not accept invalid or oversized diagnostic markers', () => {
    expect(
      readDynadotRateLimit(new Error('[dynadot429:{"reason":"PRIVATE_KEY"}]')),
    ).toBeUndefined();
    expect(
      readDynadotRateLimit(new Error('[dynadot429:' + 'x'.repeat(500) + ']')),
    ).toBeUndefined();
  });
});

it('classifies the single-name REST search as pricing', () => {
  expect(
    inspectDynadotRateLimit(
      describeDynadotRequest(
        'https://api.dynadot.com/restful/v2/domains/private.example/search?show_price=true',
      ).route.endpoint,
      new Headers(),
      bytes('Too many failed requests from your IP address.'),
    ),
  ).toMatchObject({ reason: 'failed_request_ip', endpoint: 'pricing' });
});

it('keeps malformed and out-of-range retry headers bounded', () => {
  expect(dynadotRetryAfter('1e100')).toEqual({
    seconds: 60,
    source: 'fallback',
  });
  expect(dynadotRetryAfter('1.5')).toEqual({ seconds: 2, source: 'seconds' });
});

it('consumes a circuit header and discards invalid metadata', () => {
  const wireName = 'X-DomBot-Dynadot-Circuit';
  const circuit = {
    state: 'open',
    reason: 'failed_request_ip',
    scope: 'global',
    probes: 1,
    notBefore: 8501,
  } as const;
  const headers = new Headers({ [wireName]: 'not JSON' });
  expect(takeDynadotCircuitHeader(headers)).toBeUndefined();
  expect(headers.has(wireName)).toBe(false);
  setDynadotCircuitHeader(headers, circuit);
  expect(takeDynadotCircuitHeader(headers)).toEqual(circuit);
  expect(headers.has(wireName)).toBe(false);
  setDynadotCircuitHeader(headers, circuit);
  setDynadotCircuitHeader(headers);
  expect(headers.has(wireName)).toBe(false);
});

it.each([
  [5000, 4],
  [9000, 1],
])(
  'rounds the uncertain recovery deadline at %i to %i seconds',
  (now, seconds) => {
    const marker = encodeDynadotUncertainRecovery(
      {
        state: 'open',
        reason: 'failed_request_ip',
        scope: 'global',
        probes: 1,
        notBefore: 8501,
      },
      'json',
      now,
    );
    expect(readDynadotRateLimit(new Error(marker))).toMatchObject({
      endpoint: 'inventory',
      format: 'json',
      outcome: 'uncertain',
      retryAfterSeconds: seconds,
      retryAfterSource: 'fallback',
    });
  },
);

it.each([
  ['/restful/v2/domains', 'GET', 'inventory', 'inventory'],
  ['/restful/v2/domains', 'POST', 'other', 'other'],
  ['/restful/v2/accounts/info', 'GET', 'other', 'account'],
  ['/restful/v2/domains/fake.test/search', 'GET', 'pricing', 'pricing'],
  ['/restful/v2/domains/bulk_search', 'GET', 'pricing', 'pricing'],
  ['/unrelated/bulk_search', 'GET', 'other', 'other'],
  ['/api3.json?command=renew&price_check=1', 'GET', 'pricing', 'pricing'],
  ['/api3.json?command=renew&price_check=0', 'GET', 'other', 'other'],
  ['/api3.json?command=account_info', 'GET', 'other', 'other'],
])(
  'classifies %s %s for scheduling and diagnostics',
  (path, method, purpose, endpoint) => {
    const url = new URL(path, 'https://api.dynadot.com');
    const request = new Request(url, { method });
    const route = describeDynadotRequest(request).route;
    expect(route.endpoint === 'account' ? 'other' : route.endpoint).toBe(
      purpose,
    );
    expect(
      inspectDynadotRateLimit(route.endpoint, new Headers(), bytes('')),
    ).toMatchObject({
      endpoint,
    });
  },
);
