import { useEffect, useState } from 'react';
import { Ellipsis, Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import type { DomainPresence } from '../../../shared/publishing-presence';
import { publicDomainPath } from '../../../shared/public-publishing-links';
import { readPortfolioRow } from '../../lib/portfolio-readiness';
import { salesRequest } from '../../lib/sales-client';
import {
  hostPath,
  supportsSales,
  supportsPortfolioReadiness,
} from '../../lib/platform';
import { Button } from '../ui/button';
import { SaleDnsMenuItems } from './SaleDnsMenuItems';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';

/** Uses the existing presence contract; unknown reads never display "Private". */
export function PublicPageActions({ domain }: { domain: string }) {
  const [presence, setPresence] = useState<DomainPresence | null>(null),
    [error, setError] = useState(''),
    [summary, setSummary] =
      useState<Awaited<ReturnType<typeof readPortfolioRow>>['summary']>(),
    [busy, setBusy] = useState(false),
    [pageMenuOpen, setPageMenuOpen] = useState(false);
  const navigate = useNavigate();
  useEffect(() => {
    const abort = new AbortController();
    setPresence(null);
    setSummary(undefined);
    setError('');
    void readPortfolioRow(domain)
      .then((row) => {
        if (!abort.signal.aborted) {
          setPresence(row.presence);
          setSummary(row.summary);
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => abort.abort();
  }, [domain]);
  const sale = presence?.sales.state === 'known' ? presence.sales.value : null;
  const state = !sale
    ? 'Check status'
    : !sale.id
      ? 'Private'
      : !sale.publishedRevision
        ? 'Draft'
        : !sale.actionable
          ? 'Paused'
          : sale.pendingChanges
            ? 'Needs review'
            : 'Published';

  const readiness = supportsPortfolioReadiness() ? (
    <a
      href={
        '/account/readiness/' +
        encodeURIComponent(domain) +
        (summary ? '?goal=' + summary.goal : '')
      }
    >
      Agent readiness
    </a>
  ) : null;
  function preparePage() {
    setError('');
    setBusy(true);
    void salesRequest<{
      results: { ok: boolean; id?: string; error?: string }[];
    }>('/preparation', 'POST', { domains: [domain] })
      .then((r) => {
        const row = r.results[0];
        if (!row?.ok || !row.id) {
          throw new Error(row?.error || 'Could not prepare the page.');
        }
        navigate(`/sales/listings/${row.id}`);
      })
      .catch((e) => setError(e.message))
      .finally(() => setBusy(false));
  }

  return (
    <div className="text-xs">
      {supportsSales() && (
        <div className="inline-flex items-center gap-1 whitespace-nowrap">
          <span
            title={
              sale?.suppression ||
              (state === 'Published'
                ? 'Your inquiry page is published. Domain connection has its own DNS and HTTPS status.'
                : undefined)
            }
          >
            {state}
          </span>
          {sale?.id ? (
            <DropdownMenu open={pageMenuOpen} onOpenChange={setPageMenuOpen}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-11 text-muted-foreground sm:-my-2 sm:size-7"
                  aria-label={`Public page actions for ${domain}`}
                  title="Page actions"
                >
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {readiness && (
                  <DropdownMenuItem asChild>{readiness}</DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <Link to={`/sales/listings/${sale.id}`}>
                    Edit public page
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a
                    href={hostPath(`/sales/listings/${sale.id}/preview`)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Preview
                  </a>
                </DropdownMenuItem>
                {sale.actionable && (
                  <DropdownMenuItem
                    onSelect={() =>
                      void navigator.clipboard
                        .writeText(
                          new URL(
                            publicDomainPath(hostPath('/'), domain),
                            window.location.origin,
                          ).href,
                        )
                        .catch((e) => setError(e.message))
                    }
                  >
                    Copy page link
                  </DropdownMenuItem>
                )}
                {pageMenuOpen && sale.actionable && (
                  <SaleDnsMenuItems key={sale.id} listingId={sale.id} />
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : sale ? (
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-11 text-primary sm:-my-2 sm:size-7"
              disabled={busy}
              onClick={preparePage}
              aria-label={`Prepare public page for ${domain}`}
              title="Prepare page"
            >
              <Plus />
            </Button>
          ) : null}
        </div>
      )}
      {(!supportsSales() || !sale?.id) && readiness}
      {summary && (
        <p className="max-w-48 whitespace-normal">
          {summary.label} ·{' '}
          <time dateTime={new Date(summary.checked_at).toISOString()}>
            {new Date(summary.checked_at).toLocaleString()}
          </time>
        </p>
      )}
      {error && (
        <p className="mt-1 max-w-32 whitespace-normal break-words" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
