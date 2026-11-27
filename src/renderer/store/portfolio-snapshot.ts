import { domainKey } from '../../shared/account-key';
import { mergeDomainDetail } from '../../shared/creation-date';
import type { CachedSnapshot, Domain, Portfolio } from '../../shared/ipc';

/** Read-model fields shared by cache and live inventory transitions. */
export function projectPortfolio(
  snapshot: Portfolio,
  loadedAt = snapshot.fetchedAt,
) {
  return {
    portfolio: snapshot.domains,
    portfolioErrors: snapshot.errors,
    renewalPricing: snapshot.renewalPricing ?? null,
    portfolioRegistrars: snapshot.registrars,
    portfolioRegistrarLabels: snapshot.registrarLabels,
    parkioSources: snapshot.parkioSources ?? [],
    portfolioLoadedAt: loadedAt,
  };
}

/** Empty projections need fresh containers for each store reset. */
export function emptyPortfolio() {
  return projectPortfolio({
    domains: [],
    errors: [],
    registrars: [],
    registrarLabels: {},
    fetchedAt: null,
  });
}

/** Startup uses cached detail alone. Cache updates also retain prior detail. */
export function mergeCachedPortfolioDetail(
  domains: readonly Domain[],
  detail: CachedSnapshot['detail'],
  previous?: Record<string, Domain>,
): Record<string, Domain> {
  const enriched = { ...previous };
  for (const domain of domains) {
    const key = domainKey(domain);
    const existing = previous && enriched[key];
    const cached = detail[key];
    if (existing || cached) {
      enriched[key] = mergeDomainDetail(
        existing ? { ...existing, ...domain } : domain,
        cached ?? {},
      );
    }
  }
  return enriched;
}

export function findPortfolioRow(
  view: { portfolio: readonly Domain[]; enriched: Record<string, Domain> },
  key: string,
): Domain | undefined {
  return (
    view.enriched[key] ?? view.portfolio.find((row) => domainKey(row) === key)
  );
}

/** A registrar patch can update an existing view, but cannot create a row. */
export function overlayPortfolioPatch(
  enriched: Record<string, Domain>,
  key: string,
  patch: Partial<Domain>,
  fallback: Domain | undefined,
): Record<string, Domain> | undefined {
  const row = enriched[key] ?? fallback;
  if (row) return { ...enriched, [key]: { ...row, ...patch } };
}
