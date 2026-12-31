import { useEffect, useState } from 'react';
import { InventoryPicker } from './InventoryPicker';
import {
  publicationRequest,
  portfolioEditor,
} from '../../lib/publication-client';
import { loadSite, siteEditor } from '../../lib/owner-site-client';
import { isOwnerSite, type AnyPublished } from '../../../shared/owner-site';
import type {
  DomainPresence,
  PresencePage,
} from '../../../shared/publishing-presence';
import type { PublicationReceipt } from '../../../shared/publication-change-set';
import { Button } from '../ui/button';

/** Available to legacy, profile-only and inventory users without a format migration. */
export function PresenceInspector({
  inline = false,
  inventorySelection = [],
}: {
  inline?: boolean;
  inventorySelection?: string[];
}) {
  const [open, setOpen] = useState(false),
    [picked, setPicked] = useState<string[]>([]),
    [result, setResult] = useState<{
      key: string;
      data?: PresencePage;
      error?: string;
    } | null>(null),
    [reload, setReload] = useState(0),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [receipt, setReceipt] = useState<PublicationReceipt | null>(null);
  const [review, setReview] = useState<{
    id: string;
    request: { requestKey: string };
    after: AnyPublished | null;
    domains: string[];
  } | null>(null);
  const [pending, setPending] = useState<{
    id: string;
    requestKey: string;
  } | null>(() => {
    try {
      return JSON.parse(
        sessionStorage.getItem('publishing-pending-receipt') ?? 'null',
      );
    } catch {
      return null;
    }
  });
  const selected =
    review?.domains ??
    (inventorySelection.length ? [...new Set(inventorySelection)] : picked);
  const key =
    open && selected.length > 0 && selected.length <= 100
      ? JSON.stringify(selected)
      : '';
  const presence = result?.key === key ? result.data : undefined;
  const loadError = result?.key === key ? result.error : undefined;
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void publicationRequest<PresencePage>(
        '/presence?names=' + encodeURIComponent(key),
        'GET',
        undefined,
        controller.signal,
      )
        .then((data) => {
          if (!controller.signal.aborted) setResult({ key, data });
        })
        .catch((err: Error) => {
          if (!controller.signal.aborted)
            setResult({ key, error: err.message });
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, reload]);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => {
    const state = await loadSite(),
      editor = isOwnerSite(state.draft) ? siteEditor : portfolioEditor;
    if (!editor.isDirty()) await editor.discardAndReload();
    setResult(null);
    setReload((x) => x + 1);
  };
  return (
    <section className={inline ? 'contents' : 'os-editor os-presence'}>
      <Button
        type="button"
        variant="outline"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setError('');
        }}
      >
        Where domains appear
      </Button>
      {open && (
        <section className={inline ? 'os-editor basis-full pt-3' : undefined}>
          <fieldset disabled={busy || !!review}>
            {!inventorySelection.length && !review && (
              <InventoryPicker
                selected={picked}
                onChange={setPicked}
                limit={100}
              />
            )}
            {selected.length > 100 && (
              <p role="alert">Select up to 100 domains to compare.</p>
            )}
            {key && !presence && !loadError && (
              <p role="status">Checking public pages…</p>
            )}
            {loadError && (
              <p role="alert">
                {loadError}{' '}
                <button
                  onClick={() => {
                    setResult(null);
                    setReload((x) => x + 1);
                  }}
                >
                  Try again
                </button>
              </p>
            )}
            {presence?.items.map((r) => (
              <PresenceResult key={r.domain} item={r} />
            ))}
            {!!presence?.unknownNames.length && (
              <p>
                Could not find {presence.unknownNames.join(', ')} in this
                portfolio.
              </p>
            )}
            {presence && !review && presence.items.length > 0 && (
              <button
                onClick={() =>
                  void run(async () => {
                    const initial = await loadSite(),
                      editor = isOwnerSite(initial.draft)
                        ? siteEditor
                        : portfolioEditor;
                    await editor.flush();
                    const saved = await loadSite();
                    setReceipt(null);
                    const prepared = await publicationRequest<{
                      id: string;
                      request: { requestKey: string };
                      after: AnyPublished | null;
                    }>('/change-sets/review', 'POST', {
                      requestKey: crypto.randomUUID(),
                      draftRevision: saved.revision,
                      operation: { kind: 'withdraw', domains: selected },
                    });
                    setReview({ ...prepared, domains: selected });
                  })
                }
              >
                Review withdrawal from all public pages
              </button>
            )}
          </fieldset>
          {review && (
            <section>
              <h3>Review exact withdrawal</h3>
              <p>
                Remove {selected.join(', ')} from this tenant’s published
                profile references, domain pages and shop memberships. Private
                descriptions, holdings and conversations remain. External
                marketplaces, DNS and cached copies are excluded.
              </p>
              <p>
                {review.after
                  ? 'The remaining profile stays published.'
                  : 'The legacy profile becomes unpublished when its last name is removed.'}
              </p>
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const token = {
                      id: review.id,
                      requestKey: review.request.requestKey,
                    };
                    setPending(token);
                    sessionStorage.setItem(
                      'publishing-pending-receipt',
                      JSON.stringify(token),
                    );
                    const result = await publicationRequest<PublicationReceipt>(
                      `/change-sets/${review.id}/commit`,
                      'POST',
                      { requestKey: review.request.requestKey },
                    );
                    setReceipt(result);
                    setReview(null);
                    setPending(null);
                    sessionStorage.removeItem('publishing-pending-receipt');
                    await refresh();
                  })
                }
              >
                Withdraw this exact selection
              </button>
              <button disabled={busy} onClick={() => setReview(null)}>
                Cancel; keep saved drafts
              </button>
            </section>
          )}
          {pending && (
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const p = pending;
                  const r = await publicationRequest<PublicationReceipt | null>(
                    `/change-sets/${p.id}/receipt?requestKey=${p.requestKey}`,
                  );
                  if (!r)
                    throw new Error(
                      'No committed receipt yet. Reconcile this review before retrying.',
                    );
                  setReceipt(r);
                  setReview(null);
                  setPending(null);
                  sessionStorage.removeItem('publishing-pending-receipt');
                  await refresh();
                })
              }
            >
              Recover pending publication receipt
            </button>
          )}
          {busy && (
            <p role="status">Reading or reconciling the exact selection…</p>
          )}
          {error && <p role="alert">{error}</p>}
          {receipt && (
            <p role="status">
              {receipt.kind === 'withdraw' ? 'Withdrawn' : 'Published'} ·
              receipt {receipt.id}. {receipt.scope}
            </p>
          )}
        </section>
      )}
    </section>
  );
}

