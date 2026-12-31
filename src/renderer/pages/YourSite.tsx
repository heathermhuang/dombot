import { FeaturedDomains } from '../components/owner-site/FeaturedDomains';
import { Button } from '../components/ui/button';
import { ProfileChanges } from '../components/owner-site/ProfileChanges';
import { PortfolioDomainPanel } from '../components/owner-site/PortfolioDomainPanel';
import {
  PortfolioAddressProvider,
  PortfolioAddressPanel,
  usePortfolioAddress,
} from '../components/owner-site/PortfolioAddress';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import DomainWorkspace from './DomainWorkspace';
import Domains from './Domains';
import {
  loadSite,
  siteEditor,
  useSiteEditor,
  type SiteState,
} from '../lib/owner-site-client';
import { publicationRequest } from '../lib/publication-client';
import { hostPath } from '../lib/platform';
import {
  convertOwnerSite,
  emptyOwnerSite,
  isOwnerSite,
  editableOwnerSiteSchema,
  selectedSite,
  previewOwnerSite,
  type PublishedOwnerSite,
} from '../../shared/owner-site';
import { siteChanges } from '../../shared/owner-site-review';
import { SitePreview } from '../components/owner-site/SitePreview';
import { ProfileEditor } from '../components/owner-site/ProfileEditor';
import { SectionsEditor } from '../components/owner-site/SectionsEditor';
import './your-site.css';
import { PresenceInspector } from '../components/owner-site/PresenceInspector';
import {
  issueFocusTarget,
  focusIssueField,
} from '../lib/owner-site-validation-focus';
import {
  PublishingWorkspace,
  prepareFullProfileReview,
} from '../components/owner-site/PublishingWorkspace';

async function loadLinkedReview() {
  await siteEditor.refreshReview();
  const saved = siteEditor.getSnapshot().state!;
  if (
    !saved.compositeEnabled ||
    saved.draft.version !== 3 ||
    !selectedSite(saved.draft).salesLinks.length
  )
    return null;
  try {
    if (sessionStorage.getItem('publishing-pending-receipt')) return null;
  } catch {
    // The recovery token is required before committing a linked publication.
  }
  return prepareFullProfileReview(saved);
}

