import { useState } from 'react';
import { Button } from '../ui/button';
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover';
import {
  dnsStatus,
  websiteScore,
  websiteStatus,
  type PortfolioCheckRow,
} from '../../../shared/portfolio-checks';

export function PortfolioCheckCell({
  kind,
  domain,
  row,
  pending,
  failed,
  onRefresh,
}: {
  kind: 'website' | 'dns';
  domain: string;
  row?: PortfolioCheckRow;
  pending: boolean;
  failed: boolean;
  onRefresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  if (pending) return <span className="text-muted-foreground">Loading…</span>;
  if (failed)
    return (
      <Button
        size="xs"
        variant="ghost"
        onClick={onRefresh}
        title="Saved checks unavailable"
      >
        Retry
      </Button>
    );
  const website = kind === 'website';
  const observation = website ? row?.website : row?.dns;
  const checked = observation
    ? new Date(observation.checkedAt).toLocaleString()
    : null;
  const label = website ? websiteStatus(row) : dnsStatus(row);
  const score = website ? websiteScore(row) : null;
  const buttonClass =
    'inline-flex min-h-11 sm:min-h-8 items-center gap-1 whitespace-nowrap text-xs font-medium hover:underline ' +
    (!observation
      ? 'text-muted-foreground'
      : [
            'Needs attention',
            'Review record',
            'Invalid record',
            'No record',
          ].includes(label)
        ? 'text-amber-700 dark:text-amber-400'
        : label === 'Inconclusive'
          ? 'text-muted-foreground'
          : 'text-primary');
  async function check() {
    setOpen(true);
    setBusy(true);
    setError('');
    try {
      const response = await fetch(
        '/account/readiness/' + encodeURIComponent(domain),
        {
          method: 'POST',
          body: new URLSearchParams({
            goal: website ? 'website' : 'sale',
            action: website ? 'table-check' : 'table-dns',
          }),
          signal: AbortSignal.timeout(30000),
        },
      );
      if (!response.ok)
        throw Error(
          response.status === 429
            ? 'Too many checks. Try again in a few minutes.'
            : 'Could not complete the check. Try again.',
        );
      const saved = await response.json();
      if (!Number.isFinite(saved.checkedAt))
        throw Error('Could not read the saved check.');
      onRefresh();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Could not complete the check.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={buttonClass}
          aria-label={
            (website ? 'AI readiness' : 'For-sale DNS') +
            ' for ' +
            domain +
            ': ' +
            label +
            (score ? ' · ' + score : '')
          }
          onClick={(e) => {
            if (!observation && !error && !open) {
              e.preventDefault();
              void check();
            }
          }}
          disabled={busy}
          title={
            checked
              ? 'Last checked ' + checked
              : website
                ? 'Check public website readability'
                : 'Look up the public for-sale record'
          }
        >
          {busy
            ? 'Checking…'
            : observation
              ? score
                ? score + ' · ' + label
                : label
              : website
                ? 'Check website'
                : 'Check DNS'}
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="max-w-[calc(100vw-24px)] space-y-3 text-sm"
        align="end"
        collisionPadding={12}
      >
        <header>
          <p className="text-xs text-muted-foreground">
            {website ? 'AI readiness' : 'For-sale DNS'}
          </p>
          <strong className="break-all">{domain}</strong>
        </header>
        <p>
          {busy
            ? 'Checking public evidence…'
            : observation
              ? label
              : 'This domain has no saved check.'}
        </p>
        {score && <p>{score} website checks passed.</p>}
        {!website && observation && label === 'Review record' && (
          <p>The observed record needs review against this listing.</p>
        )}
        {!website && row?.dns?.outcome === 'invalid' && (
          <p>
            The TXT record at{' '}
            <code className="break-all">_for-sale.{domain}</code> could not be
            read as a for-sale listing. Compare it with the record in DNS setup.
          </p>
        )}
        {checked && (
          <p className="text-xs text-muted-foreground">
            Last checked{' '}
            <time dateTime={new Date(observation!.checkedAt).toISOString()}>
              {checked}
            </time>
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <Button
          size="sm"
          variant="outline"
          onClick={() => void check()}
          disabled={busy}
        >
          {busy ? 'Checking…' : 'Check again'}
        </Button>
        {website && (
          <a
            className="block text-primary underline"
            href={
              '/account/readiness/' +
              encodeURIComponent(domain) +
              '?goal=website'
            }
          >
            Open website report
          </a>
        )}
        {!website &&
          row?.dns &&
          ['verified', 'conflict', 'pending', 'invalid'].includes(
            row.dns.outcome,
          ) && (
            <a
              className="block text-primary underline"
              href={
                '/account/readiness/' +
                encodeURIComponent(domain) +
                (row.dns.outcome === 'invalid'
                  ? '?goal=sale&view=dns-setup'
                  : '?goal=sale')
              }
            >
              {row.dns.outcome === 'invalid'
                ? 'Open DNS setup'
                : 'Review listing and DNS'}
            </a>
          )}
      </PopoverContent>
    </Popover>
  );
}
