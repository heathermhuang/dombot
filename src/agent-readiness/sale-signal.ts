import { lookupPublicDns, scanDomain, type ProbeFetch } from './scan';

const marker = 'v=FORSALE1;';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

type Contact = { kind: 'website' | 'email' | 'phone'; uri: string };
export type AskingPrice = { currency: string; amount: string };
export type SaleSignal = {
  domain: string;
  status: 'published' | 'absent' | 'invalid' | 'unavailable';
  contacts: Contact[];
  prices: AskingPrice[];
  checkedAt: string;
  dns: {
    name: string;
    dnssecAuthenticated: boolean | null;
    ttl: number | null;
    records: string[];
    ignoredContent: boolean;
  };
};

export function saleSignalDomain(raw: string) {
  const domain = scanDomain(raw);
  if (('_for-sale.' + domain).length > 253 || domain.endsWith('.alt'))
    throw new Error('Enter a public domain name.');
  return domain;
}

// The DNS JSON resolver returns presentation format. Decode one TXT
// character-string and retain its boundary so split records cannot verify.
function txtValue(raw: string) {
  const match = /^"((?:[^"\\]|\\.)*)"$/su.exec(raw);
  if (!match) return null;
  const bytes: number[] = [];
  for (const part of match[1].matchAll(/\\(\d{3}|.)|([^\\]+)/gsu)) {
    if (part[1]?.length === 3) {
      const octet = Number(part[1]);
      if (octet > 255) return null;
      bytes.push(octet);
    } else {
      bytes.push(...encoder.encode(part[1] ?? part[2]));
    }
  }
  if (bytes.length > 255) return null;
  try {
    return decoder.decode(Uint8Array.from(bytes));
  } catch {
    return null;
  }
}

function contact(value: string): Contact | null {
  if (
    !value ||
    /\s/u.test(value) ||
    [...value].some((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127;
    })
  )
    return null;
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      saleSignalDomain(url.hostname);
      return { kind: 'website', uri: url.href };
    }
    if (
      url.protocol === 'mailto:' &&
      !url.search &&
      !url.hash &&
      /^[^@,;]+@[^@,;]+\.[^@,;]+$/u.test(url.pathname) &&
      !/%(?:0a|0d)/i.test(url.pathname)
    )
      return { kind: 'email', uri: url.href };
    if (
      url.protocol === 'tel:' &&
      /^\+?[0-9().-]{3,30}$/.test(url.pathname) &&
      !url.search &&
      !url.hash
    )
      return { kind: 'phone', uri: url.href };
  } catch {
    return null;
  }
  return null;
}

export function listingUrl(value: string) {
  const link = contact(value.trim());
  return link?.kind === 'website' ? link.uri : null;
}

export async function readSaleSignal(
  raw: string,
  send: ProbeFetch = fetch,
): Promise<SaleSignal> {
  const domain = saleSignalDomain(raw);
  const name = '_for-sale.' + domain;
  const dns: SaleSignal['dns'] = {
    name,
    dnssecAuthenticated: null,
    ttl: null,
    records: [],
    ignoredContent: false,
  };
  const result: SaleSignal = {
    domain,
    status: 'unavailable',
    contacts: [],
    prices: [],
    checkedAt: new Date().toISOString(),
    dns,
  };
  try {
    const response = await lookupPublicDns(name, 'TXT', send);
    const rows = response.answers.filter(
      (answer) =>
        typeof answer.name === 'string' &&
        answer.name.toLowerCase().replace(/[.]$/, '') === name,
    );
    dns.dnssecAuthenticated = rows.length ? response.authenticated : null;
    const ttls = rows
      .map((row) => row.TTL)
      .filter(
        (ttl): ttl is number =>
          typeof ttl === 'number' && Number.isInteger(ttl) && ttl >= 0,
      );
    dns.ttl = ttls.length ? Math.min(...ttls) : null;
    result.status = rows.length ? 'invalid' : 'absent';
    const contacts = new Map<string, Contact>();
    const prices = new Map<string, AskingPrice>();
    for (const row of rows) {
      const value = txtValue(row.data);
      dns.records.push(value ?? row.data);
      if (!value?.startsWith(marker)) continue;
      result.status = 'published';
      const tag = value.slice(marker.length);
      if (!tag) continue;
      if (tag.startsWith('furi=') && !/;(?:furi|fval|fcod|ftxt)=/.test(tag)) {
        const found = contact(tag.slice(5));
        if (found) {
          contacts.set(found.uri, found);
          continue;
        }
      }
      const price = /^fval=([A-Z]+)(\d+(?:\.\d+)?)$/.exec(tag);
      if (price) {
        prices.set(price[1] + price[2], {
          currency: price[1],
          amount: price[2],
        });
        continue;
      }
      if (!/^(?:fcod|ftxt)=.+/su.test(tag)) dns.ignoredContent = true;
    }
    result.contacts = [...contacts.values()];
    result.prices = [...prices.values()];
  } catch {
    return result;
  }
  result.checkedAt = new Date().toISOString();
  return result;
}
