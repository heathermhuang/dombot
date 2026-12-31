import { getDomain } from 'tldts';
import { sha256Hex } from '../shared/sha256';
import type { MarketplaceBudgetDatabase } from './marketplace-browser';
import type { ProbeFetch } from './scan';

export function scanTarget(host: string) {
  const name = host
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^(_[^.]+\.)+/, '');
  return getDomain(name, { allowPrivateDomains: true }) ?? name;
}

// One SQLite write, using D1 time. The trigger meters the global slot in
// the same transaction. The composite primary key bounds both lookups.
const reservation = `INSERT OR REPLACE INTO scanner_budget(minute,scope,attempts)
  SELECT unixepoch()/60, ?1, used+1 FROM
    (SELECT coalesce((SELECT attempts FROM scanner_budget WHERE minute=unixepoch()/60 AND scope=?1),0) AS used)
  WHERE used < ?2 AND
    NOT EXISTS(SELECT 1 FROM scanner_budget WHERE minute=unixepoch()/60 AND scope='*' AND attempts>=600)
  RETURNING attempts`;

export async function meteredScan(
  env: {
    MARKET_BROWSER_DB?: MarketplaceBudgetDatabase;
  },
  domains: string[],
  run: (
    send: ProbeFetch,
    reserveBrowser: (host: string) => Promise<boolean>,
  ) => Promise<Response>,
  denied: (status: 429 | 503) => Response,
) {
  const db = env.MARKET_BROWSER_DB;
  if (!db) return denied(503);
  let failure: 429 | 503 | undefined;
  async function reserve(kind: 'scan' | 'probe', host: string) {
    if (failure) return false;
    try {
      const scope = kind + ':' + (await sha256Hex(scanTarget(host)));
      const result = await db!
        .prepare(reservation)
        .bind(scope, kind === 'scan' ? 6 : 120)
        .first<{ attempts: number }>();
      if (!result) failure = 429;
      else if (!Number.isSafeInteger(result.attempts) || result.attempts < 1)
        failure = 503;
    } catch {
      failure = 503;
    }
    return !failure;
  }
  // Validate the entire list before any probes, including parallel lookups.
  for (const domain of domains)
    if (!(await reserve('scan', domain))) return denied(failure ?? 503);
  const send: ProbeFetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const dns =
      url.origin === 'https://cloudflare-dns.com' &&
      url.pathname === '/dns-query' &&
      new Headers(init?.headers).get('accept') === 'application/dns-json';
    const target = dns ? url.searchParams.get('name') : url.hostname;
    if (!target || !(await reserve('probe', target)))
      throw Error('Probe unavailable');
    return fetch(input, { ...init, redirect: 'manual' });
  };
  const response = await run(send, (host) => reserve('probe', host));
  // Probe helpers intentionally tolerate network errors. Do not turn a
  // denied subrequest into negative evidence about the submitted site.
  return failure ? denied(failure) : response;
}
