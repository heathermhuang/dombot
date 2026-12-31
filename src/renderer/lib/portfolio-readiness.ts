import type {
  DomainPresence,
  PresencePage,
} from '../../shared/publishing-presence';
import { publicationRequest } from './publication-client';
import { webAuthMode } from './platform';
type CachedCheck = {
  domain: string;
  goal: 'sale' | 'website';
  revision: string | null;
  draft_revision: string | null;
  checked_at: number;
  label: string;
};
type Row = { presence: DomainPresence | null; summary?: CachedCheck };
type Waiter = {
  domain: string;
  resolve: (row: Row) => void;
  reject: (error: unknown) => void;
};
let waiting: Waiter[] = [];
async function batch(group: Waiter[]) {
  const names = [...new Set(group.map((x) => x.domain))];
  try {
    const [page, summaries] = await Promise.all([
      publicationRequest<PresencePage>(
        '/presence?names=' + encodeURIComponent(JSON.stringify(names)),
      ),
      webAuthMode() === 'gateway'
        ? fetch('/account/readiness/summaries', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(names),
            signal: AbortSignal.timeout(8000),
          })
            .then(async (r) =>
              r.ok ? ((await r.json()) as CachedCheck[]) : [],
            )
            .catch(() => [])
        : Promise.resolve([] as CachedCheck[]),
    ]);
    const byDomain = new Map(page.items.map((item) => [item.domain, item]));
    for (const row of group) {
      const presence = byDomain.get(row.domain) ?? null,
        sale = presence?.sales.state === 'known' ? presence.sales.value : null;
      row.resolve({
        presence,
        summary: summaries.find(
          (check) =>
            check.domain === row.domain &&
            (check.goal === 'website' ||
              (sale &&
                (sale.actionable || !check.revision) &&
                sale.publishedRevision === check.revision &&
                sale.draftRevision === check.draft_revision)),
        ),
      });
    }
  } catch (error) {
    group.forEach((w) => w.reject(error));
  }
}
export function readPortfolioRow(domain: string) {
  return new Promise<Row>((resolve, reject) => {
    if (!waiting.length)
      queueMicrotask(() => {
        const group = waiting;
        waiting = [];
        for (let i = 0; i < group.length; i += 100)
          void batch(group.slice(i, i + 100));
      });
    waiting.push({ domain, resolve, reject });
  });
}
