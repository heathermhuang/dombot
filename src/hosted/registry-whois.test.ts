import { afterEach, expect, it, vi } from 'vitest';
import { whoisExpiry, lookupWhoisExpiry } from './registry-whois';
import { lookupDomain } from './mobile-registration';
const mock = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock('cloudflare:sockets', () => ({ connect: mock.connect }));
afterEach(() => {
  vi.unstubAllGlobals();
  mock.connect.mockReset();
});
it.each([
  ['one.im', 'Expiry Date: 05/06/2027 00:59:51', '2027-06-05'],
  ['one.com.hk', 'Expiry Date: 15-01-2027', '2027-01-15'],
  ['one.me', 'Registry Expiry Date: 2027-11-15T15:15:36Z', '2027-11-15'],
  ['one.is', 'expires:      October 21 2027', '2027-10-21'],
])(
  'accepts only an exact, unambiguous registry date for %s',
  (domain, field, day) => {
    const body = 'Domain Name:  ' + domain.toUpperCase() + '\r\n' + field;
    expect(whoisExpiry(domain, body)).toBe(day);
    expect(whoisExpiry('other.' + domain, body)).toBeUndefined();
    expect(
      whoisExpiry(domain, body + '\nDomain: someone.else'),
    ).toBeUndefined();
    expect(
      whoisExpiry(domain, body + '\nExpiry Date: 30/02/2027'),
    ).toBeUndefined();
  },
);
it('rejects conflicting dates and arbitrary WHOIS targets', async () => {
  expect(
    whoisExpiry(
      'one.im',
      'Domain: one.im\nExpiry Date: 15/03/2027\nExpiry Date: 15/03/2028',
    ),
  ).toBeUndefined();
  for (const input of ['a.im\r\nb.im', 'unknown.xyz', '@whois.nic.im'])
    expect(
      await lookupWhoisExpiry(input, new AbortController().signal),
    ).toBeUndefined();
  expect(mock.connect).not.toHaveBeenCalled();
});
it('returns only the matched date and sends only the requested name over a fixed connection', async () => {
  const write = vi.fn(),
    close = vi.fn(async () => {});
  mock.connect.mockImplementation(() => ({
    opened: Promise.resolve(),
    close,
    writable: new WritableStream({ write }),
    readable: new Response(
      'Domain Name: one.im\nRegistrant: Private\nExpiry Date: 03/02/2027',
    ).body,
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === 'https://www.iana.org/domains/root/db/im.html'
        ? new Response(
            '<div>WHOIS Server</div><div class="col-4">whois.nic.im</div>',
          )
        : Response.json({ services: [] }),
    ),
  );
  expect(await (await lookupDomain('one.im')).json()).toEqual({
    status: 'found',
    source: 'WHOIS',
    row: { domain: 'one.im', expirationDate: '2027-02-03' },
  });
  expect(mock.connect).toHaveBeenCalledWith({
    hostname: 'whois.nic.im',
    port: 43,
  });
  expect(new TextDecoder().decode(write.mock.calls[0][0])).toBe('one.im\r\n');
  expect(close).toHaveBeenCalledOnce();
});
it('requires an independent matching date for ISNIC soft expiration', async () => {
  vi.resetModules();
  const { lookupDomain: lookup } = await import('./mobile-registration');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === 'https://www.iana.org/domains/root/db/is.html'
        ? new Response('<div>WHOIS Server</div><div>whois.isnic.is</div>')
        : url === 'https://data.iana.org/rdap/dns.json'
          ? Response.json({
              services: [[['is'], ['https://rdap.isnic.is/rdap/']]],
            })
          : Response.json({
              ldhName: 'one.is',
              events: [
                {
                  eventAction: 'soft expiration',
                  eventDate: '2027-10-21T00:00:00Z',
                },
              ],
            }),
    ),
  );
  for (const day of [20, 21]) {
    mock.connect.mockImplementationOnce(() => ({
      opened: Promise.resolve(),
      close: async () => {},
      writable: new WritableStream(),
      readable: new Response(
        'domain: one.is\nexpires: October ' + day + ' 2027',
      ).body,
    }));
    const reply = await (await lookup('one.is')).json();
    expect(reply.row.expirationDate).toBe(
      day === 21 ? '2027-10-21' : undefined,
    );
  }
});

it('discovers other suffixes from IANA and ignores malformed or ambiguous servers', async () => {
  const { whoisServer } = await import('./registry-whois');
  const signal = new AbortController().signal;
  const io = vi
    .fn()
    .mockResolvedValueOnce(
      new Response('<div>WHOIS Server</div><div>whois.nic.zz</div>'),
    )
    .mockResolvedValueOnce(
      new Response('<div>WHOIS Server</div><div>127.0.0.1</div>'),
    )
    .mockResolvedValueOnce(
      new Response(
        '<div>WHOIS Server</div><div>one.yy</div><div>WHOIS Server</div><div>two.yy</div>',
      ),
    );
  vi.stubGlobal('fetch', io);
  expect(await whoisServer('zz', signal)).toBe('whois.nic.zz');
  expect(await whoisServer('xx', signal)).toBeUndefined();
  expect(await whoisServer('yy', signal)).toBeUndefined();
  expect(await whoisServer('anything.invalid/', signal)).toBeUndefined();
  expect(io.mock.calls.map((c) => c[0])).toEqual(
    ['zz', 'xx', 'yy'].map(
      (s) => 'https://www.iana.org/domains/root/db/' + s + '.html',
    ),
  );
  expect(
    whoisExpiry('demo.zz', 'Domain: demo.zz\nRegistry Expiry Date: 2028-04-12'),
  ).toBe('2028-04-12');
});

