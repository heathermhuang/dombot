import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { parsePurchaseDate } from '../shared/money';

// Discover only a registry's IANA-published endpoint. The directory sees
// the public suffix, never the owner's inventory. No referrals or IP literals.
const servers = new Map<string, { hostname?: string; until: number }>();
export async function whoisServer(suffix: string, signal: AbortSignal) {
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,57})$/.test(suffix)) return;
  const known = servers.get(suffix);
  if (known && known.until > Date.now()) return known.hostname;
  const res = await fetch(
    'https://www.iana.org/domains/root/db/' + suffix + '.html',
    { redirect: 'manual', signal },
  );
  if (!res.ok) {
    await res.body?.cancel();
    return;
  }
  const page = await readBoundedUtf8(res.body, 256000);
  const values = [
    ...page.matchAll(
      />\s*WHOIS Server\s*<\/div>\s*<div[^>]*>\s*([a-z0-9.-]+)\s*<\/div>/gi,
    ),
  ];
  const hostname = values.length === 1 ? values[0][1].toLowerCase() : undefined;
  if (
    hostname &&
    (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(
      hostname,
    ) ||
      /\.(?:localhost|internal|local|invalid|test|example|onion)$/.test(
        hostname,
      ))
  )
    return;
  if (servers.size >= 512) servers.clear();
  servers.set(suffix, { hostname, until: Date.now() + 86400000 });
  return hostname;
}
const months =
  'January February March April May June July August September October November December'.split(
    ' ',
  );

function parseDay(tld: string, value: string) {
  let day: string | undefined;
  if (tld === 'im' || tld === 'hk') {
    const match = (
      tld === 'im'
        ? /^(\d{2})\/(\d{2})\/(\d{4})(?: \d{2}:\d{2}:\d{2})?$/
        : /^(\d{2})-(\d{2})-(\d{4})$/
    ).exec(value);
    if (match) day = match[3] + '-' + match[2] + '-' + match[1];
  } else if (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) &&
    Number.isFinite(Date.parse(value))
  ) {
    day = value.slice(0, 10);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    day = value;
  } else {
    const match = /^([a-zA-Z]+)\s+(\d{1,2})\s+(\d{4})$/.exec(value);
    if (match && months.includes(match[1]))
      day =
        match[3] +
        '-' +
        String(months.indexOf(match[1]) + 1).padStart(2, '0') +
        '-' +
        match[2].padStart(2, '0');
  }
  try {
    return day ? (parsePurchaseDate(day) ?? undefined) : undefined;
  } catch {
    return;
  }
}

export function whoisExpiry(domain: string, text: string) {
  const suffix = domain.split('.').at(-1)!;
  const names = new Set<string>(),
    dates = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const name = /^domain(?: name)?\s*:\s*(.+)$/i.exec(line);
    if (name) names.add(name[1].trim().toLowerCase().replace(/\.$/, ''));
    const expiry =
      /^(?:registry expiry date|expiry date|expires)\s*:\s*(.*)$/i.exec(line);
    if (expiry) {
      const date = parseDay(suffix, expiry[1]);
      if (!date) return;
      dates.add(date);
    }
  }
  if (names.size === 1 && names.has(domain) && dates.size === 1)
    return [...dates][0];
}

export async function lookupWhoisExpiry(
  domain: string,
  signal: AbortSignal,
  hasRdapService = false,
) {
  if (!/^[a-z0-9.-]{1,253}$/.test(domain)) return;
  const suffix = domain.split('.').at(-1)!;
  if (!hasRdapService && !/^(?:[a-z]{2}|xn--[a-z0-9-]{1,57})$/.test(suffix))
    return;
  const hostname = await whoisServer(suffix, signal);
  if (!hostname) return;
  // NIC.IM provides both a socket and a web form. Use the form only
  // when the transport fails, never to override a registry response.
  if (hostname === 'whois.nic.im' && domain.endsWith('.im')) {
    signal.throwIfAborted();
    try {
      return await socketExpiry(hostname, domain, AbortSignal.timeout(2400));
    } catch {
      signal.throwIfAborted();
      return imWebExpiry(domain, signal);
    }
  }
  return socketExpiry(hostname, domain, signal);
}

async function imWebExpiry(domain: string, signal: AbortSignal) {
  const url = new URL('https://www.nic.im/public/whois.mth');
  url.searchParams.set('domainname', domain);
  const response = await fetch(url.href, { signal, redirect: 'manual' });
  if (
    !response.ok ||
    response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
      'text/html'
  ) {
    await response.body?.cancel();
    return;
  }
  const html = await readBoundedUtf8(response.body, 128000);
  const names = [
    ...html.matchAll(
      /<input type="text" name="domainname" value="([a-z0-9.-]+)">/gi,
    ),
  ];
  if (names.length !== 1 || names[0][1].toLowerCase() !== domain) return;
  const dates = [
    ...html.matchAll(
      /<th colspan="2">Domain Details<\/th><\/tr><tr><th>Expiry Date<\/th><td>([^<]{1,32})<\/td>/gi,
    ),
  ];
  if (dates.length !== 1 || html.split('<th>Expiry Date</th>').length !== 2)
    return;
  return parseDay('im', dates[0][1].trim());
}

async function socketExpiry(
  hostname: string,
  domain: string,
  signal: AbortSignal,
) {
  const { connect } = await import('cloudflare:sockets');
  signal.throwIfAborted();
  const socket = connect({ hostname, port: 43 });
  const close = () => {
    void socket.close().catch(() => undefined);
  };
  // Closing a connecting socket need not immediately settle its promises.
  let abort!: () => void;
  const deadline = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    await Promise.race([socket.opened, deadline]);
    const writer = socket.writable.getWriter();
    try {
      await Promise.race([
        writer.write(new TextEncoder().encode(domain + '\r\n')),
        deadline,
      ]);
    } finally {
      writer.releaseLock();
    }
    const body = await Promise.race([
      readBoundedUtf8(socket.readable, 65536),
      deadline,
    ]);
    signal.throwIfAborted();
    return whoisExpiry(domain, body);
  } finally {
    signal.removeEventListener('abort', abort);
    close();
  }
}
