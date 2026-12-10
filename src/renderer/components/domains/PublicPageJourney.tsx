import { useSalesData, downloadSales } from '../../lib/sales-client';
import type { JourneyEvent } from '../../../shared/sales-journey';
import { Button } from '../ui/button';

const eventLabels: Record<JourneyEvent, string> = {
  'page-rendered': 'Page requests',
  'provider-opened': 'Provider link opens',
  'inquiry-verified': 'Verified inquiries',
  'sale-evidence-linked': 'Linked sale records',
};
export function PublicPageJourney({ domain }: { domain: string }) {
  const remote = useSalesData<{
    measured: boolean;
    rows: { day: string; event: JourneyEvent; count: number }[] | null;
    attribution: string;
  }>(`/journey?domain=${encodeURIComponent(domain)}`);
  const rows = remote.data?.rows ?? [];
  const totals = new Map<JourneyEvent, number>();
  for (const row of rows)
    totals.set(row.event, (totals.get(row.event) ?? 0) + row.count);
  return (
    <section className="sales-section">
      <h2>Page traffic</h2>
      {remote.error ? (
        <p role="alert">{remote.error}</p>
      ) : !remote.data ? (
        <p>Loading measurements…</p>
      ) : !remote.data.measured ? (
        <p>Measurements are disabled for this account.</p>
      ) : rows.length === 0 ? (
        <p>No recorded hosted events.</p>
      ) : (
        <>
          <p>
            Recorded events · {rows.at(-1)!.day} to {rows[0].day}
            {rows.length === 400 ? ' · latest 400 daily records' : ''}
          </p>
          <dl className="sales-traffic-totals">
            {[...totals].map(([event, count]) => (
              <div key={event}>
                <dt>{eventLabels[event] ?? event}</dt>
                <dd>{count.toLocaleString()}</dd>
              </div>
            ))}
          </dl>
          <Button
            variant="outline"
            size="sm"
            type="button"
            onClick={() => downloadSales(domain + '-daily-events.json', rows)}
          >
            Download daily counts
          </Button>
        </>
      )}
    </section>
  );
}