it('checks the registry web form after a socket failure and refuses a different, ambiguous or incomplete result', async () => {
  vi.resetModules();
  const { lookupWhoisExpiry: lookup } = await import('./registry-whois');
  const form = '<input type="text" name="domainname" value="sample.im">';
  const details =
    '<th colspan="2">Domain Details</th></tr><tr><th>Expiry Date</th><td>24/09/2029 12:00:00</td>';
  let html = form + details;
  mock.connect.mockImplementation(() => {
    throw new Error('Not reachable');
  });
  const web = vi.fn(async (url: string, init: RequestInit) => {
    expect(init.redirect).toBe('manual');
    if (url === 'https://www.iana.org/domains/root/db/im.html')
      return new Response('<div>WHOIS Server</div><div>whois.nic.im</div>');
    expect(url).toBe(
      'https://www.nic.im/public/whois.mth?domainname=sample.im',
    );
    return new Response(html, {
      headers: { 'content-type': 'text/html; charset=UTF-8' },
    });
  });
  vi.stubGlobal('fetch', web);
  const signal = new AbortController().signal;
  expect(await lookup('sample.im', signal)).toBe('2029-09-24');
  for (const other of [
    form,
    details,
    form + details + details,
    form.replace('sample', 'other') + details,
    form + details.replace('24/09', '31/09'),
  ]) {
    html = other;
    expect(await lookup('sample.im', signal)).toBeUndefined();
  }
});

it('uses a directory WHOIS server for RDAP outages only, never for denials or negative results', async () => {
  vi.resetModules();
  const { lookupDomain: lookup } = await import('./mobile-registration');
  let status = 503;
  const fetcher = vi.fn(async (url: string) => {
    if (url === 'https://data.iana.org/rdap/dns.json')
      return Response.json({
        services: [[['museum'], ['https://rdap.example.org/museum/']]],
      });
    if (url === 'https://www.iana.org/domains/root/db/museum.html')
      return new Response(
        '<div>WHOIS Server</div><div>whois.example.org</div>',
      );
    expect(url).toBe('https://rdap.example.org/museum/domain/sample.museum');
    if (status === 0) throw Error('network');
    return new Response(null, { status });
  });
  vi.stubGlobal('fetch', fetcher);
  mock.connect.mockImplementation(() => ({
    opened: Promise.resolve(),
    close: async () => {},
    writable: new WritableStream(),
    readable: new Response(
      'Domain Name: sample.museum\nRegistry Expiry Date: 2029-03-04T11:00:00.0Z',
    ).body,
  }));
  for (status of [301, 403, 404, 429]) {
    expect((await (await lookup('sample.museum')).json()).status).toBe(
      'unavailable',
    );
  }
  expect(mock.connect).not.toHaveBeenCalled();
  for (status of [503, 0]) {
    expect(await (await lookup('sample.museum')).json()).toEqual({
      status: 'found',
      source: 'WHOIS',
      row: { domain: 'sample.museum', expirationDate: '2029-03-04' },
    });
  }
});
it('stops waiting for a WHOIS connection at the deadline and closes it', async () => {
  vi.resetModules();
  const { lookupWhoisExpiry: lookup } = await import('./registry-whois');
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response('<div>WHOIS Server</div><div>whois.example.org</div>'),
    ),
  );
  const control = new AbortController();
  const close = vi.fn(async () => {});
  mock.connect.mockImplementation(() => {
    queueMicrotask(() => control.abort());
    return { opened: new Promise(() => {}), close };
  });
  await expect(lookup('sample.zz', control.signal)).rejects.toThrow();
  expect(close).toHaveBeenCalledOnce();
});

it('uses the published WHOIS service for each CentralNic zone, without retrying refusals or using a holding list', async () => {
  vi.resetModules();
  const { lookupDomain: lookup } = await import('./mobile-registration');
  const suffixes = ['studio', 'design', 'museum'];
  const io = vi.fn(async (url: string) => {
    if (url === 'https://data.iana.org/rdap/dns.json')
      return Response.json({
        services: suffixes.map((s) => [
          [s],
          ['https://rdap.centralnic.com/' + s + '/'],
        ]),
      });
    const found = suffixes.find(
      (s) => url === 'https://www.iana.org/domains/root/db/' + s + '.html',
    );
    if (!found) throw Error('unexpected request');
    return new Response(
      '<div>WHOIS Server</div><div>whois.nic.' + found + '</div>',
    );
  });
  vi.stubGlobal('fetch', io);
  for (const suffix of suffixes) {
    const domain = 'registry-sample.' + suffix;
    const write = vi.fn();
    mock.connect.mockReturnValueOnce({
      opened: Promise.resolve(),
      close: async () => {},
      writable: new WritableStream({ write }),
      readable: new Response(
        suffix === 'museum'
          ? 'Query limit exceeded'
          : 'Domain Name: ' +
              domain +
              '\r\nRegistry Expiry Date: 2031-03-21T20:00:00.0Z\r\n',
      ).body,
    });
    const actual = await (await lookup(domain)).json();
    expect(actual).toEqual(
      suffix === 'museum'
        ? { status: 'unavailable', row: { domain } }
        : {
            status: 'found',
            source: 'WHOIS',
            row: { domain, expirationDate: '2031-03-21' },
          },
    );
    expect(mock.connect).toHaveBeenLastCalledWith({
      hostname: 'whois.nic.' + suffix,
      port: 43,
    });
    expect(new TextDecoder().decode(write.mock.calls[0][0])).toEqual(
      domain + '\r\n',
    );
  }
  expect(io.mock.calls.map((c) => c[0])).toEqual([
    'https://data.iana.org/rdap/dns.json',
    ...suffixes.map(
      (s) => 'https://www.iana.org/domains/root/db/' + s + '.html',
    ),
  ]);
});
