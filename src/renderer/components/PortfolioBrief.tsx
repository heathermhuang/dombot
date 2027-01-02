import { ExpiryReview } from './ExpiryReview';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Sparkles } from 'lucide-react';
import type { Domain, RenewalPricing } from '../../shared/ipc';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './ui/dialog';
import { webAuthMode } from '../lib/platform';
import {
  priceOf,
  renewalMode,
  reviewWindow,
  renewalDate,
} from '../lib/renewals';

const scopes = [
  'Past dates',
  'Next 7 days',
  'Next 30 days',
  'Manual · 30 days',
  'Missing dates',
  'Unknown auto-renew',
  'Missing or stale prices',
] as const;
export type BriefScope = (typeof scopes)[number];
export function reviewGroups(
  rows: Domain[],
  pricing: Record<string, RenewalPricing>,
  now: number,
) {
  const result = new Map<BriefScope, Domain[]>(scopes.map((key) => [key, []]));
  const today = new Date(now);
  for (const d of rows) {
    const date = reviewWindow(d, today);
    if (date === 'past') result.get('Past dates')!.push(d);
    if (date === 'week') result.get('Next 7 days')!.push(d);
    if (date === 'week' || date === 'month')
      result.get('Next 30 days')!.push(d);
    if ((date === 'week' || date === 'month') && renewalMode(d) === 'manual')
      result.get('Manual · 30 days')!.push(d);
    if (date === 'undated') result.get('Missing dates')!.push(d);
    if (renewalMode(d) === 'unknown') result.get('Unknown auto-renew')!.push(d);
    if (!priceOf(d, pricing)) result.get('Missing or stale prices')!.push(d);
  }
  return result;
}

const questions = [
  'Which domains need manual renewal in the next 30 days? List unknown auto-renew settings separately.',
  'Which names have missing or outdated renewal estimates? Group them by registrar.',
  'Which of my domains have inconsistent marketplace listings?',
];
function AskPortfolio({
  groups,
  select,
}: {
  groups: Map<BriefScope, Domain[]>;
  select: (key: BriefScope) => void;
}) {
  const [open, setOpen] = useState(false);
  const quick: BriefScope[] = [
    'Manual · 30 days',
    'Missing dates',
    'Unknown auto-renew',
    'Missing or stale prices',
  ];
  const [status, set] = useState('');
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        set('');
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Sparkles aria-hidden="true" />
          Ask your AI
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[88dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Ask about your portfolio</DialogTitle>
          <DialogDescription>
            Copy a question into your connected AI assistant. Only the question
            is copied. You choose which assistant can read your portfolio.
          </DialogDescription>
        </DialogHeader>
        <div className="rounded-lg bg-muted p-3 text-sm">
          <h3 className="mb-1 font-semibold">
            From your current inventory view
          </h3>
          {quick.map((k) => (
            <button
              key={k}
              className="flex min-h-10 w-full items-center justify-between gap-2 text-left text-brand disabled:text-muted-foreground"
              disabled={!groups.get(k)!.length}
              onClick={() => {
                select(k);
                setOpen(false);
              }}
            >
              {k}
              <span>
                {groups.get(k)!.length}
                {groups.get(k)!.length ? ' →' : ''}
              </span>
            </button>
          ))}
        </div>
        <div className="divide-y">
          {questions.map((question, i) => (
            <button
              type="button"
              key={question}
              className="flex min-h-12 w-full items-center gap-3 py-3 text-left text-sm hover:text-brand"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(question);
                  set(
                    'Question ' +
                      (i + 1) +
                      ' copied. Paste it into your assistant.',
                  );
                } catch {
                  set('Select the question and copy it manually.');
                }
              }}
            >
              <span className="flex-1 select-text">{question}</span>
              <span className="font-semibold text-brand">Copy</span>
            </button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground" role="status">
          {status}
        </p>
        <Button asChild>
          <Link to="/settings?tab=mcp">
            Set up or review AI access <ArrowUpRight />
          </Link>
        </Button>
      </DialogContent>
    </Dialog>
  );
}
export function PortfolioBrief({
  groups,
  scope,
  select,
  failed,
}: {
  groups: Map<BriefScope, Domain[]>;
  scope: BriefScope | null;
  select: (key: BriefScope | null) => void;
  failed: boolean;
}) {
  const items = useMemo(
    () =>
      scopes.filter((k) => groups.get(k)?.length && k !== 'Manual · 30 days'),
    [groups],
  );
  const manual = groups.get('Manual · 30 days')!;
  const next = manual.reduce<Domain | undefined>(
    (a, d) => (!a || renewalDate(d)! < renewalDate(a)! ? d : a),
    undefined,
  );
  return (
    <section
      aria-label="Portfolio review"
      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-xl border border-brand/20 bg-brand/[0.05] px-4 py-2"
    >
      <div className="min-w-0 flex-1 basis-80">
        <p className="text-sm font-semibold">
          {failed ? (
            <Link className="underline" to="/settings?tab=sync">
              Sync incomplete · Check connections
            </Link>
          ) : groups.get('Past dates')!.length ? (
            <button
              className="text-left underline underline-offset-4"
              onClick={() => select('Past dates')}
            >
              Check past dates before planning renewals →
            </button>
          ) : next ? (
            <button
              className="text-left hover:underline underline-offset-4 break-all"
              aria-pressed={scope === 'Manual · 30 days'}
              onClick={() => select('Manual · 30 days')}
            >
              Review {manual.length} manual{' '}
              {manual.length === 1 ? 'renewal' : 'renewals'} · {next.domainName}{' '}
              due{' '}
              {renewalDate(next)!.toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
                timeZone: 'UTC',
              })}{' '}
              →
            </button>
          ) : groups.get('Missing dates')!.length ? (
            'Check missing dates before relying on reminders'
          ) : (
            'Renewal outlook'
          )}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 text-sm">
          {items.map((key) => (
            <button
              type="button"
              key={key}
              className="min-h-8 text-brand underline-offset-4 hover:underline aria-pressed:font-bold aria-pressed:underline"
              aria-pressed={scope === key}
              onClick={() => select(scope === key ? null : key)}
            >
              {key} · {groups.get(key)!.length}
            </button>
          ))}
          {!items.length && !failed && (
            <span className="text-muted-foreground">
              No scheduled renewals in this view for the next 30 days.
            </span>
          )}
          {scope && (
            <button
              type="button"
              onClick={() => select(null)}
              className="underline"
            >
              Clear review filter
            </button>
          )}
        </div>
        {scope === 'Missing dates' && (
          <p className="text-sm">
            Verify dates with your registrar. These names are outside the
            forecast.{' '}
            <Link className="underline" to="/settings?tab=registrars">
              Connect a registrar
            </Link>
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {webAuthMode() === 'gateway' && (
          <ExpiryReview rows={groups.get('Missing dates')!} />
        )}
        <Button asChild size="sm">
          <Link to="/renewals">Review renewals</Link>
        </Button>
        {webAuthMode() === 'gateway' && (
          <AskPortfolio groups={groups} select={select} />
        )}
      </div>
    </section>
  );
}
