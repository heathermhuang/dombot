import { afterEach, expect, it, vi } from 'vitest';
import { lookupDomain, publicFields } from './mobile-registration';

const base = 'https://rdap.registry.example/v1/';
const directory = {
  services: [
    [['net'], [base]],
    [['example'], ['http://untrusted.example', 'https://local.internal/']],
  ],
};
const userDomain = 'example.net';
const sample = {
  ldhName: 'EXAMPLE.NET',
  objectClassName: 'domain',
  events: [
    { eventAction: 'registration', eventDate: '2000-02-02T00:00:00Z' },
    { eventAction: 'expiration', eventDate: '2028-12-31T00:00:00Z' },
  ],
  entities: [
    {
      roles: ['registrant'],
      vcardArray: ['vcard', [['fn', {}, 'text', 'Do not return me']]],
    },
    {
      roles: ['registrar'],
      vcardArray: ['vcard', [['fn', {}, 'text', 'Dynadot LLC']]],
    },
  ],
  status: ['auto renew period'],
  price: 123,
  autoRenew: true,
};
afterEach(() => {
  vi.unstubAllGlobals();
});
it('only accepts exact authoritative matches and does not infer billing or renewal settings', () => {
  expect(publicFields(userDomain, sample)).toEqual({
    domain: userDomain,
    registrarLabel: 'Dynadot',
    createdDate: '2000-02-02',
    expirationDate: '2028-12-31',
  });
  expect(() => publicFields('different.net', sample)).toThrow();
  expect(() =>
    publicFields(userDomain, { ...sample, objectClassName: 'nameserver' }),
  ).toThrow();
  const fields = publicFields(userDomain, {
    ...sample,
    events: [
      ...sample.events,
      { eventAction: 'expiration', eventDate: '2029-09-09' },
    ],
  });
  expect(fields.expirationDate).toBeUndefined();
  expect(
    publicFields(userDomain, {
      ...sample,
      events: [{ eventAction: 'expiration', eventDate: '2027-02-30' }],
    }).expirationDate,
  ).toBeUndefined();
});
it('rejects invalid input before contacting any registry', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  for (const value of [
    'www.example.net',
    'example.net/path',
    'foo@bar.com',
    '_internal.example.net',
    'https://example.com',
  ])
    expect((await lookupDomain(value)).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});
it('caches only the bootstrap, does not forward session headers and handles partial data, missing records and outages', async () => {
  let answer = () => Response.json(sample);
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    expect(init.redirect).toBe('manual');
    expect(new Headers(init.headers).has('Authorization')).toBe(false);
    expect(new Headers(init.headers).has('cookie')).toBe(false);
    return url === 'https://data.iana.org/rdap/dns.json'
      ? Response.json(directory)
      : answer();
  });
  vi.stubGlobal('fetch', fetcher);
  const run = async (d = userDomain) => await (await lookupDomain(d)).json();
  expect(await run('EXAMPLE.NET')).toMatchObject({
    status: 'found',
    row: { domain: userDomain, registrarLabel: 'Dynadot' },
  });
  expect(fetcher.mock.calls[1][0]).toBe(base + 'domain/example.net');
  answer = () =>
    Response.json({ ldhName: userDomain, events: sample.events.slice(1) });
  expect(await run()).toEqual({
    status: 'found',
    row: { domain: userDomain, expirationDate: '2028-12-31' },
  });
  answer = () => new Response('<html>404</html>', { status: 404 });
  expect(await run()).toMatchObject({ status: 'unavailable' });
  answer = () =>
    Response.json(
      { errorCode: 404, rdapConformance: ['rdap_level_0'] },
      { status: 404 },
    );
  expect(await run()).toEqual({
    status: 'notFound',
    row: { domain: userDomain },
  });
  answer = () => new Response(null, { status: 429 });
  expect(await run()).toEqual({
    status: 'unavailable',
    row: { domain: userDomain },
  });
  answer = () => Response.json({ ...sample, ldhName: 'wrong.net' });
  expect(await run()).toMatchObject({ status: 'unavailable' });
  expect(await run('missing.example')).toMatchObject({ status: 'unsupported' });
  expect(fetcher).toHaveBeenCalledTimes(7);
});
