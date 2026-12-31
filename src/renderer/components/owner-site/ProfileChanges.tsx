import { useMemo, useState } from 'react';
import type { siteChanges } from '../../../shared/owner-site-review';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

type Change = ReturnType<typeof siteChanges>[number];
function operation(c: Change) {
  return !c.after ? 'Removed' : !c.before ? 'Added' : 'Updated';
}

// List membership is easier to review one name at a time. Keep position changes
// visible, including a reorder that adds or removes no names.
function reviewRows(changes: Change[]) {
  const result: Change[] = [];
  const domainChanges = new Set(
    changes
      .filter((c) => c.key.startsWith('Domain: '))
      .map((c) => c.key.slice(8)),
  );
  const membership = new Map<string, { before: string; after: string }>();

  for (const change of changes) {
    if (
      !['Catalogue selection', 'Collection order', 'Project order'].includes(
        change.key,
      )
    ) {
      result.push(change);
      continue;
    }
    const before = change.before.split('\n').filter(Boolean),
      after = change.after.split('\n').filter(Boolean);
    const previous = new Map(before.map((name, i) => [name, i + 1])),
      next = new Map(after.map((name, i) => [name, i + 1]));
    // Repeated labels cannot unambiguously identify the same entry.
    if (previous.size !== before.length || next.size !== after.length) {
      result.push(change);
      continue;
    }
    for (const name of new Set([...before, ...after])) {
      if (previous.get(name) === next.get(name)) continue;
      const from = previous.has(name) ? 'Position ' + previous.get(name) : '',
        to = next.has(name) ? 'Position ' + next.get(name) : '';
      if (change.key === 'Catalogue selection' && domainChanges.has(name)) {
        membership.set(name, { before: from, after: to });
        continue;
      }
      result.push({
        key: change.key + ':' + name,
        label: change.label + ' · ' + name,
        before: from,
        after: to,
      });
    }
  }
  return result
    .map((c) => {
      const pos = c.key.startsWith('Domain: ')
        ? membership.get(c.key.slice(8))
        : undefined;
      if (!pos) return c;
      return {
        ...c,
        before: [c.before, pos.before && 'Catalogue · ' + pos.before]
          .filter(Boolean)
          .join('\n'),
        after: [c.after, pos.after && 'Catalogue · ' + pos.after]
          .filter(Boolean)
          .join('\n'),
      };
    })
    .sort(
      (a, b) =>
        Number(b.key.startsWith('Domain: ')) -
          Number(a.key.startsWith('Domain: ')) ||
        Number(!b.after) - Number(!a.after),
    );
}
export function ProfileChanges({ changes }: { changes: Change[] }) {
  const [q, setQ] = useState(''),
    [filter, setFilter] = useState('All'),
    [page, setPage] = useState(0);
  const rows = useMemo(() => reviewRows(changes), [changes]);
  const domains = changes.filter((c) => c.key.startsWith('Domain: '));
  const summary = ['Removed', 'Added', 'Updated'].flatMap((kind) => {
    const count = domains.filter((c) => operation(c) === kind).length;
    return count ? [count + ' ' + kind.toLowerCase()] : [];
  });
  const matched = rows.filter(
    (c) =>
      (filter === 'All' || operation(c) === filter) &&
      [c.label, c.before, c.after].some((v) =>
        v.toLowerCase().includes(q.trim().toLowerCase()),
      ),
  );
  const size = 6,
    current = Math.min(page, Math.max(0, Math.ceil(matched.length / size) - 1));
  if (!changes.length) return <p>No public changes.</p>;
  return (
    <section
      aria-label="Publication changes"
      className="profile-changes space-y-2"
    >
      {summary.length > 0 && (
        <p className="font-semibold">Domains · {summary.join(' · ')}</p>
      )}
      {(rows.length > size || q || filter !== 'All') && (
        <div className="flex flex-wrap items-end gap-2">
          <label>
            Find a change
            <Input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(0);
              }}
            />
          </label>
          <label>
            Change type
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(0);
              }}
            >
              {['All', 'Removed', 'Added', 'Updated'].map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      <ul
        className="divide-y rounded-md border bg-card"
        aria-label="Changed public values"
      >
        {matched.slice(current * size, (current + 1) * size).map((c) => (
          <li key={c.key} className="p-3">
            <div className="flex flex-wrap items-baseline gap-2">
              <strong>{c.label.replace(/^Domain: /, '')}</strong>
              <span className="text-xs text-muted-foreground">
                {operation(c)}
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {c.before && (
                <div>
                  <small>Currently public</small>
                  <p className="whitespace-pre-wrap break-words">{c.before}</p>
                </div>
              )}
              {c.after && (
                <div>
                  <small>After publication</small>
                  <p className="whitespace-pre-wrap break-words">{c.after}</p>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
      {!matched.length && <p>No matching changes.</p>}
      {matched.length > size && (
        <div className="flex flex-wrap items-center gap-2">
          <span>
            {current * size + 1}–
            {Math.min((current + 1) * size, matched.length)} of {matched.length}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            Previous changes
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={(current + 1) * size >= matched.length}
            onClick={() => setPage(current + 1)}
          >
            Next changes
          </Button>
        </div>
      )}
    </section>
  );
}
