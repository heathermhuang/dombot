import { portalName, maxPortalRows } from '../../shared/dynadot-portal';
import { encodeBase64 } from '../../shared/base64.mjs';
import { sha256Hex } from '../../shared/sha256';
import { type ProxyRoute } from '../../shared/proxy';
import { createDynadotFetch } from './dynadot-transport';
import { pinnedProxyFetch } from './proxy-transport';
import { dynadotLimiter } from '../markets/dynadot';
import { dynadotRetryAfter } from '../../shared/dynadot-rate-limit';

const hour = 3_600_000;
const origin = 'https://api.dynadot.com';
export const validWatchName = (name: string) =>
  portalName.safeParse(name).success;

export async function matchesWatch(
  scope: string,
  workspace: string,
  id: string,
  apiKey: string,
  proxy: ProxyRoute,
  names: string[],
) {
  if (
    !workspace ||
    !names.length ||
    names.length > maxPortalRows ||
    new Set(names).size !== names.length ||
    !names.every(validWatchName)
  )
    return false;
  const fingerprint = await sha256Hex(
    JSON.stringify([apiKey, JSON.stringify(proxy), 'api.dynadot.com']),
  );
  return (
    scope ===
    (await sha256Hex(
      JSON.stringify([workspace, id, fingerprint, [...names].sort()]),
    ))
  );
}

type Result =
  | { kind: 'quoted'; cents: number }
  | { kind: 'unsupported' | 'auth' | 'invalid' }
  | { kind: 'retry'; delay: number; shared?: boolean };
export function parseWatchQuote(
  name: string,
  status: number,
  body: unknown,
): Result {
  const b = body as {
    code?: number | string;
    error?: { description?: string };
    data?: {
      domain_name?: string;
      available?: string;
      price_list?: {
        currency?: string;
        unit?: string;
        renewal_price?: string | number;
      }[];
    };
  };
  if (status === 401 || status === 403) return { kind: 'auth' };
  if (
    status === 400 &&
    Number(b?.code) === 400 &&
    b?.error?.description === "This TLD isn't supported via the API."
  )
    return { kind: 'unsupported' };
  const d = b?.data;
  if (
    status !== 200 ||
    Number(b?.code) !== 200 ||
    typeof d?.domain_name !== 'string' ||
    d.domain_name.toLowerCase() !== name ||
    String(d.available).toLowerCase() !== 'no' ||
    !Array.isArray(d.price_list)
  )
    return { kind: 'invalid' };
  const annual = d.price_list.filter(
    (p) => p?.currency === 'USD' && p.unit === '(price/1 year)',
  );
  const raw = annual[0]?.renewal_price;
  if (
    annual.length !== 1 ||
    !['string', 'number'].includes(typeof raw) ||
    !/^\d{1,7}(\.\d{1,2})?$/.test(String(raw)) ||
    !(Number(raw) > 0)
  )
    return { kind: 'invalid' };
  return { kind: 'quoted', cents: Math.round(Number(raw) * 100) };
}

// Only the signed read-only search route. Never invoke either renewal command.
// A new extension probe intentionally ignores stale negative capability data,
// while retaining the account limiter and the host's shared queue.
export async function readWatchQuote(
  id: string,
  name: string,
  proxy: ProxyRoute,
  apiKey: string,
  apiSecret: string,
  admit: () => Promise<void>,
): Promise<Result> {
  if (!validWatchName(name)) throw Error('Invalid enrolled name');
  const path =
    '/restful/v2/domains/' +
    encodeURIComponent(name) +
    '/search?show_price=true&currency=usd';
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    bytes.encode(apiSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signed = await crypto.subtle.sign(
    'HMAC',
    key,
    bytes.encode(apiKey + '\n' + path + '\n\n'),
  );
  const fetch = createDynadotFetch(
    pinnedProxyFetch(proxy, () => origin, 'Dynadot'),
    undefined,
    dynadotLimiter(id),
  ).withAdmission(admit);
  const response = await fetch(origin + path, {
    method: 'GET',
    redirect: 'manual',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'X-Signature': encodeBase64(new Uint8Array(signed)),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(115000),
  });
  if (response.status === 429 || response.status >= 500) {
    await response.body?.cancel();
    return {
      kind: 'retry',
      shared: response.status === 429,
      delay:
        dynadotRetryAfter(response.headers.get('Retry-After')).seconds * 1000,
    };
  }
  return parseWatchQuote(
    name,
    response.status,
    await response.json().catch(() => null),
  );
}

export interface WatchState {
  scope: string;
  results: Record<
    string,
    {
      at: number;
      kind: Result['kind'];
      next: number;
      attempts: number;
      requested: boolean;
    }
  >;
  changes: Record<
    string,
    { at: number; domain: string; before: number; after: number }
  >;
}

export function watchStatus(
  state: WatchState,
  names: string[],
  dates: number[],
  now: number,
  notBefore = 0,
) {
  const rows = names.map((n) => state.results[n]);
  const oldest = Math.min(...dates);
  const next = Math.max(notBefore, Math.min(...rows.map((x) => x?.next ?? 0)));
  return {
    due: next <= now,
    next,
    oldest,
    total: names.length,
    checked: rows.filter(Boolean).length,
    unsupported: rows.filter((x) => x?.kind === 'unsupported').length,
    errors: rows.filter(
      (x) => x && x.kind !== 'quoted' && x.kind !== 'unsupported',
    ).length,
    changes: Object.values(state.changes),
  };
}

export function advanceWatch(
  state: WatchState,
  names: string[],
  name: string,
  result: Result,
  previous: number,
  now: number,
) {
  const prior = state.results[name];
  const attempts =
    result.kind === 'retry' ? Math.min((prior?.attempts ?? 0) + 1, 5) : 0;
  const delay =
    result.kind === 'retry'
      ? Math.max(
          result.delay,
          Math.min(12 * hour, 600000 * 2 ** (attempts - 1)),
        )
      : 12 * hour;
  const results = { ...state.results },
    changes = { ...state.changes };
  for (const target of names) {
    // An explicit extension-level refusal applies to all its enrolled names.
    // Never multiply known rejections against the shared registrar IP.
    if (
      target !== name &&
      result.kind !== 'auth' &&
      (result.kind !== 'unsupported' ||
        target.slice(target.indexOf('.')) !== name.slice(name.indexOf('.')))
    )
      continue;
    results[target] = {
      at: now,
      kind: result.kind,
      next: now + delay,
      attempts,
      requested: target === name,
    };
  }
  if (result.kind === 'quoted' && previous > 0 && result.cents !== previous)
    changes[name] = {
      at: now,
      domain: name,
      before: previous,
      after: result.cents,
    };
  return { ...state, results, changes };
}
