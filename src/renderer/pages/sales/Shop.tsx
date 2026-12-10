import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Textarea } from '../../components/ui/textarea';
import { Button } from '../../components/ui/button';
import { useShopDraft } from '../../lib/sales-drafts';
import { useEffect, useState } from 'react';
import type { SaleShop } from '../../../shared/hosted-sales';
import type {
  SalesShopState,
  SalesListing,
  SalesPage,
} from '../../../shared/sales-api';
import {
  salesRequest,
  useSalesAction,
  useSalesData,
} from '../../lib/sales-client';
import { hostPath } from '../../lib/platform';
import {
  SalesShell,
  SalesFeedback,
  Field,
  hasAvailableSalesPage,
} from './shared';

type ShopReview = {
  id: string;
  draft: SaleShop;
  before: SaleShop | null;
  terms: { id: string; domain: string }[];
  removed: { id: string; domain: string }[];
};

export default function Shop() {
  const [search, setSearch] = useState(''),
    [query, setQuery] = useState(''),
    [showAll, setShowAll] = useState(false),
    [cursors, setCursors] = useState<string[]>(['']);
  const { editor, state } = useShopDraft();
  const draft = state?.draft ?? null;
  const setDraft = (value: SaleShop) => {
    editor.update(value);
    setReview(null);
  };
  useEffect(() => {
    if (search.trim() === query) return;
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setCursors(['']);
    }, 200);
    return () => clearTimeout(timer);
  }, [search, query]);
  const path = `/listings?state=${showAll ? 'All' : 'Published'}&q=${encodeURIComponent(query)}&cursor=${encodeURIComponent(cursors.at(-1) ?? '')}`;
  const remote = useSalesData<SalesShopState>('/shop'),
    rows = useSalesData<SalesPage<SalesListing>>(path),
    action = useSalesAction();
  const [review, setReview] = useState<ShopReview | null>(null);
  useEffect(() => {
    if (
      remote.data &&
      !editor.isDirty() &&
      (!editor.getSnapshot() ||
        editor.getSnapshot()?.revision !== remote.data.revision)
    ) {
      editor.reset(remote.data.draft, remote.data.revision);
    }
  }, [remote.data, editor]);
  const ready =
    search.trim() === query &&
    rows.dataPath === path &&
    !rows.loading &&
    !rows.error;
  return (
    <SalesShell>
      <div className="sales-heading sales-editor-heading">
        <div>
          <h1>Sales shop</h1>
        </div>
        <div className="sales-toolbar">
          {remote.data?.published && (
            <a
              className="sales-button"
              href={hostPath(`/shop/${remote.data.published.handle}`)}
              target="_blank"
              rel="noreferrer"
            >
              Open published shop
            </a>
          )}
          {draft && !review && (
            <Button
              size="sm"
              form="shop-draft"
              type="submit"
              disabled={action.busy}
            >
              Review shop
            </Button>
          )}
        </div>
      </div>
      <SalesFeedback
        error={remote.error || rows.error || action.error}
        notice={action.notice}
        loading={action.busy}
        retry={() => {
          void remote.reload();
          void rows.reload();
        }}
      />
      {draft && !review && (
        <form
          id="shop-draft"
          className="sales-shop-editor"
          onSubmit={(e) => {
            e.preventDefault();
            void action.run(async () => {
              let revision = state?.revision;
              if (!revision || editor.isDirty()) {
                const saved = await salesRequest<{ revision: string }>(
                  '/shop',
                  'PUT',
                  { draft, revision: revision ?? null },
                );
                editor.saved(draft, saved.revision);
                revision = saved.revision;
              }
              const value = await salesRequest<ShopReview>(
                '/shop/reviews',
                'POST',
                { revision },
              );
              if (editor.isDirty()) {
                action.setNotice(
                  'You edited the shop during review. Review your latest changes when ready.',
                );
                return;
              }
              setReview(value);
            });
          }}
        >
          <section>
            <h2>Featured domains</h2>
            <p className="small" role="status">
              {draft.listingIds.length} selected
            </p>
            <div className="sales-toolbar">
              <Field label="Show listings">
                <select
                  value={showAll ? 'all' : 'eligible'}
                  onChange={(e) => {
                    setShowAll(e.target.value === 'all');
                    setCursors(['']);
                  }}
                >
                  <option value="eligible">Eligible for shop</option>
                  <option value="all">All sales pages</option>
                </select>
              </Field>
              <Field label="Find a domain">
                <input
                  type="search"
                  value={search}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      setQuery(search.trim());
                      setCursors(['']);
                    }
                  }}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </Field>

              {(cursors.length > 1 || (ready && rows.data?.cursor)) && (
                <>
                  <button
                    type="button"
                    disabled={cursors.length === 1 || !ready}
                    onClick={() => setCursors((value) => value.slice(0, -1))}
                  >
                    Previous listings
                  </button>
                  <button
                    type="button"
                    disabled={!rows.data?.cursor || !ready}
                    onClick={() =>
                      setCursors((value) => [...value, rows.data!.cursor!])
                    }
                  >
                    Next listings
                  </button>
                </>
              )}
            </div>
            {rows.loading && <p role="status">Loading listings…</p>}
            {ready && !rows.data?.items.length && (
              <p>
                {query
                  ? 'No matching sales pages.'
                  : showAll
                    ? 'No sales pages yet.'
                    : 'No published pages are eligible for the shop.'}{' '}
                <a className="link" href="#/public-listings">
                  Manage sales pages
                </a>
              </p>
            )}
            {ready && !!rows.data?.items.length && (
              <div
                className="sales-shop-choices"
                role="group"
                aria-label="Shop domain selection"
              >
                {rows.data.items.map((r) => {
                  const eligible = hasAvailableSalesPage(r);
                  const selected = draft.listingIds.includes(r.draft.id);
                  return (
                    <label key={r.draft.id} className="checkbox-label">
                      <input
                        type="checkbox"
                        disabled={!eligible && !selected}
                        checked={selected}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            listingIds: e.target.checked
                              ? [...draft.listingIds, r.draft.id]
                              : draft.listingIds.filter(
                                  (id) => id !== r.draft.id,
                                ),
                          })
                        }
                      />
                      {r.draft.domain}{' '}
                      {!eligible && (
                        <span className="small">
                          {selected
                            ? 'Unavailable · remove from shop'
                            : !r.published
                              ? 'Publish the listing first'
                              : 'Unavailable'}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            )}
          </section>
          <section>
            <h2>Shop details</h2>
            <div className="sales-field">
              <Label htmlFor="shop-handle">Shop address</Label>
              <Input
                id="shop-handle"
                value={draft.handle}
                pattern="[a-z0-9][a-z0-9-]{0,39}"
                onChange={(e) => setDraft({ ...draft, handle: e.target.value })}
              />
            </div>
            <p className="small">
              Future shop URL:{' '}
              {
                new URL(
                  hostPath(`/shop/${draft.handle}`),
                  window.location.origin,
                ).href
              }
              .
            </p>
            <div className="sales-field">
              <Label htmlFor="shop-title">Title</Label>
              <Input
                id="shop-title"
                value={draft.title}
                maxLength={100}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </div>
            <div className="sales-field">
              <Label htmlFor="shop-intro">Introduction</Label>
              <Textarea
                id="shop-intro"
                value={draft.intro}
                maxLength={600}
                onChange={(e) => setDraft({ ...draft, intro: e.target.value })}
              />
            </div>
            <button
              type="button"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  const initial = editor.getSnapshot()?.draft;
                  const { handle, title, intro } =
                    await salesRequest<SaleShop>('/shop/site-copy');
                  const current = editor.getSnapshot()?.draft;
                  if (!initial || !current) return;
                  if (
                    initial.title !== current.title ||
                    initial.intro !== current.intro ||
                    initial.handle !== current.handle
                  ) {
                    action.setNotice(
                      'Your shop details changed while the profile was loading. Copy again to replace those details.',
                    );
                    return;
                  }
                  setDraft({ ...current, handle, title, intro });
                  action.setNotice('Profile details copied.');
                })
              }
            >
              Copy saved profile details
            </button>
            <p className="small">
              Copies the profile address, title and introduction into this
              draft.
            </p>
          </section>
        </form>
      )}
      {review && (
        <section className="sales-section">
          <ShopPublication review={review} />
          <Button
            variant="outline"
            size="sm"
            onClick={() => setReview(null)}
            disabled={action.busy}
          >
            Back to editing
          </Button>{' '}
          <Button
            size="sm"
            disabled={action.busy || editor.isDirty()}
            onClick={() =>
              void action.run(async () => {
                await salesRequest('/shop/publications', 'POST', {
                  reviewId: review.id,
                });
                setReview(null);
                await remote.reload();
                action.setNotice(
                  'Selected shop published. Domain availability is rechecked for each public result.',
                );
              })
            }
          >
            Publish shop
          </Button>
        </section>
      )}
    </SalesShell>
  );
}

