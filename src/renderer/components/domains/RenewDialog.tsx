import { webAuthMode } from '../../lib/platform';
import { useState } from 'react';
import type { Domain, RenewalPricing } from '../../../shared/ipc';
import { useAppStore } from '../../store/app';
import { InlineWarning } from '../InlineWarning';
import { reportOpResult, targetOf } from '../../lib/domain-ops';
import { ConfirmDialog } from '../ConfirmDialog';
import { Field, FieldLabel } from '@/components/ui/field';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DEFAULT_CURRENCY,
  DEFAULT_NUMBER_FORMAT,
  formatMoneyNumber,
} from '../../../shared/money';
import { DomainName } from './DomainName';

const MAX_YEARS = 10;
/** What the user types to confirm — renewals charge the registrar account. */
const CONFIRM_WORD = 'RENEW';

/** Registrars whose API ignores the term and renews for the registry minimum. */
const FIXED_TERM: Record<string, string> = {
  porkbun:
    'Porkbun always renews for the registry-minimum term (usually 1 year) regardless of the years chosen.',
};

function isoDate(date: Date | null): string {
  if (!date) return '—';
  const d = date instanceof Date ? date : new Date(date);
  return Number.isNaN(d.getTime()) ? '—' : d.toISOString().slice(0, 10);
}

/** `date` plus `years` calendar years (same month/day), or null. */
function plusYears(date: Date | null, years: number): Date | null {
  if (!date) return null;
  const d = new Date(date instanceof Date ? date : new Date(date));
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d;
}

/**
 * Renew one domain. Costs money, so it shows the term, DomBot's estimated
 * price (clearly an estimate — the registrar charges its own price), the new
 * expiry, and requires typing RENEW. The op runs with retries off in main; on
 * success the row's expiry updates from the registrar's fresh detail.
 */
export function RenewDialog({
  domain,
  pricing,
  onClose,
}: {
  domain: Domain;
  pricing: RenewalPricing | undefined;
  onClose: () => void;
}) {
  const applyDomainOp = useAppStore((s) => s.applyDomainOp);
  const settings = useAppStore((s) => s.settings);
  // A price in the estimate's currency, e.g. "$12.99" or "€9.00".
  const money = (n: number) =>
    formatMoneyNumber(
      n,
      pricing?.currency ?? 'USD',
      settings?.preferredCurrency ?? DEFAULT_CURRENCY,
      settings?.numberFormat ?? DEFAULT_NUMBER_FORMAT,
    );
  const [years, setYears] = useState(1);
  // Repeated submissions in this confirmation share a single intent.
  const [operationId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);

  const fixedTerm = FIXED_TERM[domain.registrar];
  const perYear = pricing?.renewal ?? null;
  const estimate = perYear === null ? null : perYear * years;
  const newExpiry = plusYears(domain.expirationDate, years);
  const managed = webAuthMode() === 'gateway';
  const supported =
    domain.registrar === 'porkbun' &&
    domain.domainName.endsWith('.com') &&
    years === 1;
  const [maximum, setMaximum] = useState(() =>
    pricing?.currency === 'USD' && pricing.renewal != null
      ? pricing.renewal.toFixed(2)
      : '',
  );
  const maxPriceMinor = Math.round(Number(maximum) * 100);
  const validMaximum =
    /^\d{1,7}(?:\.\d{1,2})?$/.test(maximum) &&
    maxPriceMinor > 0 &&
    maxPriceMinor <= 100_000_000;

  const submit = async () => {
    if (busy || (managed && (!supported || !validMaximum))) return;
    setBusy(true);
    const op = {
      kind: 'renew' as const,
      years,
      operationId,
      ...(managed ? { currency: 'USD' as const, maxPriceMinor } : {}),
    };
    try {
      const result = await applyDomainOp(targetOf(domain), op);
      if (reportOpResult(op, result)) onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog
      title="Renew domain"
      description={
        <>
          Renew{' '}
          <span className="font-mono text-foreground">
            <DomainName name={domain.domainName} />
          </span>{' '}
          at its registrar. This charges your registrar account.
        </>
      }
      actionLabel={`Renew for ${years} year${years === 1 ? '' : 's'}`}
      busyLabel="Renewing…"
      busy={busy}
      disabled={managed && (!supported || !validMaximum)}
      typeToConfirm={managed && !supported ? undefined : CONFIRM_WORD}
      onConfirm={() => void submit()}
      onClose={onClose}
    >
      <Field>
        <FieldLabel htmlFor="renew-years">Term</FieldLabel>
        <Select
          value={String(years)}
          onValueChange={(v) => setYears(Number(v))}
          disabled={busy || Boolean(fixedTerm)}
        >
          <SelectTrigger id="renew-years" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Array.from({ length: MAX_YEARS }, (_, i) => i + 1).map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n} year{n === 1 ? '' : 's'}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {fixedTerm && (
          <p className="text-xs text-muted-foreground">{fixedTerm}</p>
        )}
      </Field>

      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 rounded-md border bg-muted/30 px-3 py-2.5 text-sm">
        <dt className="text-muted-foreground">Current expiry</dt>
        <dd className="font-mono tabular-nums">
          {isoDate(domain.expirationDate)}
        </dd>
        <dt className="text-muted-foreground">New expiry</dt>
        <dd className="font-mono tabular-nums">{isoDate(newExpiry)}</dd>
        <dt className="text-muted-foreground">Estimated cost</dt>
        <dd className="tabular-nums">
          {estimate === null ? (
            <span className="text-muted-foreground">unknown</span>
          ) : (
            <>
              {money(estimate)}
              <span className="ml-1.5 text-xs text-muted-foreground">
                {money(perYear!)}/yr · {pricing?.source}
              </span>
            </>
          )}
        </dd>
      </dl>
      {managed ? (
        supported ? (
          <Field>
            <FieldLabel htmlFor="renew-limit">Maximum charge in USD</FieldLabel>
            <input
              className="rounded-md border px-3 py-2"
              id="renew-limit"
              inputMode="decimal"
              value={maximum}
              onChange={(e) => setMaximum(e.target.value)}
              disabled={busy}
            />
            {!validMaximum && (
              <p role="alert">
                Enter a positive dollar amount with up to two decimal places.
              </p>
            )}
            <p>
              The registrar must accept this limit. You’ll approve the exact
              domain and limit separately.
            </p>
          </Field>
        ) : (
          <InlineWarning>
            Only one-year Porkbun .com renewals support a binding charge limit.
            Renew this name at your registrar.
          </InlineWarning>
        )
      ) : (
        <InlineWarning>
          The cost is Domains.Domains’s estimate. Your registrar charges its own
          price, which can differ for premium names.
        </InlineWarning>
      )}
    </ConfirmDialog>
  );
}
