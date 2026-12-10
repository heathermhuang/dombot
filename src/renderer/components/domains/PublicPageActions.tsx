import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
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
  DropdownMenuLabel,
  DropdownMenuSeparator,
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
    ? presence || error
      ? 'Status unknown'
      : 'Loading…'
    : !sale.id
      ? 'No page'
      : !sale.publishedRevision
        ? 'Draft'
        : !sale.actionable
          ? 'Paused'
          : sale.pendingChanges
            ? 'Unpublished edits'
            : 'Published';

  const checksEnabled = supportsPortfolioReadiness();
  const checkAction = '/account/readiness/' + encodeURIComponent(domain);
  const websiteCheck = (
    <a href={checkAction + '?goal=website'}>Check website readability</a>
  );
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

  if (!supportsSales() && !checksEnabled) return null;
  if (!supportsSales() && !sale?.publishedRevision) return websiteCheck;
  return (
    <div className="text-xs">
      <DropdownMenu open={pageMenuOpen} onOpenChange={setPageMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            className="h-11 gap-1 px-1 sm:-my-1 sm:h-8"
            aria-label={
              supportsSales()
                ? `Sales page for ${domain}: ${state}`
                : `AI checks for ${domain}`
            }
          >
            {supportsSales() ? (busy ? 'Creating draft…' : state) : 'AI checks'}
            <ChevronDown aria-hidden className="size-3" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-[min(19rem,90vw)]">
          <DropdownMenuLabel>{domain}</DropdownMenuLabel>
          {supportsSales() &&
            (sale?.id ? (
              <>
                <DropdownMenuItem asChild>
                  <Link to={`/sales/listings/${sale.id}`}>
                    {sale.publishedRevision ? 'Edit sales page' : 'Edit draft'}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a
                    href={hostPath(`/sales/listings/${sale.id}/preview`)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Preview draft
                  </a>
                </DropdownMenuItem>
                {sale.actionable && (
                  <>
                    <DropdownMenuItem asChild>
                      <a
                        href={publicDomainPath(hostPath('/'), domain)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        View published page
                      </a>
                    </DropdownMenuItem>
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
                  </>
                )}
              </>
            ) : sale ? (
              <DropdownMenuItem disabled={busy} onSelect={preparePage}>
                Create private draft
              </DropdownMenuItem>
            ) : (
              <DropdownMenuLabel className="whitespace-normal font-normal">
                Sales page status is unavailable.
              </DropdownMenuLabel>
            ))}
          {sale?.suppression && supportsSales() && (
            <DropdownMenuLabel className="whitespace-normal font-normal">
              {sale.suppression.replaceAll('-', ' ')}
            </DropdownMenuLabel>
          )}
          {checksEnabled && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <a href={checkAction + '?goal=sale'}>Check sales listing</a>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>{websiteCheck}</DropdownMenuItem>
            </>
          )}
          {summary && (
            <DropdownMenuLabel className="whitespace-normal text-xs font-normal text-muted-foreground">
              Last check · {new Date(summary.checked_at).toLocaleString()}
              <br />
              {summary.label}
            </DropdownMenuLabel>
          )}
          {supportsSales() && pageMenuOpen && sale?.id && sale.actionable && (
            <>
              <DropdownMenuSeparator />
              <SaleDnsMenuItems key={sale.id} listingId={sale.id} />
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {error && (
        <p className="mt-1 max-w-36 whitespace-normal break-words" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