function YourSiteContent({ inventory = false }: { inventory?: boolean }) {
  const location = useLocation();
  const [state, setState] = useState<SiteState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const reload = () => {
    setError('');
    void loadSite()
      .then(setState)
      .catch((e) => setError(e.message));
  };
  useEffect(() => {
    reload();
  }, []);
  if (inventory && error && !state)
    return (
      <>
        <div className="pf-alert" role="alert">
          Public-site information is unavailable. Your private domains remain
          available. <button onClick={reload}>Retry site information</button>
        </div>
        <Domains />
      </>
    );
  if (!state)
    return (
      <section className="os-editor">
        <h1>{inventory ? 'Your portfolio' : 'Public profile'}</h1>
        <p role={error ? 'alert' : 'status'}>{error || 'Loading…'}</p>
        {error && <button onClick={reload}>Try again</button>}
      </section>
    );
  if (inventory)
    return (
      <>
        <PresenceInspector />
        {isOwnerSite(state.draft) ? (
          <Domains />
        ) : (
          <DomainWorkspace area="domains" />
        )}
      </>
    );
  if (!state.enabled && !isOwnerSite(state.draft))
    return (
      <>
        <DomainWorkspace area="page" />
        <details className="profile-address-settings">
          <summary>Address and domain settings</summary>
          <PresenceInspector />
          <PortfolioAddressPanel />
          <PortfolioDomainPanel />
        </details>
      </>
    );
  if (state.revision && !isOwnerSite(state.draft)) {
    if (new URLSearchParams(location.search).has('legacy'))
      return (
        <>
          <DomainWorkspace area="page" />
          <details className="profile-address-settings">
            <summary>Address and domain settings</summary>
            <PresenceInspector />
            <PortfolioAddressPanel />
            <PortfolioDomainPanel />
          </details>
        </>
      );
    let preview: PublishedOwnerSite | null = null;
    let conversionError = '';
    try {
      const converted = convertOwnerSite(state.draft);
      preview = previewOwnerSite(converted);
    } catch (e) {
      conversionError = (e as Error).message;
    }
    return (
      <section className="os-editor">
        <h1>Update your public profile</h1>
        <p>
          Your live page stays as it is until you review and publish. The update
          preserves your selected names, descriptions, email, prices and
          previously owned assertions. Your existing selection remains in the
          optional catalogue.
        </p>
        <p>Preview this draft conversion before saving it.</p>
        {conversionError ? (
          <p role="alert">{conversionError}</p>
        ) : (
          preview && (
            <SitePreview site={preview} title="Site conversion preview" />
          )
        )}
        <div className="os-actions">
          <button
            disabled={busy || !!conversionError}
            onClick={() => {
              setBusy(true);
              setError('');
              void publicationRequest('/site/convert', 'POST', {
                revision: state.revision,
              })
                .then(() => {
                  reload();
                })
                .catch((e) => setError(e.message))
                .finally(() => setBusy(false));
            }}
          >
            Save updated draft
          </button>
          <Link to="/public-page?legacy=1">
            Continue with existing page editor
          </Link>
        </div>
        {error && <p role="alert">{error}</p>}
      </section>
    );
  }
  if (!state.revision && state.enabled)
    return <CreateSite onCreated={reload} />;
  return <SiteAuthor />;
}
function CreateSite({ onCreated }: { onCreated: () => void }) {
  const { state: addressState } = usePortfolioAddress();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <section className="os-editor">
      <h1>Create your public profile</h1>
      <p>
        Introduce yourself without making your portfolio public. Start with a
        name; add collections, projects or an optional website address in
        Settings.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError('');
          const draft = emptyOwnerSite();
          draft.handle =
            addressState?.address?.handle ??
            `profile-${crypto.randomUUID().slice(0, 8)}`;
          draft.profile.name = name;
          void publicationRequest('/site', 'PUT', { draft, revision: null })
            .then(onCreated)
            .catch((e) => setError(e.message))
            .finally(() => setBusy(false));
        }}
      >
        <div className="os-fields">
          <label>
            Display name
            <input
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        </div>
        <button disabled={busy}>Create private draft</button>
      </form>
      <p>
        Nothing is published by creating a draft. Your inventory remains
        private.
      </p>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