function membership(live: boolean, draft: boolean) {
  if (live) return draft ? 'Included' : 'Included · draft removes it';
  return draft ? 'Private · draft adds it' : 'Not included';
}

function PresenceResult({ item }: { item: DomainPresence }) {
  const { profile, sales, shop } = item;
  const displayPrice = (price: { currency: string; amount: string | number }) =>
    price.currency + ' ' + price.amount;
  const rows = [
    {
      label: 'Public profile',
      surface: profile,
      status:
        profile.state === 'unknown'
          ? profile.reason
          : [
              membership(
                profile.value.publishedSelected,
                profile.value.draftSelected,
              ),
              profile.value.publishedSelected &&
                (profile.value.publicPrice
                  ? displayPrice(profile.value.publicPrice)
                  : 'No public price'),
              profile.value.pendingChanges &&
                profile.value.publishedSelected ===
                  profile.value.draftSelected &&
                'Draft changes pending',
              ...profile.value.collections.map((c) => c.title),
              profile.value.currentActionSuppressed &&
                'Linked action unavailable',
              ...profile.value.newPublicationBlockers,
            ]
              .filter(Boolean)
              .join(' · '),
    },
    {
      label: 'Sales page',
      surface: sales,
      status:
        sales.state === 'unknown'
          ? sales.reason
          : [
              sales.value.publishedRevision
                ? 'Published'
                : sales.value.draftRevision
                  ? 'Draft only'
                  : 'No sales page',
              sales.value.mode,
              sales.value.publishedRevision &&
                (sales.value.price
                  ? displayPrice(sales.value.price)
                  : 'Request price'),
              sales.value.price &&
                sales.value.priceSource &&
                (
                  {
                    market: 'Marketplace price',
                    portfolio: 'Portfolio price',
                    override: 'Custom price',
                  } as const
                )[sales.value.priceSource],
              sales.value.pendingChanges &&
                sales.value.publishedRevision &&
                'Draft changes pending',
              sales.value.suppression,
              ...sales.value.newPublicationBlockers,
            ]
              .filter(Boolean)
              .join(' · '),
    },
    {
      label: 'Sales shop',
      surface: shop,
      status:
        shop.state === 'unknown'
          ? shop.reason
          : membership(shop.value.publishedSelected, shop.value.draftSelected),
    },
  ];
  return (
    <article className="os-section presence-result">
      <h3>{item.domain}</h3>
      <small>
        Ownership · {item.inventory.status}
        {item.inventory.observedAt
          ? ' · checked ' + new Date(item.inventory.observedAt).toLocaleString()
          : ''}
      </small>
      <dl>
        {rows.map(({ label, surface, status }) => (
          <div key={label}>
            <dt>
              {surface.state === 'known' && surface.value.url ? (
                <a href={surface.value.url} target="_blank" rel="noreferrer">
                  {label} ↗
                </a>
              ) : (
                label
              )}
            </dt>
            <dd>{status}</dd>
          </div>
        ))}
      </dl>
    </article>
  );
}