function ShopPublication({ review }: { review: ShopReview }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 12;
  const previouslyIncluded = new Set(review.before?.listingIds);
  const added = review.terms.filter((term) => !previouslyIncluded.has(term.id));
  const kept = review.terms.filter((term) => previouslyIncluded.has(term.id));
  const entries = [
    ...added.map((t) => ({ ...t, status: 'Added' })),
    ...review.removed.map((t) => ({ ...t, status: 'Removed' })),
    ...kept.map((t) => ({ ...t, status: 'Kept' })),
  ];
  const filtered = entries.filter((t) =>
    t.domain.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const current = Math.min(
    page,
    Math.max(0, Math.ceil(filtered.length / pageSize) - 1),
  );
  const start = current * pageSize;
  const fields = [
    ['Title', review.before?.title, review.draft.title],
    ['Introduction', review.before?.intro, review.draft.intro],
    ['Address', review.before?.handle, review.draft.handle],
  ];
  const changed = fields.filter(([, before, after]) =>
    review.before ? before !== after : !!after,
  );
  return (
    <div className="sale-effects">
      <h2>Review shop publication</h2>
      {changed.length > 0 && (
        <table aria-label="Shop presentation">
          <thead>
            <tr>
              <th scope="col">Shop detail</th>
              {review.before && <th scope="col">Current publication</th>}
              <th scope="col">After publication</th>
            </tr>
          </thead>
          <tbody>
            {changed.map(([label, before, after]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                {review.before && <td>{before || 'None'}</td>}
                <td>{after || 'None'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h3>{review.terms.length} featured domains after publication</h3>
      <p>
        {added.length} added · {review.removed.length} removed · {kept.length}{' '}
        kept
      </p>
      {entries.length > pageSize && (
        <Input
          type="search"
          aria-label="Find a shop domain"
          placeholder="Find a shop domain…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0);
          }}
        />
      )}
      <ul aria-label="Reviewed shop membership">
        {filtered.slice(start, start + pageSize).map((t) => (
          <li key={t.id}>
            {t.domain} · {t.status}
          </li>
        ))}
      </ul>
      {!filtered.length && query && <p>No domains match this search.</p>}
      {filtered.length > pageSize && (
        <div className="sales-toolbar">
          <Button
            size="sm"
            variant="outline"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            Previous
          </Button>
          <span>
            {start + 1}–{Math.min(start + pageSize, filtered.length)} of{' '}
            {filtered.length}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={start + pageSize >= filtered.length}
            onClick={() => setPage(current + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