const profileSections = {
  profile: 'Profile details',
  collections: 'Collections',
  domains: 'Featured domains',
  settings: 'Web address',
} as const;
function SiteAuthor() {
  const { state: addressState } = usePortfolioAddress();
  const publicLink = (handle: string) =>
    addressState?.address?.url ?? hostPath(`/p/${handle}`);
  const { state, draft, status, error } = useSiteEditor();
  const [params, setParams] = useSearchParams();
  const requestedView = params.get('view');
  const view =
    requestedView === 'preview' ||
    requestedView === 'review' ||
    requestedView === 'destinations'
      ? requestedView
      : 'edit';
  const requestedSection = params.get('section');
  const section = ['profile', 'collections', 'domains', 'settings'].includes(
    requestedSection ?? '',
  )
    ? requestedSection!
    : 'profile';
  const setView = (value: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('view', value);
      return next;
    });
  const setSection = (value: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('section', value);
      next.delete('record');
      return next;
    });
  const [focusRequest, setFocusRequest] = useState<ReturnType<
    typeof issueFocusTarget
  > | null>(null);
  const editorRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focusRequest || view !== 'edit' || section !== focusRequest.section)
      return;
    const root = editorRef.current;
    if (!root) return;
    const focus = () => {
      if (!focusIssueField(root, focusRequest.field)) return false;
      setFocusRequest(null);
      return true;
    };
    if (focus()) return;
    // Domain pagination/filter state may commit after the URL-selected section.
    // Observe that commit instead of guessing when a frame will contain it.
    const observer = new MutationObserver(() => {
      if (focus()) observer.disconnect();
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
    });
    return () => observer.disconnect();
  }, [focusRequest, view, section]);
  const [linkedReview, setLinkedReview] = useState<Awaited<
    ReturnType<typeof prepareFullProfileReview>
  > | null>(null);
  const initialReview = useRef(requestedView === 'review');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(requestedView === 'review');
  const [receipt, setReceipt] = useState('');
  const [removalNotice, setRemovalNotice] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setActionError('');
    setRemovalNotice('');
    try {
      await action();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    let active = true;
    void siteEditor
      .load()
      .then(async () => {
        if (!active || !initialReview.current) return;
        const prepared = await loadLinkedReview();
        if (active) setLinkedReview(prepared);
      })
      .catch((e) => {
        if (active) setActionError((e as Error).message);
      })
      .finally(() => {
        if (active && initialReview.current) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    const before = (e: BeforeUnloadEvent) => {
      if (siteEditor.isDirty()) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', before);
    return () => window.removeEventListener('beforeunload', before);
  }, []);
  const projection = useMemo(() => {
    if (!draft) return { site: null, error: '' };
    if (!editableOwnerSiteSchema.safeParse(draft).success)
      return { site: null, error: '' };
    try {
      return { site: previewOwnerSite(draft), error: '' };
    } catch (e) {
      return { site: null, error: (e as Error).message };
    }
  }, [draft]);
  const changes = useMemo(() => {
    if (!draft || !state || !projection.site) return [];
    return siteChanges(draft, state.publishedSnapshot);
  }, [draft, state, projection]);
  if (!draft || !state)
    return (
      <section className="os-editor">
        <h1>Public profile</h1>
        <p role={error ? 'alert' : 'status'}>
          {error || 'Loading your public profile…'}
        </p>
        {error && (
          <button onClick={() => void siteEditor.load().catch(() => {})}>
            Try again
          </button>
        )}
      </section>
    );
  if (view === 'destinations')
    return (
      <section className="os-editor">
        <Link to="?view=edit&section=domains">← Featured domains</Link>
        <PublishingWorkspace draft={draft} state={state} />
      </section>
    );
  const issues = editableOwnerSiteSchema.safeParse(draft);
  const update = (value: typeof draft) => {
    setReceipt('');
    siteEditor.update(value);
  };
  const verificationGroups =
    view === 'review' && projection.site
      ? Object.entries(
          state.review
            .filter(
              (r) =>
                projection.site!.domainPresentations.some(
                  (d) => d.domain === r.domain && d.ownership === 'current',
                ) && r.ownership !== 'owned',
            )
            .reduce<Record<string, string[]>>((groups, r) => {
              const key = `${r.accountLabels.join(', ') || 'Imported or unmatched'} · ${r.ownership}`;
              (groups[key] ??= []).push(r.domain);
              return groups;
            }, {}),
        )
      : [];
  const live = state.publishedSnapshot;

  return (
    <section className="os-editor" ref={editorRef}>
      <header className="os-workspace-head">
        <div>
          <h1>Public profile</h1>
          <p role="status">
            {draft.profile.name} ·{' '}
            {status === 'saved'
              ? 'Draft saved'
              : status === 'saving'
                ? 'Saving draft…'
                : status === 'unsaved'
                  ? 'Unsaved changes'
                  : status === 'error'
                    ? 'Draft needs attention'
                    : 'Loading…'}{' '}
            · {live ? 'Published' : 'Not published'}
          </p>
        </div>
        <nav className="os-workspace-actions" aria-label="Site editor">
          {view !== 'edit' && (
            <Button size="sm" variant="outline" onClick={() => setView('edit')}>
              Back to editing
            </Button>
          )}
          {view === 'edit' && status !== 'saved' && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void run(() => siteEditor.flush())}
              disabled={busy || !state.enabled || status === 'saving'}
            >
              Save draft
            </Button>
          )}
          {view !== 'preview' &&
            !(
              view === 'review' &&
              linkedReview?.revision === state.revision &&
              linkedReview != null
            ) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setView('preview')}
              >
                Preview draft
              </Button>
            )}
          {view !== 'review' && (
            <Button
              size="sm"
              disabled={busy || !state.enabled || !projection.site}
              onClick={() =>
                void run(async () => {
                  await siteEditor.flush();
                  setLinkedReview(await loadLinkedReview());
                  setView('review');
                })
              }
            >
              Review changes
            </Button>
          )}
          {!live && (
            <span className="small">
              Draft address: {publicLink(draft.handle)}
            </span>
          )}
          {live && (
            <a href={publicLink(live.handle)} target="_blank" rel="noreferrer">
              View published profile ↗
            </a>
          )}
        </nav>
      </header>
      {view === 'edit' && (
        <nav className="os-section-nav" aria-label="Publishing workspace">
          <div className="os-section-links">
            {Object.entries(profileSections).map(([id, label]) => (
              <Button
                key={id}
                size="sm"
                variant={section === id ? 'secondary' : 'ghost'}
                aria-pressed={section === id}
                onClick={() => setSection(id)}
              >
                {label}
              </Button>
            ))}
          </div>
          <label className="os-section-picker">
            Edit section
            <select
              value={section}
              onChange={(e) => setSection(e.target.value)}
            >
              {Object.entries(profileSections).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </nav>
      )}
      {!state.enabled && (
        <p role="status">
          Site editing is disabled for this account. Your published site remains
          available. You can export a private backup or unpublish.
        </p>
      )}
      {(error || actionError) && (
        <div role="alert" className="os-alert">
          <p>{actionError || error}</p>
          <button
            disabled={busy}
            onClick={() => void run(() => siteEditor.flush())}
          >
            Retry save
          </button>
          <button onClick={() => setConfirmReload(true)}>
            Discard edits and reload…
          </button>
        </div>
      )}
      {confirmReload && (
        <div role="alert">
          <p>Discard local edits and load the saved draft?</p>
          <button
            onClick={() =>
              void run(async () => {
                await siteEditor.discardAndReload();
                setConfirmReload(false);
              })
            }
          >
            Discard and reload
          </button>
          <button onClick={() => setConfirmReload(false)}>Keep editing</button>
        </div>
      )}
      {!issues.success && (
        <p role="alert">
          {issues.error.issues.length}{' '}
          {issues.error.issues.length === 1 ? 'field needs' : 'fields need'}{' '}
          attention. Choose an issue to open its section.
        </p>
      )}
      {!issues.success && (
        <ul>
          {issues.error.issues.map((issue, i) => (
            <li key={i}>
              <button
                type="button"
                className="underline"
                onClick={() => {
                  const target = issueFocusTarget(issue.path);
                  setFocusRequest(target);
                  setParams((previous) => {
                    const next = new URLSearchParams(previous);
                    next.set('view', 'edit');
                    next.set('section', target.section);
                    if (target.field.startsWith('catalogue'))
                      next.set('destination', 'catalogue');
                    const domainIndex = target.field.match(
                      /^domainPresentations\.(\d+)/,
                    )?.[1];
                    if (
                      domainIndex !== undefined &&
                      draft.domainPresentations[Number(domainIndex)]
                    )
                      next.set(
                        'record',
                        draft.domainPresentations[Number(domainIndex)].domain,
                      );
                    else next.delete('record');
                    return next;
                  });
                }}
              >
                {issue.path
                  .map((part) =>
                    typeof part === 'number'
                      ? part + 1
                      : ((
                          {
                            profile: 'Profile',
                            domainPresentations: 'Domain details',
                            projects: 'Projects',
                            collections: 'Collections',
                            url: 'HTTPS link',
                            name: 'Display name',
                            title: 'Title',
                            intro: 'Introduction',
                            contactEmail: 'Public contact email',
                            interests: 'Investment interests',
                            opportunities: 'Conversations welcome',
                            links: 'Profile links',
                            headline: 'Headline',
                            slug: 'Collection link',
                            askingPrice: 'Asking price',
                            currency: 'Currency',
                          } as Record<string, string>
                        )[String(part)] ?? String(part)),
                  )
                  .join(' → ')}
                : {issue.message}
              </button>
            </li>
          ))}
        </ul>
      )}
      {projection.error && <p role="alert">{projection.error}</p>}
      {removalNotice && <p role="status">{removalNotice}</p>}
      {receipt && live && (
        <p role="status">
          Published {receipt}.{' '}
          <a href={publicLink(live.handle)} target="_blank" rel="noreferrer">
            View your public profile ↗
          </a>
        </p>
      )}
      {view === 'edit' && section === 'settings' && (
        <section data-field="settings" tabIndex={-1}>
          <PortfolioAddressPanel />
          <PortfolioDomainPanel />
          {state.v3Enabled && draft.version === 2 && (
            <section>
              <h2>Use linked domain pages</h2>
              <p>
                Conversion keeps selected and excluded draft sections, prices,
                contact fields and order. It creates no Sales links and does not
                publish.
              </p>
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await siteEditor.flush();
                    await publicationRequest('/site/convert-v3', 'POST', {
                      revision: siteEditor.getSnapshot().state!.revision,
                    });
                    await siteEditor.discardAndReload();
                  })
                }
              >
                Update private draft
              </button>
            </section>
          )}
        </section>
      )}
      {view === 'edit' && section !== 'settings' && (
        <fieldset disabled={!state.enabled || busy}>
          {section === 'profile' ? (
            <ProfileEditor
              draft={draft}
              lockedHandle={!!state.revision}
              showAddress={false}
              onChange={update}
            />
          ) : section === 'domains' ? (
            <FeaturedDomains
              draft={draft}
              live={live}
              review={state.review}
              onChange={update}
              focusField={focusRequest?.field}
            />
          ) : (
            <SectionsEditor draft={draft} onChange={update} />
          )}
        </fieldset>
      )}
      {view === 'preview' && (
        <section>
          <h2>Private preview</h2>

          {projection.site ? (
            <SitePreview site={projection.site} />
          ) : (
            <p>Resolve the selected content above to preview.</p>
          )}
        </section>
      )}
      {view === 'review' && verificationGroups.length > 0 && (
        <section aria-label="Ownership checks">
          <h2>Ownership needs attention</h2>
          {verificationGroups.map(([reason, names]) => (
            <div key={reason}>
              <p>
                {reason} · {names.length}
              </p>
              <p>{names.join(', ')}</p>
              <Link to="/">Open inventory</Link>
            </div>
          ))}
        </section>
      )}
      {view === 'review' && (
        <section>
          <h2>Review profile changes</h2>

          {!(
            projection.site?.version === 3 &&
            projection.site.salesLinks.length &&
            linkedReview?.revision === state.revision
          ) && <ProfileChanges changes={changes} />}
          {projection.site?.version === 3 &&
          projection.site.salesLinks.length ? (
            busy ? (
              <p role="status">Preparing review…</p>
            ) : (
              <PublishingWorkspace
                key={linkedReview?.manifest.id ?? state.revision}
                draft={draft}
                state={state}
                prepared={
                  linkedReview?.revision === state.revision
                    ? linkedReview
                    : null
                }
                fullPage
              />
            )
          ) : (
            <button
              className="os-primary"
              disabled={
                busy || !projection.site || !issues.success || !state.enabled
              }
              onClick={() =>
                void run(async () => {
                  await siteEditor.publish();
                  setReceipt(new Date().toLocaleString());
                })
              }
            >
              Publish changes
            </button>
          )}
        </section>
      )}
      <footer className="os-footer">
        <Link to="/settings?tab=import-export">Back up your portfolio…</Link>
        {live && (
          <button onClick={() => setConfirmRemove(true)}>Unpublish…</button>
        )}
        {confirmRemove && (
          <div>
            <p>Remove the public profile? Your private draft is kept.</p>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await siteEditor.unpublish();
                  setConfirmRemove(false);
                  setReceipt('');
                  setRemovalNotice(
                    'Public profile removed. Your unfinished edits are kept.',
                  );
                })
              }
            >
              Unpublish profile
            </button>
            <button onClick={() => setConfirmRemove(false)}>
              Keep published
            </button>
          </div>
        )}
      </footer>
    </section>
  );
}

export default function YourSite(props: { inventory?: boolean }) {
  return (
    <PortfolioAddressProvider>
      <YourSiteContent {...props} />
    </PortfolioAddressProvider>
  );
}
