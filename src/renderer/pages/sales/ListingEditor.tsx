import { Button } from '../../components/ui/button';
import { salesDestinationLabel } from '../../lib/sales-destination-label';
import { PublicPageJourney } from '../../components/domains/PublicPageJourney';
import { publicDomainPath } from '../../../shared/public-publishing-links';
import { useListingDraft } from '../../lib/sales-drafts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { SaleDraft, SaleDestination } from '../../../shared/hosted-sales';
import type { SalesListingDetail } from '../../../shared/sales-api';
import type { SalesReview } from '../../../shared/sales-review';
import {
  salesProjection,
  sourcePriceFingerprint,
} from '../../../core/publication/sales';
import { renderSalesLander } from '../../../shared/render-sales-lander';
import { loadSite } from '../../lib/owner-site-client';
import { suggestedListingCopy, type ListingCopy } from './listing-copy';
import {
  salesRequest,
  useSalesAction,
  useSalesData,
} from '../../lib/sales-client';
import {
  hostPath,
  webAuthMode,
  supportsPortfolioReadiness,
} from '../../lib/platform';
import {
  SalesShell,
  SalesFeedback,
  Field,
  hasAvailableSalesPage,
  listingState,
} from './shared';

export default function ListingEditor() {
  const { id } = useParams();
  return <ListingEditorView key={id} />;
}
function ListingEditorView() {
  const { id = '' } = useParams(),
    remote = useSalesData<SalesListingDetail>(`/listings/${id}`),
    navigate = useNavigate();
  const { editor, state } = useListingDraft(id);
  const draft = state?.draft ?? null;
  const revision = state?.revision ?? '';
  const setDraft = (
    value: SaleDraft | ((previous: SaleDraft | null) => SaleDraft | null),
  ) => {
    const next =
      typeof value === 'function'
        ? value(editor.getSnapshot()?.draft ?? null)
        : value;
    if (next) editor.update(next);
  };
  const [tab, setTab] = useState('settings'),
    [categoryText, setCategoryText] = useState(
      draft?.categories.join(', ') ?? '',
    ),
    [comparison, setComparison] = useState(false),
    [marketAccount, setMarketAccount] = useState('');
  const action = useSalesAction();
  useEffect(() => {
    if (remote.data?.draft.id === id && !editor.getSnapshot()) {
      editor.initialize(remote.data.draft, remote.data.revision);
      setCategoryText(remote.data.draft.categories.join(', '));
    }
  }, [remote.data, editor, id]);
  const dirty = editor.isDirty();
  const update = <K extends keyof SaleDraft>(key: K, value: SaleDraft[K]) =>
    setDraft((d) => (d ? { ...d, [key]: value } : null));
  const save = async () => {
    if (!draft) return '';
    const r = await salesRequest<{ revision: string }>(
      `/listings/${id}`,
      'PUT',
      { draft, revision },
    );
    editor.saved(draft, r.revision);
    action.setNotice('Draft saved. Public sales page unchanged.');
    return r.revision;
  };
  const canOpenPublic = remote.data && hasAvailableSalesPage(remote.data);
  const source = remote.data?.observation.price;
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const copyPrepared = useRef(false);
  useEffect(() => {
    const current = editor.getSnapshot()?.draft;
    if (!current || !remote.data || copyPrepared.current) return;
    const published = remote.data.published;
    const managed = webAuthMode() === 'gateway';
    const controller = new AbortController();
    const prepare = async () => {
      const needsProfile =
        (!current.description.trim() && !published?.description.trim()) ||
        (!current.sellerDisplayName.trim() &&
          !published?.sellerDisplayName.trim());
      const site = needsProfile ? await loadSite().catch(() => null) : null;
      const profile = site?.publishedSnapshot ?? null;
      const existing = suggestedListingCopy(current, published, profile, null);
      let generated: ListingCopy | null = null;
      let verifiedContext = false;
      if (!existing.description && !controller.signal.aborted && managed) {
        try {
          const response = await fetch(
            hostPath(`/sales/listings/${id}/copy-draft`),
            {
              method: 'POST',
              credentials: 'same-origin',
              signal: AbortSignal.any([
                controller.signal,
                AbortSignal.timeout(12_000),
              ]),
            },
          );
          if (response.ok) {
            const result = await response.json();
            generated = result.copy;
            verifiedContext = result.source === 'verified-context';
          }
        } catch {
          // The editor stays usable even if inference times out or is unavailable.
        }
      }
      const latest = editor.getSnapshot()?.draft;
      if (controller.signal.aborted || !latest) return;
      copyPrepared.current = true;
      const copy = suggestedListingCopy(
        latest,
        published,
        profile,
        generated ?? (managed ? null : 'template'),
      );
      setCopyNotice(
        copy.description
          ? ''
          : 'A tailored description is unavailable. You can still preview this page.',
      );
      if (
        copy.displayName === latest.displayName &&
        copy.description === latest.description &&
        copy.sellerDisplayName === latest.sellerDisplayName &&
        copy.categories.length === latest.categories.length
      )
        return;
      if (copy.categories.length !== latest.categories.length)
        setCategoryText(copy.categories.join(', '));
      editor.update({ ...latest, ...copy });
      if (generated && copy.description === generated.description)
        setCopyNotice(
          verifiedContext
            ? 'Description based on verified context. Review it in the buyer preview.'
            : 'AI drafted this description. Review the wording and any brand references before publishing.',
        );
      else if (copy.description)
        setCopyNotice('Draft copy is ready in the buyer preview.');
    };
    void prepare();
    return () => controller.abort();
  }, [editor, id, remote.data]);
  const preview = useMemo(() => {
    if (!draft || !remote.data) return null;
    const priceSource = draft.priceSource;
    const marketOffer =
      priceSource?.kind === 'market'
        ? remote.data.marketOffers?.find(
            ({ source }) => source.fingerprint === priceSource.fingerprint,
          )
        : null;
    try {
      const sale = salesProjection(
        draft,
        remote.data.observation.price,
        remote.data.destinations.find(({ id }) => id === draft.destinationId) ??
          null,
        revision,
        undefined,
        marketOffer,
      );
      return renderSalesLander(sale, '', null, {
        preview: true,
        previewSource: 'current-edits',
      }).replace(
        '<head>',
        `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; form-action 'none'; base-uri 'none'">`,
      );
    } catch {
      return '';
    }
  }, [draft, remote.data, revision]);
  return (
    <SalesShell>
      <Link className="link" to="/public-listings">
        ← Sales pages
      </Link>
      <div className="sales-heading sales-editor-heading">
        <div>
          <p className="sales-kicker">Sales page</p>
          <h1>{draft?.domain ?? 'Loading listing…'}</h1>
          <p className="small">
            {remote.data && (
              <>
                {listingState(remote.data)} ·{' '}
                {dirty ? 'Unsaved edits' : 'Draft saved'}
              </>
            )}
          </p>
        </div>
        <div className="sales-toolbar">
          {draft && canOpenPublic && (
            <Button asChild variant="outline" size="sm">
              <a
                href={publicDomainPath(hostPath('/'), draft.domain)}
                target="_blank"
                rel="noreferrer"
              >
                Open published page
              </a>
            </Button>
          )}
          {dirty && (
            <Button
              variant="outline"
              size="sm"
              disabled={!draft || action.busy}
              onClick={() =>
                void action.run(async () => {
                  await save();
                })
              }
            >
              Save draft
            </Button>
          )}
          <Button
            size="sm"
            disabled={!draft || action.busy}
            onClick={() =>
              void action.run(async () => {
                const reviewedDraft = draft;
                const stillCurrent = () => {
                  if (editor.getSnapshot()?.draft === reviewedDraft)
                    return true;
                  action.setNotice(
                    'Your draft changed while the review was opening. Review your latest edits when ready.',
                  );
                  return false;
                };
                const next = dirty ? await save() : revision;
                if (!stillCurrent()) return;
                const review = await salesRequest<SalesReview>(
                  '/reviews',
                  'POST',
                  { items: [{ id, revision: next }] },
                );
                if (stillCurrent()) navigate(`/sales/review/${review.id}`);
              })
            }
          >
            Review changes
          </Button>
        </div>
      </div>
      <SalesFeedback
        error={remote.error || action.error}
        notice={action.notice}
        loading={action.busy}
        retry={() => void remote.reload()}
      />
      {action.error && (
        <p className="small">
          Your unsaved form is retained.{' '}
          <button
            onClick={() => {
              setComparison(true);
              void remote.reload();
            }}
          >
            Compare saved version
          </button>{' '}
          <button
            onClick={() => {
              if (
                !window.confirm(
                  'Discard your unsaved edits and load the saved draft?',
                )
              )
                return;
              void action.run(async () => {
                const latest = await salesRequest<SalesListingDetail>(
                  `/listings/${id}`,
                );
                editor.reset(latest.draft, latest.revision);
                setCategoryText(latest.draft.categories.join(', '));
                await remote.reload();
              });
            }}
          >
            Reload saved draft
          </button>
        </p>
      )}
      {remote.data && comparison && (
        <details>
          <summary>Saved version comparison</summary>
          <div className="sales-table-region">
            <table>
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Your edits</th>
                  <th>Saved version</th>
                </tr>
              </thead>
              <tbody>
                {Object.keys(remote.data.draft)
                  .filter(
                    (key) =>
                      !['id', 'version'].includes(key) &&
                      JSON.stringify(draft?.[key as keyof SaleDraft]) !==
                        JSON.stringify(
                          remote.data!.draft[key as keyof SaleDraft],
                        ),
                  )
                  .map((key) => (
                    <tr key={key}>
                      <th>{draftFieldLabel(key)}</th>
                      <td>
                        {draftFieldValue(draft?.[key as keyof SaleDraft])}
                      </td>
                      <td>
                        {draftFieldValue(
                          remote.data!.draft[key as keyof SaleDraft],
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <div className="sales-mobile-tabs">
        <button
          aria-pressed={tab === 'settings'}
          onClick={() => setTab('settings')}
        >
          Edit page
        </button>
        <button
          aria-pressed={tab === 'preview'}
          onClick={() => setTab('preview')}
        >
          Preview
        </button>
      </div>
      {draft && remote.data && (
        <div className="sales-editor">
          <form
            className={tab === 'preview' ? 'hide-mobile' : ''}
            onSubmit={(e) => {
              e.preventDefault();
              void action.run(async () => {
                await save();
              });
            }}
          >
            <section
              className="sales-section sales-page-copy"
              aria-labelledby="sales-page-copy"
            >
              <h2 id="sales-page-copy">Public page content</h2>
              {copyNotice === null && !draft.description.trim() && (
                <p role="status">Preparing page copy…</p>
              )}
              {copyNotice && <p role="status">{copyNotice}</p>}
              <Field label="Description (optional)">
                <textarea
                  value={draft.description}
                  maxLength={400}
                  rows={4}
                  placeholder="What should buyers know about this domain?"
                  onChange={(e) => update('description', e.target.value)}
                />
              </Field>
              <details>
                <summary>Display name, seller name and categories</summary>
                <Field label="Display capitalization">
                  <input
                    value={draft.displayName}
                    maxLength={253}
                    onChange={(e) => update('displayName', e.target.value)}
                  />
                </Field>
                <Field label="Seller display name">
                  <input
                    value={draft.sellerDisplayName}
                    maxLength={100}
                    onChange={(e) =>
                      update('sellerDisplayName', e.target.value)
                    }
                  />
                </Field>
                <Field label="Categories (comma separated)">
                  <input
                    value={categoryText}
                    onChange={(e) => (
                      setCategoryText(e.target.value),
                      update(
                        'categories',
                        e.target.value
                          .split(',')
                          .map((v) => v.trim())
                          .filter(Boolean),
                      )
                    )}
                  />
                </Field>
              </details>
            </section>
            <section className="sales-section">
              <h2>Buyer action</h2>
              <Field label="What can a buyer do?">
                <select
                  value={draft.mode}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      mode: e.target.value as SaleDraft['mode'],
                      minimumOffer:
                        e.target.value === 'offer' ? draft.minimumOffer : null,
                    })
                  }
                >
                  {[
                    ['inquiry', 'Send an inquiry'],
                    ['offer', 'Make an offer'],
                    ['buy-now', 'Buy Now with a provider'],
                    ['external', 'Continue to marketplace'],
                  ].map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
              {(draft.mode === 'external' ||
                draft.mode === 'buy-now' ||
                draft.priceSource?.kind === 'market' ||
                !!draft.destinationId) && (
                <>
                  <Field label="Provider destination">
                    <select
                      value={draft.destinationId ?? ''}
                      onChange={(e) =>
                        update('destinationId', e.target.value || null)
                      }
                    >
                      <option value="">
                        {draft.mode === 'external' || draft.mode === 'buy-now'
                          ? 'Choose a provider link'
                          : 'No provider'}
                      </option>
                      {remote.data.destinations.map((v: SaleDestination) => (
                        <option key={v.id} value={v.id}>
                          {v.provider} · {salesDestinationLabel(v.url)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {draft.destinationId && (
                    <p className="small break-all">
                      Selected destination:{' '}
                      {
                        remote.data.destinations.find(
                          (v) => v.id === draft.destinationId,
                        )?.url
                      }{' '}
                      ·{' '}
                      {remote.data.destinations.find(
                        (v) => v.id === draft.destinationId,
                      )?.check === 'manual'
                        ? 'Seller-configured; provider availability unverified'
                        : 'See provider link check'}
                    </p>
                  )}
                  <Link className="link" to="/sales/channels">
                    Manage provider links
                  </Link>
                  <p>
                    Payment and transfer happen with the selected provider. A
                    manual link is seller-configured; provider availability and
                    terms apply.
                  </p>
                </>
              )}
              {draft.mode !== 'inquiry' && (
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={draft.allowQuestions}
                    onChange={(e) => update('allowQuestions', e.target.checked)}
                  />
                  Allow questions alongside this sales path
                </label>
              )}
            </section>
            <section className="sales-section">
              <h2>Price and terms</h2>
              {remote.data.availability === 'source-stale' && (
                <p role="alert">
                  The published source terms changed or could not be refreshed.
                  Numerical claims are suppressed. Prepare current terms and
                  review an update.
                </p>
              )}
              {!!remote.data.marketOffers?.length && (
                <fieldset disabled={action.busy}>
                  <legend>Prepare from a connected marketplace</legend>
                  <p className="small">
                    Copy the selected observed price and public provider
                    destination into this private draft. It will not change your
                    owner asking price or the provider listing.
                  </p>
                  <Field label="Observed listing">
                    <select
                      value={marketAccount}
                      onChange={(e) => setMarketAccount(e.target.value)}
                    >
                      <option value="">Choose a marketplace listing</option>
                      {remote.data.marketOffers.map((offer) => (
                        <option
                          key={offer.source.accountId}
                          value={offer.source.accountId}
                        >
                          {offer.provider} · {offer.accountLabel} ·{' '}
                          {offer.price
                            ? `${offer.price.currency} ${offer.price.amount}`
                            : 'Request price'}{' '}
                          ·{' '}
                          {offer.buyNow
                            ? 'Fixed price'
                            : 'Asking / provider offer'}{' '}
                          · {offer.eligible ? 'Observed listing' : offer.reason}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <button
                    type="button"
                    disabled={!marketAccount || dirty || action.busy}
                    onClick={() =>
                      void action.run(async () => {
                        const result = await salesRequest<{
                          draft: SaleDraft;
                          revision: string;
                          notice: string;
                        }>(`/listings/${id}/prepare-market`, 'POST', {
                          accountId: marketAccount,
                          revision,
                        });
                        editor.reset(result.draft, result.revision);
                        setCategoryText(result.draft.categories.join(', '));
                        await remote.reload();
                        action.setNotice(result.notice);
                      })
                    }
                  >
                    Prepare private marketplace draft
                  </button>
                  {dirty && (
                    <p className="small">
                      Save or reload your current edits before preparing
                      marketplace terms.
                    </p>
                  )}
                </fieldset>
              )}
              {draft.priceSource?.kind === 'market' && (
                <p className="small">
                  Selected marketplace source: {draft.priceSource.market} ·
                  observed{' '}
                  {new Date(draft.priceSource.observedAt).toLocaleString()}.
                  Public terms remain unchanged until reviewed. Payment options
                  are explained by the provider.
                </p>
              )}
              <Field label="Public price source">
                <select
                  value={draft.priceSource?.kind ?? 'none'}
                  onChange={(e) =>
                    update(
                      'priceSource',
                      e.target.value === 'portfolio'
                        ? {
                            kind: 'portfolio',
                            fingerprint: sourcePriceFingerprint(source),
                          }
                        : e.target.value === 'override'
                          ? {
                              kind: 'override',
                              price: {
                                amount: source?.amount ?? '',
                                currency: source?.currency ?? 'USD',
                              },
                              reason: 'Public channel override',
                            }
                          : null,
                    )
                  }
                >
                  {draft.priceSource?.kind === 'market' && (
                    <option value="market">
                      Selected marketplace observation
                    </option>
                  )}
                  <option value="portfolio">Owner asking price</option>
                  <option value="override">
                    Public/channel price override
                  </option>
                  <option value="none">Request price</option>
                </select>
              </Field>
              <p>
                Portfolio source:{' '}
                {source?.amount
                  ? `${source.currency} ${source.amount}`
                  : 'Not set'}
                {source &&
                  ` · updated ${new Date(source.updatedAt).toLocaleString()}`}
                . Private floor, costs and notes are never published.
              </p>
              {draft.priceSource?.kind === 'portfolio' &&
                draft.priceSource.fingerprint !==
                  sourcePriceFingerprint(source) && (
                  <p role="alert">
                    The portfolio price changed.{' '}
                    <button
                      type="button"
                      onClick={() =>
                        update('priceSource', {
                          kind: 'portfolio',
                          fingerprint: sourcePriceFingerprint(source),
                        })
                      }
                    >
                      Use current portfolio price
                    </button>
                  </p>
                )}
              {draft.priceSource?.kind === 'override' && (
                <>
                  <div className="grid-two">
                    <Field label="Public asking amount">
                      <input
                        inputMode="decimal"
                        value={draft.priceSource.price.amount}
                        onChange={(e) => {
                          if (draft.priceSource?.kind === 'override')
                            update('priceSource', {
                              ...draft.priceSource,
                              price: {
                                ...draft.priceSource.price,
                                amount: e.target.value,
                              },
                            });
                        }}
                      />
                    </Field>
                    <Field label="Currency">
                      <input
                        maxLength={3}
                        value={draft.priceSource.price.currency}
                        onChange={(e) => {
                          if (draft.priceSource?.kind === 'override')
                            update('priceSource', {
                              ...draft.priceSource,
                              price: {
                                ...draft.priceSource.price,
                                currency: e.target.value.toUpperCase(),
                              },
                            });
                        }}
                      />
                    </Field>
                  </div>
                  <Field label="Reason for this override">
                    <input
                      value={draft.priceSource.reason}
                      maxLength={200}
                      onChange={(e) => {
                        if (draft.priceSource?.kind === 'override')
                          update('priceSource', {
                            ...draft.priceSource,
                            reason: e.target.value,
                          });
                      }}
                    />
                  </Field>
                </>
              )}
              {draft.mode === 'offer' && (
                <Field label="Public minimum offer (optional)">
                  <input
                    inputMode="decimal"
                    value={draft.minimumOffer?.amount ?? ''}
                    onChange={(e) =>
                      update(
                        'minimumOffer',
                        e.target.value
                          ? {
                              amount: e.target.value,
                              currency:
                                draft.priceSource?.kind === 'override'
                                  ? draft.priceSource.price.currency
                                  : (source?.currency ?? 'USD'),
                            }
                          : null,
                      )
                    }
                  />
                </Field>
              )}
            </section>

            <section className="sales-section">
              <h2>Visibility</h2>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={draft.includeInShop}
                  onChange={(e) => update('includeInShop', e.target.checked)}
                />
                Include in Sales shop when this change is published
              </label>
              <p>
                Your Public profile has its own selection. Publishing this sales
                page does not change that profile. Sales shop includes only the
                sales pages you select for it.
              </p>
            </section>
            <section className="sales-section">
              <h2>Domain connection</h2>
              {!remote.data.observation.available && (
                <p role="status">{remote.data.observation.reason}</p>
              )}
              <div className="sales-toolbar">
                <Button asChild variant="outline" size="sm">
                  <Link to={`/sales/listings/${id}/setup`}>
                    Website connection
                  </Link>
                </Button>
                {remote.data.published && (
                  <Button asChild variant="outline" size="sm">
                    <Link to={`/sales/listings/${id}/setup?view=for-sale`}>
                      For-sale DNS
                    </Link>
                  </Button>
                )}
                {supportsPortfolioReadiness() && (
                  <Button asChild variant="outline" size="sm">
                    <a
                      href={
                        '/account/readiness/' +
                        encodeURIComponent(draft.domain) +
                        '?goal=sale&preview=1'
                      }
                    >
                      Preview as a buyer’s assistant
                    </a>
                  </Button>
                )}
              </div>
            </section>
            {remote.data.published && (
              <section className="sales-section">
                <h2>Manage publication</h2>
                {remote.data.hasPreviousPublication && (
                  <button
                    type="button"
                    disabled={
                      dirty ||
                      !remote.data.hasPreviousPublication ||
                      action.busy
                    }
                    title={
                      dirty
                        ? 'Save your current draft first.'
                        : !remote.data.hasPreviousPublication
                          ? 'There is no earlier public revision yet.'
                          : ''
                    }
                    onClick={() =>
                      void action.run(async () => {
                        const previous = await salesRequest<{
                          draft: SaleDraft;
                          destinationNeedsReview: boolean;
                        }>(`/listings/${id}/previous`);
                        setDraft(previous.draft);
                        setCategoryText(previous.draft.categories.join(', '));
                        action.setNotice(
                          previous.destinationNeedsReview
                            ? 'Previous terms copied into the private form. Select the matching provider destination before saving and reviewing.'
                            : 'Previous terms copied into the private form. Save and review before publishing. Availability is unchanged.',
                        );
                      })
                    }
                  >
                    Copy previous public terms to draft
                  </button>
                )}
                <div className="sales-toolbar">
                  <button
                    type="button"
                    disabled={action.busy}
                    onClick={() =>
                      void action.run(async () => {
                        await salesRequest(`/listings/${id}/pause`, 'POST', {
                          revision: remote.data!.operationalRevision,
                        });
                        await remote.reload();
                        action.setNotice('Sales controls paused.');
                      })
                    }
                  >
                    Pause sales page
                  </button>
                  <button
                    type="button"
                    disabled={action.busy}
                    onClick={() => {
                      if (
                        !window.confirm(
                          'Unpublish this page? Its public URL will stop accepting inquiries. Your private draft is retained and can be reviewed and published again.',
                        )
                      )
                        return;
                      void action.run(async () => {
                        await salesRequest(
                          `/listings/${id}/unpublish`,
                          'POST',
                          { revision },
                        );
                        const latest = await salesRequest<SalesListingDetail>(
                          `/listings/${id}`,
                        );
                        editor.saved(latest.draft, latest.revision);
                        await remote.reload();
                        action.setNotice(
                          'Public sales page removed. Private draft retained. Review changes to publish again.',
                        );
                      });
                    }}
                  >
                    Unpublish
                  </button>
                </div>
              </section>
            )}
            <PublicPageJourney domain={draft.domain} />
          </form>
          <aside className={tab === 'settings' ? 'hide-mobile' : ''}>
            <h2>Buyer preview</h2>

            {preview ? (
              <iframe
                title="Buyer sales page preview"
                className="sales-preview"
                sandbox="allow-same-origin"
                referrerPolicy="no-referrer"
                srcDoc={preview}
                onLoad={({ currentTarget }) => {
                  const doc = currentTarget.contentDocument;
                  doc?.addEventListener('click', (event) => {
                    const link = (event.target as Element).closest('a[href]');
                    if (link && !link.getAttribute('href')?.startsWith('#'))
                      event.preventDefault();
                  });
                }}
              />
            ) : (
              <>
                <div className="sales-page-copy" aria-label="Page copy preview">
                  <h3>{draft.displayName.trim() || draft.domain}</h3>
                  {draft.description.trim() && <p>{draft.description}</p>}
                  {draft.sellerDisplayName.trim() && (
                    <p>Contact {draft.sellerDisplayName}</p>
                  )}
                </div>
                <p>
                  Check the sales terms and page fields to preview the full
                  page.
                </p>
                <a
                  className="link"
                  href={hostPath(
                    `/sales/listings/${id}/preview?revision=${revision}`,
                  )}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open saved preview
                </a>
              </>
            )}
          </aside>
        </div>
      )}
    </SalesShell>
  );
}

function draftFieldLabel(key: string) {
  return (
    (
      {
        displayName: 'Display capitalization',
        publicPriceSource: 'Public price source',
        description: 'Description',
        sellerDisplayName: 'Seller display name',
        allowQuestions: 'Allow questions',
        destinationId: 'Provider destination',
        shopSelected: 'Include in Sales shop',
      } as Record<string, string>
    )[key] ??
    key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())
  );
}
function draftFieldValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'Not set';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value))
    return value.map(draftFieldValue).join(', ') || 'None';
  if (typeof value === 'object')
    return Object.entries(value)
      .map(([k, v]) => `${draftFieldLabel(k)}: ${draftFieldValue(v)}`)
      .join(' · ');
  return String(value);
}
