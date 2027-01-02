import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryDocStore } from '../storage/doc-store';
import { configureStore, hydrateStores } from '../storage/namespace';
import {
  cachedRegistrationLookup,
  lookupRegistrations,
} from './registration-lookup';

const registered = {
  events: [
    { eventAction: 'registration', eventDate: '2010-01-02T00:00:00Z' },
    { eventAction: 'expiration', eventDate: '2027-01-02T00:00:00Z' },
  ],
  entities: [
    {
      roles: ['registrar'],
      publicIds: [{ type: 'IANA Registrar ID', identifier: '625' }],
      vcardArray: ['vcard', [['fn', {}, 'text', 'Name.com, Inc.']]],
    },
  ],
};

/** A response as if rdap.org had redirected to the registry's own server. */
function fromRegistry(body: string, status: number): Response {
  const response = new Response(body, {
    status,
    headers: {
      'Content-Type': body.startsWith('{') ? 'application/json' : 'text/html',
    },
  });
  Object.defineProperty(response, 'redirected', { value: true });
  return response;
}

beforeEach(async () => {
  configureStore(new MemoryDocStore());
  await hydrateStores();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('lookupRegistrations', () => {
  it("reads registrar and dates, and treats the registry's 404 as unregistered", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('free-name'))
        return fromRegistry(
          '{"errorCode":404,"rdapConformance":["rdap_level_0"]}',
          404,
        );
      return new Response(JSON.stringify(registered), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const rows = await lookupRegistrations(['Held.com', 'free-name.com']);
    expect(rows['held.com']).toMatchObject({
      registered: true,
      registrar: 'Name.com, Inc.',
      registrarIanaId: 625,
      registrarLabel: 'Name.com',
      mappedRegistrar: 'namecom',
      created: '2010-01-02T00:00:00Z',
      expires: '2027-01-02T00:00:00Z',
    });
    expect(rows['free-name.com']).toMatchObject({ registered: false });

    await lookupRegistrations(['held.com', 'free-name.com']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('sends a DomBot User-Agent', async () => {
    let headers: Record<string, string> = {};
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        headers = (init?.headers ?? {}) as Record<string, string>;
        return new Response(JSON.stringify(registered), { status: 200 });
      }),
    );
    await lookupRegistrations(['ua.com']);
    expect(headers['user-agent']).toMatch(/^DomBot\//);
  });

  it('reads a nested reseller and shows it when mapped', async () => {
    const viaReseller = {
      ...registered,
      entities: [
        {
          roles: ['registrar'],
          publicIds: [{ type: 'IANA Registrar ID', identifier: '269' }],
          vcardArray: ['vcard', [['fn', {}, 'text', 'Key-Systems GmbH']]],
          entities: [
            {
              roles: ['reseller'],
              vcardArray: ['vcard', [['fn', {}, 'text', 'iwantmyname']]],
            },
          ],
        },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify(viaReseller), { status: 200 }),
      ),
    );
    const rows = await lookupRegistrations(['resold.com']);
    expect(rows['resold.com']).toMatchObject({
      registrar: 'Key-Systems GmbH',
      registrarIanaId: 269,
      reseller: 'iwantmyname',
      registrarLabel: 'iwantmyname',
      mappedRegistrar: null,
    });
  });

  it("leaves a name out on the redirector's own 404, and asks again", async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupRegistrations(['name.zz'])).toEqual({});
    await lookupRegistrations(['name.zz']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('gives each request a timeout', async () => {
    let signal: AbortSignal | null | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        signal = init?.signal;
        return new Response(JSON.stringify(registered), { status: 200 });
      }),
    );
    await lookupRegistrations(['slow.com']);
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('leaves a name out when the lookup fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    expect(await lookupRegistrations(['a.com'])).toEqual({});
  });
});

it('keeps the newer observation when an older response body finishes later', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-11-27T00:00:00.000Z'));
    let deliver!: () => void;
    let noteRead!: () => void;
    const reading = new Promise<void>((resolve) => {
      noteRead = resolve;
    });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        deliver = () => {
          controller.enqueue(
            new TextEncoder().encode(JSON.stringify(registered)),
          );
          controller.close();
        };
      },
    });
    const old = new Response();
    Object.defineProperty(old, 'body', {
      get: () => {
        noteRead();
        return body;
      },
    });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(old)
      .mockResolvedValueOnce(
        fromRegistry(
          '{"errorCode":404,"rdapConformance":["rdap_level_0"]}',
          404,
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    const slow = lookupRegistrations(['overlap.com'], { refresh: true });
    await reading;
    vi.setSystemTime(new Date('2026-11-27T00:00:01.000Z'));
    const recent = await lookupRegistrations(['overlap.com'], {
      refresh: true,
    });
    deliver();
    const finished = await slow;
    expect(recent['overlap.com'].registered).toBe(false);
    expect(finished).toEqual(recent);
    expect(await lookupRegistrations(['overlap.com'])).toEqual(recent);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it('does not cache a response whose explicit domain conflicts with the requested name', async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ ...registered, ldhName: 'other.com' }),
    )
    .mockResolvedValueOnce(
      Response.json({ ...registered, ldhName: 'CLAIMED.COM' }),
    );
  vi.stubGlobal('fetch', send);
  expect(await lookupRegistrations(['claimed.com'])).toEqual({});
  expect(
    (await lookupRegistrations(['claimed.com']))['claimed.com'],
  ).toMatchObject({
    registered: true,
    expires: '2027-01-02T00:00:00Z',
  });
  expect(send).toHaveBeenCalledTimes(2);
});

it.each([
  { payload: null },
  { payload: [] },
  { payload: { entities: [null] } },
  { payload: { events: {} } },
])(
  'contains malformed RDAP payload %o to the affected name',
  async ({ payload }) => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) =>
        String(input).endsWith('/broken.com')
          ? Response.json(payload)
          : Response.json({ ...registered, ldhName: 'healthy.com' }),
      ),
    );
    const rows = await lookupRegistrations(['broken.com', 'healthy.com']);
    expect(Object.keys(rows)).toEqual(['healthy.com']);
    expect(rows['healthy.com'].registered).toBe(true);
  },
);

it('reads cached registration evidence by normalized name without fetching', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(registered));
  vi.stubGlobal('fetch', fetcher);
  const fetched = await lookupRegistrations(['held.com']);
  expect(cachedRegistrationLookup('HELD.COM')).toEqual(fetched['held.com']);
  expect(cachedRegistrationLookup('unknown.com')).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  '<html>HTTP Status 404 – Not Found</html>',
  '',
  '{"message":"Not Found"}',
])('does not archive a domain on a generic registry error %s', async (body) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => fromRegistry(body, 404)),
  );
  expect(await lookupRegistrations(['example.ng'])).toEqual({});
  expect(cachedRegistrationLookup('example.ng')).toBeUndefined();
});
it('discards unverified negatives cached before registry error validation', async () => {
  const raw = new MemoryDocStore();
  await raw.put('rdap-lookups', 'example.ng', {
    registered: false,
    checkedAt: new Date().toISOString(),
    expires: null,
    created: null,
    registrar: null,
  });
  configureStore(raw);
  await hydrateStores();
  expect(cachedRegistrationLookup('example.ng')).toBeUndefined();
  expect(await lookupRegistrations(['example.ng'], { maxQueries: 0 })).toEqual(
    {},
  );
});
