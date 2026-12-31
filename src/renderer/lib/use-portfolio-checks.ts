import { useCallback, useEffect, useState } from 'react';
import type {
  PortfolioCheckPage,
  PortfolioCheckRow,
} from '../../shared/portfolio-checks';

export function usePortfolioChecks(enabled: boolean, syncRevision: number) {
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const [data, setData] = useState<Map<string, PortfolioCheckRow> | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    async function read() {
      const next = new Map<string, PortfolioCheckRow>();
      let after = '';
      do {
        const response = await fetch(
          '/account/readiness/inventory' +
            (after ? '?after=' + encodeURIComponent(after) : ''),
          {
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(10000),
            ]),
          },
        );
        if (!response.ok) throw Error('Could not load saved checks.');
        const page: PortfolioCheckPage = await response.json();
        for (const row of page.items) next.set(row.domain, row);
        if (page.next && page.next <= after)
          throw Error('Invalid portfolio check cursor.');
        after = page.next ?? '';
      } while (after);
      if (!controller.signal.aborted) {
        setData(next);
        setError(false);
      }
    }
    void read().catch(() => {
      if (!controller.signal.aborted) {
        setData(null);
        setError(true);
      }
    });
    return () => controller.abort();
  }, [enabled, revision, syncRevision]);
  useEffect(() => {
    if (!enabled) return;
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) refresh();
    };
    const visible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('pageshow', restored);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('pageshow', restored);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [enabled, refresh]);
  return { data, error, refresh };
}
