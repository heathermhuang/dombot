import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { parsePurchaseDate } from '../shared/money';

// Registry servers from the IANA root database. Never connect to a host
// specified by a caller or follow referrals in a WHOIS reply.
const hosts = new Map([
  ['im', 'whois.nic.im'],
  ['hk', 'whois.hkirc.hk'],
  ['me', 'whois.nic.me'],
  ['is', 'whois.isnic.is'],
]);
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
    tld === 'me' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) &&
    Number.isFinite(Date.parse(value))
  ) {
    day = value.slice(0, 10);
  } else if (tld === 'is') {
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

export async function lookupWhoisExpiry(domain: string, signal: AbortSignal) {
  const hostname = hosts.get(domain.split('.').at(-1)!);
  if (!hostname || !/^[a-z0-9.-]{1,253}$/.test(domain)) return;
  const { connect } = await import('cloudflare:sockets');
  signal.throwIfAborted();
  const socket = connect({ hostname, port: 43 });
  const close = () => {
    void socket.close().catch(() => undefined);
  };
  signal.addEventListener('abort', close, { once: true });
  try {
    await socket.opened;
    const writer = socket.writable.getWriter();
    try {
      await writer.write(new TextEncoder().encode(domain + '\r\n'));
    } finally {
      writer.releaseLock();
    }
    const body = await readBoundedUtf8(socket.readable, 65536);
    signal.throwIfAborted();
    return whoisExpiry(domain, body);
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}
