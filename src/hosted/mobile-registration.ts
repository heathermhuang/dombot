import { registryNotFound } from '../shared/rdap-not-found';
import { lookupWhoisExpiry, whoisServer } from './registry-whois';
import { z } from 'zod';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { isDomainKey, toAscii } from '../shared/domain-name';
import { readDomain } from '../shared/import-values';
import { parsePurchaseDate } from '../shared/money';
import { resolveRegistrar } from '../shared/registrar-mapping';

// Setup must also work before the tenant exists. Cache the public IANA directory
// only. Domain queries go to the registry on every explicit lookup.
const bootstrap = 'https://data.iana.org/rdap/dns.json';
const directory = z.object({
  services: z.array(z.tuple([z.array(z.string()), z.array(z.string())])),
});
let authorities: { expires: number; map: Map<string, string> } | undefined;
const event = z.object({ eventAction: z.string(), eventDate: z.string() });
const entity = z.object({
  roles: z.array(z.string()).optional(),
  publicIds: z
    .array(z.object({ type: z.string(), identifier: z.string() }))
    .optional(),
  vcardArray: z.array(z.unknown()).optional(),
});
const record = z.object({
  objectClassName: z.literal('domain').optional(),
  ldhName: z.string(),
  events: z.array(event).optional(),
  entities: z.array(entity).optional(),
});
async function json(response: Response) {
  return JSON.parse(
    await readBoundedUtf8(
      response.body,
      1_000_000,
      'Registration data is too large',
    ),
  );
}
function safeBase(raw: string) {
  try {
    const u = new URL(raw);
    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      u.port ||
      u.search ||
      u.hash ||
      !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/i.test(u.hostname) ||
      /\.(?:local|internal|localhost|localdomain|invalid)$/.test(u.hostname)
    )
      return;
    if (!u.pathname.endsWith('/')) u.pathname += '/';
    return u.href;
  } catch {
    return;
  }
}
async function registry(tld: string, signal: AbortSignal) {
  if (!authorities || authorities.expires < Date.now()) {
    const r = await fetch(bootstrap, { signal, redirect: 'manual' });
    if (!r.ok) {
      await r.body?.cancel();
      throw Error('Directory unavailable');
    }
    const { services } = directory.parse(await json(r));
    const map = new Map<string, string>();
    for (const [tlds, urls] of services) {
      const base = urls.map(safeBase).find(Boolean);
      if (base) for (const suffix of tlds) map.set(suffix.toLowerCase(), base);
    }
    authorities = { map, expires: Date.now() + 86400000 };
  }
  return authorities.map.get(tld);
}
function dateOf(events: z.infer<typeof event>[], kind: string) {
  const days = new Set<string>();
  for (const e of events) {
    if (e.eventAction.toLowerCase() !== kind) continue;
    const raw = e.eventDate;
    if (
      !/^\d{4}-\d{2}-\d{2}(?:T|$)/i.test(raw) ||
      !Number.isFinite(Date.parse(raw))
    )
      continue;
    try {
      parsePurchaseDate(raw.slice(0, 10));
    } catch {
      continue;
    }
    days.add(new Date(raw).toISOString().slice(0, 10));
  }
  return days.size === 1 ? [...days][0] : undefined;
}
export function publicFields(name: string, body: unknown) {
  const doc = record.parse(body);
  if (toAscii(doc.ldhName) !== name || !isDomainKey(doc.ldhName.toLowerCase()))
    throw Error('Different name');
  const registrar = doc.entities?.find((e) => e.roles?.includes('registrar'));
  const id = registrar?.publicIds?.find(
    (p) => p.type.toLowerCase() === 'iana registrar id',
  )?.identifier;
  const card = registrar?.vcardArray?.[1];
  const fn = Array.isArray(card)
    ? card.find((p) => Array.isArray(p) && p[0] === 'fn')?.[3]
    : undefined;
  const mapped = resolveRegistrar({
    ianaId: id && /^\d{1,8}$/.test(id) ? Number(id) : null,
    name: typeof fn === 'string' ? fn : null,
  });
  const label = mapped?.label.trim();
  const registrarLabel =
    label && label.length <= 100 && !/[\p{C}]/u.test(label) ? label : undefined;
  const events = doc.events ?? [];
  const created = dateOf(events, 'registration');
  const expires = dateOf(events, 'expiration');
  const createdDate =
    created && created <= new Date().toISOString().slice(0, 10)
      ? created
      : undefined;
  const expirationDate =
    expires && (!createdDate || expires > createdDate) ? expires : undefined;
  return { domain: name, registrarLabel, createdDate, expirationDate };
}
export async function lookupDomain(raw: string) {
  let domain: string | null;
  try {
    domain = readDomain(raw);
  } catch {
    domain = null;
  }
  if (
    !domain ||
    domain.includes('_') ||
    /[\s/\\?#@:]/.test(raw) ||
    toAscii(raw) !== domain
  )
    return Response.json(
      {
        error:
          'Enter a domain name like example.com, without a URL or subdomain.',
      },
      { status: 400 },
    );
  const missing = (status: 'unavailable' | 'notFound' | 'unsupported') =>
    Response.json({ status, row: { domain } });
  try {
    const signal = AbortSignal.timeout(8500);
    const suffix = domain.split('.').at(-1)!;
    const base = await registry(suffix, signal);
    const whois = async (reason: 'unsupported' | 'unavailable') => {
      const expirationDate = await lookupWhoisExpiry(
        domain,
        signal,
        reason === 'unavailable',
      );
      return expirationDate
        ? Response.json({
            status: 'found',
            source: 'WHOIS',
            row: { domain, expirationDate },
          })
        : missing(reason);
    };
    if (!base) return await whois('unsupported');
    // CentralNic serves a registry WHOIS record for many of its zones.
    // Choose one published service before querying the name. Never retry
    // a refusal over a second protocol or follow registrar referrals.
    if (
      new URL(base).origin === 'https://rdap.centralnic.com' &&
      (await whoisServer(suffix, signal).catch(() => undefined))
    )
      return await whois('unavailable');
    const r = await fetch(
      new URL('domain/' + encodeURIComponent(domain), base).href,
      {
        redirect: 'manual',
        signal: AbortSignal.timeout(4800),
        headers: { Accept: 'application/rdap+json, application/json' },
      },
    ).catch(() => undefined);
    if (!r) return await whois('unavailable');
    if (!r.ok) {
      if (r.status === 404 && (await registryNotFound(r)))
        return missing('notFound');
      if (!r.bodyUsed) await r.body?.cancel();
      if ([502, 503, 504].includes(r.status) && !r.headers.has('retry-after'))
        return await whois('unavailable');
      return missing('unavailable');
    }
    const doc = await json(r);
    const row = publicFields(domain, doc);
    // ISNIC reports a soft expiration. Use it only when its WHOIS service
    // independently supplies the same expiry for this exact name.
    if (
      suffix === 'is' &&
      !row.expirationDate &&
      !doc.events?.some(
        (e: { eventAction: string }) =>
          e.eventAction.toLowerCase() === 'expiration',
      )
    ) {
      const soft = dateOf(doc.events ?? [], 'soft expiration');
      if (soft && (!row.createdDate || soft > row.createdDate)) {
        const confirmed = await lookupWhoisExpiry(domain, signal).catch(
          () => undefined,
        );
        if (confirmed === soft)
          return Response.json({
            status: 'found',
            source: 'WHOIS',
            row: { ...row, expirationDate: confirmed },
          });
      }
    }
    return Response.json({ status: 'found', row });
  } catch {
    return missing('unavailable');
  }
}
