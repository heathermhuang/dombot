import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { useAppStore } from '../../store/app';
import { livePortfolioInventory } from '../../../shared/portfolio-inventory';
import { toAscii } from '../../../shared/domain-name';
import {
  isOwnerSite,
  type AnyPublished,
  type OwnerSiteDraft,
} from '../../../shared/owner-site';
import type { ReconciledListing } from '../../../shared/publication';
import {
  changeMembership,
  withDestinationMembers,
  setDestinationVisible,
  profileDestinations,
  draftWithProfileRecord,
} from '../../../shared/profile-destinations';
import { DomainDetails, HistoricalDomain } from './ProfileDomainDetails';

function publishedPlaces(live: AnyPublished | null) {
  const places = new Map<string, { key: string; label: string }[]>();
  if (!live) return places;
  if (!isOwnerSite(live)) {
    for (const r of live.listings)
      places.set(r.domain, [{ key: 'catalogue', label: 'Public portfolio' }]);
    return places;
  }
  const names = new Map(live.domainPresentations.map((d) => [d.id, d.domain]));
  for (const place of profileDestinations(live))
    for (const id of place.ids) {
      const name = names.get(id);
      if (!name || !place.visible) continue;
      const existing = places.get(name) ?? [];
      existing.push(place);
      places.set(name, existing);
    }
  return places;
}
export function FeaturedDomains({
  draft,
  live,
  review,
  onChange,
  focusField,
}: {
  draft: OwnerSiteDraft;
  live: AnyPublished | null;
  review: ReconciledListing[];
  onChange: (next: OwnerSiteDraft) => void;
  focusField?: string;
}) {
  const [params, setParams] = useSearchParams();
  const mode = params.get('record');
  const destination = params.get('destination') || 'catalogue';
  const [filter, setFilter] = useState('all'),
    [q, setQ] = useState(''),
    [page, setPage] = useState(0);
  const holdings = useAppStore((s) => s.portfolio),
    imports = useAppStore((s) => s.importedDomains);
  const places = useMemo(() => profileDestinations(draft), [draft]);
  const target = places.find((p) => p.key === destination) ?? places[0];
  const records = useMemo(
    () => new Map(draft.domainPresentations.map((d) => [d.domain, d])),
    [draft.domainPresentations],
  );
  const published = useMemo(() => publishedPlaces(live), [live]);
  const selected = useMemo(() => new Set(target.ids), [target]);
  const names = useMemo(
    () =>
      [
        ...new Set([
          ...livePortfolioInventory(holdings, imports).live.map((d) =>
            toAscii(d.domainName),
          ),
          ...review.map((d) => d.domain),
          ...records.keys(),
          ...published.keys(),
        ]),
      ].sort(),
    [holdings, imports, review, records, published],
  );
  const matches = names.filter((name) => {
    if (!name.includes(q.trim().toLowerCase())) return false;
    const chosen = selected.has(records.get(name)?.id ?? ''),
      before = (published.get(name) ?? []).some((p) => p.key === target.key);
    return (
      filter === 'all' ||
      (filter === 'selected' ? chosen : before !== (chosen && target.visible))
    );
  });
  const ranks = new Map(target.ids.map((id, i) => [id, i]));
  if (filter === 'selected')
    matches.sort(
      (a, b) => ranks.get(records.get(a)!.id)! - ranks.get(records.get(b)!.id)!,
    );
  function moveDomain(id: string, direction: number) {
    const ids = [...target.ids],
      at = ids.indexOf(id),
      next = at + direction;
    if (at < 0 || next < 0 || next >= ids.length) return;
    [ids[at], ids[next]] = [ids[next], ids[at]];
    onChange(withDestinationMembers(draft, target.key, ids));
  }
  const size = 10,
    current = Math.min(page, Math.max(0, Math.ceil(matches.length / size) - 1));
  function go(record: string | null) {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (record) next.set('record', record);
      else next.delete('record');
      return next;
    });
  }
  const fieldIndex = focusField?.match(/^domainPresentations\.(\d+)/)?.[1];
  const recordDraft = useMemo(
    () =>
      mode && mode !== 'new-history' && names.includes(mode)
        ? draftWithProfileRecord(draft, mode, live)
        : draft,
    [mode, names, draft, live],
  );
  const active =
    fieldIndex !== undefined
      ? draft.domainPresentations[Number(fieldIndex)]
      : recordDraft.domainPresentations.find((p) => p.domain === mode);
  const lastRecord = useRef(mode),
    list = useRef<HTMLElement>(null),
    back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const previous = lastRecord.current;
    lastRecord.current = mode;
    if (mode && mode !== previous) back.current?.focus();
    if (previous && !mode) {
      const row = list.current?.querySelector<HTMLButtonElement>(
        `[data-record="${CSS.escape(previous)}"]`,
      );
      (row ?? list.current)?.focus();
    }
  }, [mode]);
  if (active || mode === 'new-history')
    return (
      <>
        <Button ref={back} variant="ghost" size="sm" onClick={() => go(null)}>
          ← Featured domains
        </Button>
        {active ? (
          <DomainDetails
            key={active.id}
            draft={recordDraft}
            onChange={onChange}
            d={active}
            focusField={focusField}
          />
        ) : (
          <HistoricalDomain draft={draft} onChange={onChange} onAdded={go} />
        )}
      </>
    );
  return (
    <section
      ref={list}
      className="profile-domain-worklist"
      data-field="domainPresentations"
      tabIndex={-1}
    >
      <div className="profile-tools" data-field="catalogue" tabIndex={-1}>
        <label>
          Profile section
          <select
            aria-label="Profile section"
            value={target.key}
            onChange={(e) => {
              const key = e.target.value;
              setParams((previous) => {
                const next = new URLSearchParams(previous);
                next.set('destination', key);
                return next;
              });
              setPage(0);
            }}
          >
            {places.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="os-check">
          <input
            type="checkbox"
            data-field={
              target.key === 'catalogue' ? 'catalogue.enabled' : undefined
            }
            checked={target.visible}
            onChange={(e) =>
              onChange(
                setDestinationVisible(draft, target.key, e.target.checked),
              )
            }
          />
          Show on profile
        </label>
      </div>
      <div className="profile-filters">
        <label>
          <span className="sr-only">Find a domain</span>
          <Input
            placeholder="Find a domain…"
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
          />
        </label>
        <label>
          <span className="sr-only">Show domains</span>
          <select
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(0);
            }}
          >
            <option value="all">All holdings</option>
            <option value="selected">Selected in draft</option>
            <option value="changes">Pending changes</option>
          </select>
        </label>
      </div>
      <div className="mt-3 divide-y rounded-md border bg-card">
        {matches.slice(current * size, (current + 1) * size).map((name) => {
          const entry = records.get(name),
            chosen = !!entry && selected.has(entry.id),
            liveLocations = published.get(name) ?? [],
            before = liveLocations.some((p) => p.key === target.key);
          const after = chosen && target.visible;
          const status =
            before === after
              ? chosen && !target.visible
                ? 'In hidden section'
                : ''
              : after
                ? 'Will be added'
                : 'Will be removed';
          const action = chosen
            ? 'Remove'
            : before && target.visible && !entry
              ? 'Keep'
              : 'Add';
          return (
            <div
              key={name}
              className="flex items-center justify-between gap-2 px-3 py-2"
            >
              <div className="min-w-0">
                <button
                  data-record={name}
                  className="profile-record-name"
                  type="button"
                  onClick={() => go(name)}
                >
                  {name}
                </button>
                <p className="text-xs text-muted-foreground">
                  Public now ·{' '}
                  {liveLocations.map((p) => p.label).join(', ') ||
                    'Not on profile'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 text-right">
                <span className="text-xs">{status}</span>
                {filter === 'selected' && entry && target.ids.length > 1 && (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={'Move ' + name + ' up'}
                      disabled={ranks.get(entry.id) === 0}
                      onClick={() => moveDomain(entry.id, -1)}
                    >
                      ↑
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={'Move ' + name + ' down'}
                      disabled={ranks.get(entry.id) === target.ids.length - 1}
                      onClick={() => moveDomain(entry.id, 1)}
                    >
                      ↓
                    </Button>
                  </>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={
                    action +
                    ' ' +
                    name +
                    (chosen ? ' from ' : action === 'Keep' ? ' in ' : ' to ') +
                    target.label
                  }
                  onClick={() =>
                    onChange(changeMembership(draft, target.key, name, live))
                  }
                >
                  {action}
                </Button>
              </div>
            </div>
          );
        })}
        {!matches.length && <p className="p-3">No domains match this view.</p>}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm">
          {matches.length ? current * size + 1 : 0}–
          {Math.min(matches.length, (current + 1) * size)} of {matches.length}
        </span>
        {matches.length > size && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!current}
              onClick={() => setPage(current - 1)}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={(current + 1) * size >= matches.length}
              onClick={() => setPage(current + 1)}
            >
              Next
            </Button>
          </div>
        )}
      </div>
      <Link className="block mt-4" to="?section=domains&view=destinations">
        Manage several publishing destinations
      </Link>
      <Button
        size="sm"
        variant="link"
        data-record="new-history"
        onClick={() => go('new-history')}
      >
        Add a previously owned domain
      </Button>
    </section>
  );
}
