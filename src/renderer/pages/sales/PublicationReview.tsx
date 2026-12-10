import { publicDomainPath } from '../../../shared/public-publishing-links';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '../../components/ui/button';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { SalesReview } from '../../../shared/sales-review';
import { Input } from '../../components/ui/input';
import { publicationEffects } from './publication-effects';
import {
  downloadSales,
  salesRequest,
  useSalesAction,
  useSalesData,
} from '../../lib/sales-client';
import { hostPath } from '../../lib/platform';
import { SaleDnsDiscovery } from './SaleDnsDiscovery';
import { SalesShell, SalesFeedback } from './shared';

const PAGE_SIZE = 10;
const headlineFields = new Set(['Asking price', 'Buyer action', 'Sales shop']);
export default function PublicationReview() {
  const { jobId, reviewId } = useParams();
  return <PublicationReviewView key={jobId ?? reviewId} />;
}
function PublicationReviewView() {
  const navigate = useNavigate();
  const { reviewId = '', jobId = '' } = useParams(),
    review = useSalesData<SalesReview & { digest?: string; status?: string }>(
      jobId ? `/jobs/${jobId}/review` : `/reviews/${reviewId}`,
    ),
    action = useSalesAction();
  const [receipt, setReceipt] = useReceiptState(),
    [page, setPage] = useState(0),
    [query, setQuery] = useState(''),
    [kind, setKind] = useState('All'),
    [expired, setExpired] = useState(false);
  const effects = useMemo(
    () => review.data?.items.map(publicationEffects) ?? [],
    [review.data],
  );
  const filtered = effects.filter(
    (e) =>
      (kind === 'All' || e.kind === kind) &&
      e.item.after.domain.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const pageCount = Math.ceil(filtered.length / PAGE_SIZE);
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const start = currentPage * PAGE_SIZE;
  const expiresAt = review.data?.expiresAt;
  useEffect(() => {
    if (expiresAt === undefined) return;
    const remaining = expiresAt - Date.now();
    setExpired(remaining <= 0);
    if (remaining > 0) {
      const timer = setTimeout(() => setExpired(true), remaining);
      return () => clearTimeout(timer);
    }
  }, [expiresAt]);
  useEffect(() => {
    setReceipt(null);
    setPage(0);
  }, [reviewId, jobId, setReceipt]);
  return (
    <SalesShell>
      <Link className="link" to="/public-listings">
        ← Sales pages
      </Link>
      <div className="sales-heading sales-editor-heading">
        <div>
          <h1>Review sales pages</h1>
          {!review.data && !review.error && (
            <p role="status">Preparing review…</p>
          )}
        </div>
        {review.data && !expired && !receipt && (
          <Button
            size="sm"
            disabled={action.busy}
            onClick={() =>
              void action.run(async () => {
                if (jobId) {
                  const result = await commitBulkPublication(
                    jobId,
                    review.data!.digest!,
                    action.setNotice,
                  );
                  setReceipt(result);
                  return;
                }
                const r = await salesRequest<{
                  items: { id: string; domain: string; revision: string }[];
                  message: string;
                }>('/publications', 'POST', { reviewId });
                setReceipt(r);
              })
            }
          >
            Publish {review.data?.items.length ?? ''}{' '}
            {review.data?.items.length === 1 ? 'sales page' : 'sales pages'}
          </Button>
        )}
      </div>
      <SalesFeedback
        error={review.error || action.error}
        loading={action.busy}
        notice={action.notice}
        retry={() => void review.reload()}
      />
      {receipt && (
        <section role="status">
          <h2>Publication results</h2>
          <p>{receipt.message}</p>
          {receipt.failures?.map((f) => (
            <p key={f.id}>
              <Link className="link" to={`/sales/listings/${f.id}`}>
                Review sales page
              </Link>{' '}
              · {f.error}
            </p>
          ))}
          {receipt.items.map((r) => (
            <p key={r.id}>
              <a
                className="link"
                href={publicDomainPath(hostPath('/'), r.domain)}
                target="_blank"
                rel="noreferrer"
              >
                Open {r.domain}
              </a>
              <span className="small"> · revision {r.revision}</span>
            </p>
          ))}
        </section>
      )}
      {receipt?.items.length === 1 && (
        <SaleDnsDiscovery
          key={receipt.items[0].revision}
          listingId={receipt.items[0].id}
        />
      )}
      {review.data && !receipt && (
        <>
          {expired ? (
            <p role="status" className="sales-notice">
              This review expired.{' '}
              {!jobId || review.data.status === 'awaiting-review' ? (
                <Button
                  size="sm"
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(async () => {
                      const next = jobId
                        ? await salesRequest<{ id: string }>(
                            '/bulk-reviews',
                            'POST',
                            {
                              previousJobId: jobId,
                              requestKey: crypto.randomUUID(),
                            },
                          )
                        : await salesRequest<{ id: string }>(
                            '/reviews',
                            'POST',
                            { previousReviewId: reviewId },
                          );
                      navigate(
                        '/sales/' +
                          (jobId ? 'bulk-review/' : 'review/') +
                          next.id,
                        { replace: true },
                      );
                    })
                  }
                >
                  Review{' '}
                  {review.data.items.length === 1
                    ? 'this page'
                    : 'these ' + review.data.items.length + ' pages'}{' '}
                  again
                </Button>
              ) : (
                <Link className="link" to="/public-listings">
                  Open publication results
                </Link>
              )}
            </p>
          ) : (
            <p className="small">
              Review expires {new Date(review.data.expiresAt).toLocaleString()}.
            </p>
          )}
          {effects.length > 1 && (
            <div className="sales-toolbar">
              <Input
                type="search"
                className="max-w-xs"
                aria-label="Find a reviewed domain"
                placeholder="Find a reviewed domain…"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
              <label className="sales-filter-kind">
                Change type{' '}
                <select
                  aria-label="Change type"
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value);
                    setPage(0);
                  }}
                >
                  {['All', 'New', 'Changed', 'Same terms'].map((k) => (
                    <option key={k} value={k}>
                      {k} (
                      {k === 'All'
                        ? effects.length
                        : effects.filter((x) => x.kind === k).length}
                      )
                    </option>
                  ))}
                </select>
              </label>
              {pageCount > 1 && (
                <div className="sale-review-pager">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={currentPage === 0}
                    onClick={() => setPage(currentPage - 1)}
                  >
                    Previous
                  </Button>
                  <span>
                    {start + 1}–{Math.min(start + PAGE_SIZE, filtered.length)}{' '}
                    of {filtered.length}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={currentPage + 1 >= pageCount}
                    onClick={() => setPage(currentPage + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
              {(query || kind !== 'All') && (
                <p className="small">
                  Showing {filtered.length} of {effects.length}. Publish applies
                  to all {effects.length} reviewed pages.
                </p>
              )}
            </div>
          )}
          <div className="sale-effects">
            {filtered
              .slice(start, start + PAGE_SIZE)
              .map(({ item, kind, fields, price, action }) => (
                <section key={item.id}>
                  <header>
                    <h2>{item.after.domain}</h2>
                    <span>
                      {kind === 'New'
                        ? 'New sales page'
                        : kind === 'Changed'
                          ? 'Updated publication'
                          : 'Same buyer terms'}
                    </span>
                  </header>
                  {!item.before ? (
                    <>
                      <p className="sale-new-terms">
                        <strong>{price}</strong> · {action} ·{' '}
                        {item.includeInShop
                          ? 'Included in shop'
                          : 'Outside shop'}
                      </p>
                      {fields.some((f) => !headlineFields.has(f.label)) && (
                        <dl className="sale-new-copy">
                          {fields
                            .filter((f) => !headlineFields.has(f.label))
                            .map((f) => (
                              <div key={f.label}>
                                <dt>{f.label}</dt>
                                <dd>{effectText(f.label, f.after)}</dd>
                              </div>
                            ))}
                        </dl>
                      )}
                    </>
                  ) : fields.length ? (
                    <table aria-label={'Buyer terms for ' + item.after.domain}>
                      <thead>
                        <tr>
                          <th scope="col">Buyer sees</th>
                          {item.before && (
                            <th scope="col">Current publication</th>
                          )}
                          <th scope="col">After publication</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fields.map((f) => (
                          <tr key={f.label}>
                            <th scope="row">{f.label}</th>
                            {item.before && (
                              <td>{effectText(f.label, f.before)}</td>
                            )}
                            <td>{effectText(f.label, f.after)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p>
                      {price} · {action} ·{' '}
                      {item.includeInShop ? 'Included in shop' : 'Outside shop'}
                    </p>
                  )}{' '}
                  {!!item.profileImpacts?.length && (
                    <p className="sales-notice">
                      Linked profile entries: {item.profileImpacts.join(', ')}.
                      Their old price and inquiry action will be unavailable
                      until you review their links in Public profile → Featured
                      domains.
                    </p>
                  )}
                </section>
              ))}
            {filtered.length === 0 && (
              <p>No reviewed domains match this filter.</p>
            )}
          </div>
          <div className="sales-toolbar">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                downloadSales('sales-publication-review.json', review.data)
              }
            >
              Download review record
            </Button>
          </div>
        </>
      )}
    </SalesShell>
  );
}
function effectText(label: string, value: string | null) {
  if (value === null) return 'None';
  if (label === 'Marketplace price valid until')
    return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
  return value;
}
function useReceiptState() {
  return useState<{
    items: { id: string; domain: string; revision: string }[];
    message: string;
    failures?: { id: string; error: string }[];
  } | null>(null);
}

interface BulkReceiptPage {
  status: string;
  counts: { state: string; count: number }[];
  items: {
    listing_id: string;
    state: string;
    result: { revision?: string; domain?: string; error?: string } | null;
  }[];
  cursor: number | null;
}
async function commitBulkPublication(
  id: string,
  digest: string,
  progress: (value: string) => void,
) {
  await salesRequest(`/jobs/${id}/approve`, 'POST', { digest });
  let last: BulkReceiptPage | null = null;
  for (let n = 0; n < 25; n++) {
    last = await salesRequest<BulkReceiptPage>(`/jobs/${id}/step`, 'POST', {});
    progress(last.counts.map((c) => `${c.count} ${c.state}`).join(' · '));
    if (last.status === 'finished') break;
  }
  if (last?.status !== 'finished')
    throw new Error(
      'This job still has pending items. Resume it from Recent bulk jobs; completed items are retained.',
    );
  const items: { id: string; domain: string; revision: string }[] = [],
    failures: { id: string; error: string }[] = [];
  let cursor: number | null = -1;
  for (let n = 0; n < 5 && cursor !== null; n++) {
    const page: BulkReceiptPage = await salesRequest<BulkReceiptPage>(
      `/jobs/${id}?cursor=${cursor}`,
    );
    for (const row of page.items) {
      if (row.state === 'complete' && row.result?.domain && row.result.revision)
        items.push({
          id: row.listing_id,
          domain: row.result.domain,
          revision: row.result.revision,
        });
      else
        failures.push({
          id: row.listing_id,
          error: row.result?.error ?? 'Review this item again.',
        });
    }
    cursor = page.cursor;
  }
  return {
    items,
    failures,
    message: `${items.length} publication receipts · ${failures.length} need review. Domain activation is separate; current availability remains visible in Sales pages.`,
  };
}
