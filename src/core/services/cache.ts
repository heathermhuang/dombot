import { STALE_AFTER_MS as SHARED_STALE_AFTER_MS } from '../../shared/ipc';
import {
  MARKET_LISTINGS_NAMESPACE,
  REGISTRAR_PORTFOLIO_NAMESPACE,
  REGISTRAR_DETAIL_NAMESPACE,
  registrarAccountKeyPrefix,
} from '../storage/names';
import {
  Namespace,
  clearCacheNamespaces,
  type NamespaceDeleteScope,
  type NamespaceMergeOptions,
} from '../storage/namespace';

// Generic, timestamped cache for domain data (portfolio, per-domain detail).
// Every entry carries a `fetchedAt` so the UI can show when data was last
// refreshed and flag anything past the staleness threshold.
//
// One storage namespace per cache (`registrar-domains`, `registrar-details`),
// each a map of key → entry, flagged `cache` so "Clear cache" empties them. The dataset is at most a few hundred domains, so the
// whole namespace lives in memory (see storage/namespace.ts).
//
// This layer is deliberately type-agnostic — it stores and returns plain JSON.
// Callers that hold Date fields (domains) revive them on read; see registrars.ts.

export type CacheNamespace = 'portfolio' | 'detail';

/** A cached value plus when it was fetched (ms epoch). */
export interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

/**
 * Data older than this is considered stale. We still show stale data (hydration
 * never blocks on the network); the UI just highlights its age so the user can
 * choose to refresh. Matches the default background-sync interval (see
 * services/auto-sync.ts) — see shared/ipc for the value and rationale.
 */
export const STALE_AFTER_MS = SHARED_STALE_AFTER_MS;

const stores: Record<CacheNamespace, Namespace<CacheEntry<unknown>>> = {
  portfolio: new Namespace(REGISTRAR_PORTFOLIO_NAMESPACE, { cache: true }),
  detail: new Namespace(REGISTRAR_DETAIL_NAMESPACE, { cache: true }),
};

/** The cached entry for `key`, or null when absent. Age is not considered. */
export function readEntry<T>(
  ns: CacheNamespace,
  key: string,
): CacheEntry<T> | null {
  return (stores[ns].get(key) as CacheEntry<T> | undefined) ?? null;
}

/** Read a committed entry without replacing the request's cached view. */
export async function readPersistedCacheEntry<T>(
  ns: CacheNamespace,
  key: string,
): Promise<CacheEntry<T> | null> {
  const entry = await stores[ns].readPersistedKey(key);
  return (entry as CacheEntry<T> | undefined) ?? null;
}

/** Every cached entry in a namespace, keyed as stored. */
export function readAll<T>(ns: CacheNamespace): Record<string, CacheEntry<T>> {
  return stores[ns].all() as Record<string, CacheEntry<T>>;
}

/** Stores `data` for `key`, stamped now, and returns the written entry. */
export function writeEntry<T>(
  ns: CacheNamespace,
  key: string,
  data: T,
): CacheEntry<T> {
  const entry: CacheEntry<T> = { data, fetchedAt: Date.now() };
  void stores[ns].set(key, entry);
  return entry;
}

export function prepareCachePut<T>(
  ns: CacheNamespace,
  key: string,
  data: T,
  fetchedAt = Date.now(),
) {
  return stores[ns].prepareSet(key, { data, fetchedAt });
}

export function mergeCacheEntry<T>(
  ns: CacheNamespace,
  key: string,
  transform: (entry: CacheEntry<T> | undefined) => CacheEntry<T> | undefined,
  options?: NamespaceMergeOptions,
): Promise<{ value: CacheEntry<T> | undefined } | null> {
  const store = stores[ns] as Namespace<CacheEntry<T>>;
  return store.merge(key, transform, options);
}

/**
 * Updates an existing entry's data in place via `update`, preserving its
 * original `fetchedAt` so the entry's age (and any "last refreshed" display) is
 * unaffected. No-op if the entry is missing. Use this to reflect a known
 * mutation (e.g. a toggled setting) in the cache without faking a fresh fetch.
 */
export function patchEntryData<T>(
  ns: CacheNamespace,
  key: string,
  update: (data: T) => T,
): void {
  const entry = stores[ns].get(key) as CacheEntry<T> | undefined;
  if (!entry) return;
  void stores[ns].set(key, { ...entry, data: update(entry.data) });
}

/** Age of an entry in ms, or Infinity when there is none. */
export function ageOf(entry: { fetchedAt: number } | null | undefined): number {
  return entry ? Date.now() - entry.fetchedAt : Infinity;
}

/** True when the entry is missing or older than `ttl` (default: STALE_AFTER_MS). */
export function isStale(
  entry: { fetchedAt: number } | null | undefined,
  ttl: number = STALE_AFTER_MS,
): boolean {
  return ageOf(entry) >= ttl;
}

/** Drops a single entry from a namespace. No-op if absent. */
export function clearEntry(ns: CacheNamespace, key: string): void {
  void stores[ns].delete(key);
}

export function prepareRegistrarAccountCacheRemoval(
  accountId: string,
  scope: NamespaceDeleteScope,
) {
  return [
    stores.portfolio.prepareDelete(accountId, scope),
    stores.detail.prepareDeletePrefix(
      registrarAccountKeyPrefix(accountId),
      scope,
    ),
  ];
}

/** Drops one namespace's cache. */
export function clearNamespace(ns: CacheNamespace): void {
  void stores[ns].clear();
}

/** "Clear cache": drops every namespace flagged `cache`, including the ones
 *  owned by other services (`registrar-tld-rates`). */
export function clearAll(): void {
  clearCacheNamespaces();
}

// Imported names can have independent checks without registrar credentials.
// Preserve these through startup, while explicit Clear cache still drops them.
export function clearRegistrarCaches(): void {
  clearCacheNamespaces(
    (name) =>
      name !== MARKET_LISTINGS_NAMESPACE &&
      name !== 'renewal-comparisons' &&
      name !== 'renewal-tianhu',
  );
}
