import { Link } from 'react-router-dom';
import { ProfileChanges } from './ProfileChanges';
import { useEffect, useRef, useState } from 'react';
import { InventoryPicker } from './InventoryPicker';
import { publicationRequest } from '../../lib/publication-client';
import { salesRequest } from '../../lib/sales-client';
import {
  siteEditor,
  type EditableSiteState,
} from '../../lib/owner-site-client';
import {
  editableSite,
  isOwnerSite,
  selectedSite,
  type AnyPublished,
  type OwnerSiteDraft,
} from '../../../shared/owner-site';
import type { PresencePage } from '../../../shared/publishing-presence';
import type { SalesListing } from '../../../shared/sales-api';
import type { SalesReview } from '../../../shared/sales-review';
import type { PublicationReceipt } from '../../../shared/publication-change-set';
import { salePriceLabel, saleModeLabel } from '../../../shared/hosted-sales';
import { siteChanges } from '../../../shared/owner-site-review';
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { SitePreview } from './SitePreview';

type Review = {
  id: string;
  request: { requestKey: string };
  after: AnyPublished | null;
  salesReviewId: string | null;
  nextPublicRevision: string;
};
export async function prepareFullProfileReview(state: EditableSiteState) {
  const manifest = await publicationRequest<Review>(
    '/change-sets/review',
    'POST',
    {
      requestKey: crypto.randomUUID(),
      draftRevision: state.revision,
      operation: {
        kind: 'publish',
        fullPage: true,
        domains: selectedSite(state.draft).domainPresentations.map(
          (d) => d.domain,
        ),
        collectionIds: [],
        catalogue: false,
        sales: [],
        shopListingIds: [],
      },
    },
  );
  const terms = manifest.salesReviewId
    ? await salesRequest<SalesReview>(`/reviews/${manifest.salesReviewId}`)
    : null;
  return { manifest, terms, revision: state.revision };
}
export function PublishingWorkspace({
  draft,
  state,
  fullPage = false,
  prepared,
}: {
  fullPage?: boolean;
  prepared?: Awaited<ReturnType<typeof prepareFullProfileReview>> | null;
  draft: OwnerSiteDraft;
  state: EditableSiteState;
}) {
  const [selected, setSelected] = useState<string[]>([]),
    [catalogue, setCatalogue] = useState(false),
    [collection, setCollection] = useState(''),
    [domainPages, setDomainPages] = useState(false),
    [shop, setShop] = useState(false),
    [action, setAction] = useState('display');
  const [presence, setPresence] = useState<PresencePage | null>(null),
    [review, setReview] = useState<Review | null>(prepared?.manifest ?? null),
    [terms, setTerms] = useState<SalesReview | null>(prepared?.terms ?? null),
    [receipt, setReceipt] = useState<PublicationReceipt | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const errorFocus = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorFocus.current?.focus();
  }, [error]);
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
  const inspect = async () => {
    if (!selected.length || selected.length > 100)
      throw new Error('Select between 1 and 100 names to inspect.');
    setPresence(
      await publicationRequest(
        `/presence?names=${encodeURIComponent(JSON.stringify(selected))}`,
      ),
    );
  };
  const prepare = async (withdraw = false) => {
    setReceipt(null);
    setReview(null);
    setTerms(null);
    if (!selected.length || selected.length > 100)
      throw new Error('Review between 1 and 100 exact names.');
    // Flush this editor before binding the revision; another tab still causes a conflict.
    await siteEditor.flush();
    if (!withdraw) {
      if (!catalogue && !collection && !domainPages)
        throw new Error('Choose a public destination first.');
      if (action === 'linked' && draft.version !== 3)
        throw new Error(
          'Preview and save the explicit v3 conversion in Settings first.',
        );
      if (action === 'linked' && !domainPages)
        throw new Error('Choose domain pages for a linked inquiry path.');
      const next = structuredClone(siteEditor.getSnapshot().draft!);
      const added = selected
        .filter((n) => !next.domainPresentations.some((d) => d.domain === n))
        .map((domain) => ({
          id: `domain-${crypto.randomUUID()}`,
          domain,
          ownership: 'current' as const,
          availability: 'not-for-sale' as const,
          description: '',
          askingPrice: null,
          currency: 'USD',
        }));
      next.domainPresentations.push(...added);
      const ids = next.domainPresentations
        .filter((d) => selected.includes(d.domain))
        .map((d) => d.id);
      if (catalogue)
        next.catalogue = {
          enabled: true,
          domainIds: [...new Set([...next.catalogue.domainIds, ...ids])],
        };
      if (collection) {
        const c = next.collections.find((c) => c.id === collection);
        if (!c) throw new Error('Destination collection changed.');
        c.domainIds = [...new Set([...c.domainIds, ...ids])];
        next.homepage.collectionIds = [
          ...new Set([...next.homepage.collectionIds, collection]),
        ];
      }
      let listings: SalesListing[] = [];
      if (domainPages)
        listings = (
          await salesRequest<{ items: SalesListing[] }>('/listings', 'POST', {
            domains: selected,
          })
        ).items;
      for (const d of next.domainPresentations.filter((d) =>
        ids.includes(d.id),
      )) {
        if (catalogue || collection) {
          d.availability = action === 'display' ? 'not-for-sale' : 'inquiries';
          if (action === 'linked') {
            if (d.askingPrice !== null)
              throw new Error(
                `${d.domain}: review removal of its independent email price under Domain details before linking. No price was rounded or copied.`,
              );
            const sale = listings.find((l) => l.draft.domain === d.domain)!;
            if (next.version === 3)
              next.salesLinks = [
                ...next.salesLinks.filter((l) => l.presentationId !== d.id),
                {
                  presentationId: d.id,
                  listingId: sale.draft.id,
                  expectedPublishedRevision:
                    sale.published?.revision ?? sale.revision,
                },
              ];
          } else if (next.version === 3)
            next.salesLinks = next.salesLinks.filter(
              (l) => l.presentationId !== d.id,
            );
        }
      }
      siteEditor.update(next);
      await siteEditor.flush();
      const saved = siteEditor.getSnapshot().state!;
      const m = await publicationRequest<Review>(
        '/change-sets/review',
        'POST',
        {
          requestKey: crypto.randomUUID(),
          draftRevision: saved.revision,
          operation: {
            kind: 'publish',
            fullPage: false,
            domains: catalogue || collection ? selected : [],
            collectionIds: collection ? [collection] : [],
            catalogue,
            sales: listings.map((l) => ({
              id: l.draft.id,
              revision: l.revision,
            })),
            shopListingIds: shop ? listings.map((l) => l.draft.id) : [],
          },
        },
      );
      if (m.salesReviewId)
        setTerms(await salesRequest(`/reviews/${m.salesReviewId}`));
      setReview(m);
    } else {
      const saved = siteEditor.getSnapshot().state!;
      setReview(
        await publicationRequest('/change-sets/review', 'POST', {
          requestKey: crypto.randomUUID(),
          draftRevision: saved.revision,
          operation: { kind: 'withdraw', domains: selected },
        }),
      );
    }
  };
  const refreshAfterCommit = async () => {
    if (siteEditor.isDirty()) {
      await siteEditor.refreshReview();
      setError(
        'The operation committed. Your newer local edits are kept; reload the saved draft before saving them again.',
      );
    } else await siteEditor.discardAndReload();
  };
  const recover = async () => {
    if (!pending) throw new Error('No unresolved commit is saved in this tab.');
    const value = await publicationRequest<PublicationReceipt | null>(
      `/change-sets/${pending.id}/receipt?requestKey=${pending.requestKey}`,
    );
    if (!value)
      throw new Error(
        'No committed receipt is recorded. Reopen the exact review before retrying; do not create a new operation for an uncertain result.',
      );
    setReceipt(value);
    setPending(null);
    sessionStorage.removeItem('publishing-pending-receipt');
    await refreshAfterCommit();
  };
  return (
    <section>
      {!fullPage && (
        <>
          <h2>Publish to multiple destinations</h2>
          <p>Select holdings and review where each will appear.</p>
        </>
      )}
      {!fullPage && (
        <fieldset disabled={busy || !!review}>
          <InventoryPicker
            selected={selected}
            onChange={(names) => {
              setSelected(names);
              setPresence(null);
            }}
            limit={100}
          />
          <button type="button" onClick={() => void run(inspect)}>
            Where domains appear
          </button>
          {presence?.items.map((r) => (
            <article className="os-section" key={r.domain}>
              <h3>{r.domain}</h3>
              <p>
                Control: {r.inventory.status}
                {r.inventory.observedAt
                  ? ` · observed ${new Date(r.inventory.observedAt).toLocaleString()}`
                  : ''}
              </p>
              <p>
                {r.profile.state === 'known'
                  ? `Profile: ${r.profile.value.publishedSelected ? 'Published' : 'Not published'}; draft ${r.profile.value.draftSelected ? 'selected' : 'not selected'}. ${r.profile.value.collections.map((c) => c.title).join(', ')}`
                  : r.profile.reason}
              </p>
              <p>
                {r.sales.state === 'known'
                  ? `Domain page: ${r.sales.value.publishedRevision ? 'Published' : 'Not published'} · ${r.sales.value.mode ?? 'No public mode'} · ${salePriceLabel(r.sales.value.price)}${r.sales.value.suppression ? ` · ${r.sales.value.suppression}` : ''}`
                  : r.sales.reason}
              </p>
              <p>
                {r.shop.state === 'known'
                  ? `Shop: ${r.shop.value.publishedSelected ? 'Published member' : 'Not a published member'}; draft ${r.shop.value.draftSelected ? 'selected' : 'not selected'}`
                  : r.shop.reason}
              </p>
            </article>
          ))}
          <h3>Where should these appear?</h3>
          <label className="os-check">
            <input
              type="checkbox"
              checked={catalogue}
              onChange={(e) => setCatalogue(e.target.checked)}
            />
            Selected-domain catalogue
          </label>
          <label>
            Collection
            <select
              value={collection}
              onChange={(e) => setCollection(e.target.value)}
            >
              <option value="">No additional collection</option>
              {draft.collections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title || 'Untitled'}
                </option>
              ))}
            </select>
          </label>
          <label className="os-check">
            <input
              type="checkbox"
              checked={domainPages}
              onChange={(e) => {
                setDomainPages(e.target.checked);
                if (!e.target.checked) setShop(false);
              }}
            />
            Standalone domain inquiry pages
          </label>
          <label className="os-check">
            <input
              type="checkbox"
              disabled={!domainPages}
              checked={shop}
              onChange={(e) => setShop(e.target.checked)}
            />
            Also add these exact domain pages to my existing published shop
          </label>
          <label>
            Profile visitor action
            <select value={action} onChange={(e) => setAction(e.target.value)}>
              <option value="display">Display only</option>
              <option value="email">Email my public contact address</option>
              <option value="linked" disabled={draft.version !== 3}>
                Use reviewed domain inquiry pages (v3)
              </option>
            </select>
          </label>
          <p>
            Descriptions and public prices come from saved domain details.
            Configure inquiry modes and deliberate price overrides in Domain
            inquiry pages before review. Private floors, costs and notes are
            excluded.
          </p>
          <button
            type="button"
            disabled={!state.compositeEnabled}
            onClick={() => void run(() => prepare())}
          >
            Prepare saved drafts and review exact publication
          </button>
          <p>
            {state.compositeEnabled
              ? 'Only the reviewed domains and destinations are committed. Other saved edits stay pending.'
              : 'New combined publication is disabled. Inspection and withdrawal remain available.'}
          </p>
          <button type="button" onClick={() => void run(() => prepare(true))}>
            Review withdrawal from all public pages
          </button>
        </fieldset>
      )}
      {fullPage && !review && !pending && (
        <button
          disabled={busy || !state.compositeEnabled}
          onClick={() =>
            void run(async () => {
              await siteEditor.flush();
              const current = await prepareFullProfileReview(
                siteEditor.getSnapshot().state!,
              );
              setReview(current.manifest);
              setTerms(current.terms);
            })
          }
        >
          Review linked pages
        </button>
      )}
      {review && (
        <section>
          {!fullPage && (
            <>
              <h2>Review changes</h2>
              <p>Selected domains: {selected.join(', ')}</p>
            </>
          )}
          {review.after && isOwnerSite(review.after) && (
            <>
              <ProfileChanges
                changes={siteChanges(
                  editableSite(review.after),
                  state.publishedSnapshot,
                )}
              />
              <Dialog>
                <DialogTrigger asChild>
                  <Button variant="outline" size="sm">
                    Preview reviewed profile
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-h-[85vh] overflow-auto sm:max-w-4xl">
                  <DialogHeader>
                    <DialogTitle>Reviewed profile preview</DialogTitle>
                  </DialogHeader>
                  <SitePreview
                    site={review.after}
                    stagedSales={terms?.items.map((i) => i.after)}
                  />
                </DialogContent>
              </Dialog>
            </>
          )}
          {review.after &&
            isOwnerSite(review.after) &&
            review.after.version === 3 &&
            review.after.salesLinks.length > 0 && (
              <section className="space-y-2">
                <h3>Linked sales terms ({review.after.salesLinks.length})</h3>
                {review.after.salesLinks.map((l) => (
                  <article className="os-change" key={l.presentationId}>
                    <h3>
                      {(review.after &&
                        isOwnerSite(review.after) &&
                        review.after.domainPresentations.find(
                          (d) => d.id === l.presentationId,
                        )?.domain) ||
                        'Sales page'}
                    </h3>
                    <p>
                      {saleModeLabel(l.mode)} · {salePriceLabel(l.publicPrice)}
                      {l.publicMinimumOffer
                        ? ' · Minimum offer ' +
                          salePriceLabel(l.publicMinimumOffer)
                        : ''}
                    </p>
                    <Link to={`/sales/listings/${l.listingId}`}>
                      Open linked sales page
                    </Link>
                  </article>
                ))}
              </section>
            )}
          {!review.after && (
            <p>
              The public profile becomes unpublished if its last legacy domain
              is removed.
            </p>
          )}
          {terms?.items.map((i) => (
            <article className="os-change" key={i.id}>
              <h3>{i.after.domain}</h3>
              <p>
                {saleModeLabel(i.after.mode)} ·{' '}
                {salePriceLabel(i.after.publicPrice)} · minimum offer{' '}
                {i.after.publicMinimumOffer
                  ? salePriceLabel(i.after.publicMinimumOffer)
                  : 'None'}
              </p>
              <p>{i.after.description}</p>
              <p>
                Public contact identity:{' '}
                {i.after.sellerDisplayName || 'Not specified'}. Provider:{' '}
                {i.after.destination?.url || 'Direct inquiry'}. Shop membership:{' '}
                {i.includeInShop ? 'included' : 'excluded'}.
              </p>
            </article>
          ))}
          <button
            type="button"
            disabled={busy || (!!review.salesReviewId && !terms)}
            onClick={() =>
              void run(async () => {
                const request = {
                  id: review.id,
                  requestKey: review.request.requestKey,
                };
                setPending(request);
                sessionStorage.setItem(
                  'publishing-pending-receipt',
                  JSON.stringify(request),
                );
                setReceipt(
                  await publicationRequest(
                    `/change-sets/${review.id}/commit`,
                    'POST',
                    { requestKey: review.request.requestKey },
                  ),
                );
                setReview(null);
                setTerms(null);
                setPending(null);
                sessionStorage.removeItem('publishing-pending-receipt');
                await refreshAfterCommit();
              })
            }
          >
            {fullPage ? 'Publish reviewed changes' : 'Apply reviewed changes'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setReview(null);
              setTerms(null);
            }}
          >
            Close review; keep saved drafts
          </button>
        </section>
      )}
      {pending && (
        <button type="button" disabled={busy} onClick={() => void run(recover)}>
          Check publication result
        </button>
      )}
      {busy && <p role="status">Preparing or checking the exact operation…</p>}
      {error && (
        <p role="alert" tabIndex={-1} ref={errorFocus}>
          {error}
        </p>
      )}
      {receipt && (
        <div role="status">
          <p>
            {receipt.kind === 'withdraw' ? 'Withdrawn' : 'Published'} · receipt{' '}
            {receipt.id}. {receipt.scope}
          </p>
          {receipt.urls.map((url) => (
            <p key={url}>
              <a href={url} target="_blank" rel="noreferrer">
                {url}
              </a>
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
