import { useEffect, useState } from 'react';
import { Button } from './ui/button';
import { domainKey } from '../../shared/account-key';
import { toAscii } from '../../shared/domain-name';
import { formatAmountInput, DEFAULT_NUMBER_FORMAT } from '../../shared/money';
import type { Domain, RenewalPricing } from '../../shared/ipc';
import {
  evidenceLabels,
  evidenceSchema,
  parseRenewalLines,
  type Evidence,
  type Inbox,
  type Candidate,
  type EvidenceAction,
} from '../../shared/renewal-evidence';
import {
  quoteReview,
  observationLabel,
  RENEWAL_SOURCE_LABEL,
  renewalPriceAge,
  RENEWAL_AGE_LABEL,
} from '../../shared/renewal-price-age';
import { useAppStore } from '../store/app';
import { webAuthMode } from '../lib/platform';

const field = 'w-full min-w-0 rounded-md border bg-background p-2 text-sm';
const today = () => new Date().toISOString().slice(0, 10);
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const price = (v: number, c: string) =>
  c + ' ' + formatAmountInput(String(v), c, DEFAULT_NUMBER_FORMAT);

export function RenewalEvidence({
  rows,
  pricing,
}: {
  rows: Domain[];
  pricing: Record<string, RenewalPricing>;
}) {
  const load = useAppStore((s) => s.loadPricing);
  const [state, setState] = useState<Inbox>({ pending: [], watching: [] });
  const [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  const [selected, select] = useState(''),
    [kind, setKind] = useState<Evidence['kind']>('paid');
  const [amount, setAmount] = useState(''),
    [currency, setCurrency] = useState('USD'),
    [date, setDate] = useState(today),
    [until, setUntil] = useState('');
  const [text, setText] = useState(''),
    [preview, setPreview] = useState<Candidate[]>([]);
  const [fromMail, setFromMail] = useState<Candidate | null>(null);
  const addresses = rows.filter((d) =>
    quoteReview(pricing[domainKey(d)], d.expirationDate),
  );
  const d = rows.find((r) => domainKey(r) === selected);
  const p = d ? pricing[selected] : undefined;
  const watching =
    p &&
    state.watching.includes(
      JSON.stringify([p.accountId ?? null, p.registrar, toAscii(p.domain)]),
    );
  const usesTianhu =
    p &&
    state.tianhu?.includes(
      JSON.stringify([p.accountId ?? null, p.registrar, toAscii(p.domain)]),
    );
  const tianhu = p?.tianhu?.quote;
  const workspace = (
    typeof window === 'undefined' ? '' : window.location.pathname
  ).match(/^\/w\/([a-f0-9-]{36})\//)?.[1];
  const inbox =
    state.token && workspace
      ? 'reply+r' +
        workspace.replaceAll('-', '') +
        state.token +
        '@replies.domains.domains'
      : '';
  useEffect(() => {
    let live = true;
    if (window.api?.renewalEvidence)
      void window.api
        .renewalEvidence({ action: 'list' })
        .then((r) => {
          if (live) setState(r);
        })
        .catch(() => {
          if (live)
            setNotice('Could not load renewal records. Reload to try again.');
        });
    return () => {
      live = false;
    };
  }, []);
  async function run(action: EvidenceAction) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      let next = await window.api.renewalEvidence(action);
      if (action.action === 'add') {
        if (
          fromMail &&
          next.pending.some(
            (r) => JSON.stringify(r) === JSON.stringify(fromMail),
          )
        )
          next = await window.api.renewalEvidence({
            action: 'dismiss',
            row: fromMail,
          });
        setAmount('');
        setFromMail(null);
      }
      setState(next);
      await load();
      setNotice(
        action.action === 'add'
          ? 'Renewal record saved.'
          : action.action === 'remove'
            ? 'Renewal record removed.'
            : 'Updated.',
      );
    } catch {
      setNotice(
        'Could not confirm the update. Reload and check the selected account before retrying.',
      );
    } finally {
      setBusy(false);
    }
  }
  function choose(key: string) {
    select(key);
    setAmount('');
    setKind('paid');
    setDate(today());
    setUntil('');
    setCurrency('USD');
    setFromMail(null);
    setNotice('');
  }
  function review(c: Candidate, mail: boolean) {
    const matches = rows.filter((r) => toAscii(r.domainName) === c.name);
    choose(matches.length === 1 ? domainKey(matches[0]) : '');
    setFromMail(mail ? c : null);
    setAmount(String(c.record.amount));
    setKind(c.record.kind);
    setCurrency(c.record.currency);
    setDate(day(c.record.at));
    setUntil(c.record.until ? day(c.record.until) : '');
    if (matches.length !== 1)
      setNotice(
        'Select the matching account for ' + c.name + ' before saving.',
      );
  }
  const candidates = (list: Candidate[], mail: boolean) =>
    list.map((c, i) => {
      const matches = rows.filter((r) => toAscii(r.domainName) === c.name);
      const prior =
        matches.length === 1 ? pricing[domainKey(matches[0])] : undefined;
      const changed =
        prior?.renewal != null &&
        (prior.currency !== c.record.currency ||
          prior.renewal !== c.record.amount);
      return (
        <div key={i} className="flex flex-wrap items-center gap-2 py-1">
          <span className="flex-1 break-all">
            {c.name} · {evidenceLabels[c.record.kind]} ·{' '}
            {price(c.record.amount, c.record.currency)} · {day(c.record.at)}
            {changed && (
              <strong className="block">
                Different from saved {price(prior.renewal!, prior.currency)}.
                Verify before saving.
              </strong>
            )}
            {matches.length > 1 && (
              <strong className="block">
                Choose the correct registrar account.
              </strong>
            )}
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => review(c, mail)}
          >
            Review
          </Button>
          {mail && (
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => void run({ action: 'dismiss', row: c })}
            >
              Dismiss
            </Button>
          )}
        </div>
      );
    });
  return (
    <details className="rounded-md border bg-card p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Renewal records · {addresses.length} to review · {state.pending.length}{' '}
        in inbox
      </summary>
      <div className="mt-4 space-y-4">
        <p className="text-muted-foreground">
          Compare last payments, upcoming charges and quotes for the same
          account. Amounts are annual. Only confirmed records affect your
          budget.
        </p>
        {addresses.length > 0 && (
          <div className="flex max-h-40 flex-wrap gap-2 overflow-auto">
            {addresses.map((row) => (
              <Button
                variant="outline"
                size="sm"
                key={domainKey(row)}
                onClick={() => choose(domainKey(row))}
              >
                {row.domainName} ·{' '}
                {quoteReview(pricing[domainKey(row)], row.expirationDate)}
              </Button>
            ))}
          </div>
        )}
        {webAuthMode() === 'gateway' && workspace && (
          <details>
            <summary className="cursor-pointer font-medium">
              Forward renewal emails or connect a browser
            </summary>
            <p className="my-2 text-muted-foreground">
              Use a private address to collect itemized renewal emails for
              review. Anyone with the address can submit suggestions. Only
              matching records are kept. Check the original date and currency
              before saving. Set a mail rule for itemized renewal receipts and
              notices from your registrar. Combined totals cannot be split among
              names.
            </p>
            <p className="my-2">
              <a
                className="underline"
                href="/account/renewal-capture"
                target="_blank"
                rel="noreferrer"
              >
                Set up optional browser capture
              </a>{' '}
              for the annual renewal fees you see when visiting a registrar.
              Suggestions need your approval.
            </p>
            {inbox ? (
              <>
                <code className="block break-all select-all rounded bg-muted p-2">
                  {inbox}
                </code>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(inbox)
                        .then(() => setNotice('Address copied.'))
                        .catch(() =>
                          setNotice('Select the address to copy it.'),
                        )
                    }
                  >
                    Copy address
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => void run({ action: 'inbox', enable: false })}
                  >
                    Disable address
                  </Button>
                </div>
              </>
            ) : (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void run({ action: 'inbox', enable: true })}
              >
                Create private address
              </Button>
            )}
          </details>
        )}
        {state.pending.length > 0 && (
          <div>
            <h3 className="font-medium">Review incoming prices</h3>
            {candidates(state.pending, true)}
          </div>
        )}
        <details>
          <summary className="cursor-pointer font-medium">
            Import receipt text
          </summary>
          <p className="my-2 text-muted-foreground">
            Paste a one-year renewal receipt or enter one line per name in this
            format <code>renewal, example.com, 1, USD, 18.95</code>. Confirm the
            original date below. Raw text stays in this browser.
          </p>
          <textarea
            className={field}
            value={text}
            aria-label="Receipt text"
            maxLength={100000}
            onChange={(e) => {
              setText(e.target.value);
              setPreview([]);
            }}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const found = parseRenewalLines(text, Date.now()).filter((c) =>
                rows.some((r) => toAscii(r.domainName) === c.name),
              );
              setPreview(found);
              setNotice(
                found.length
                  ? 'Check the item, account and original date below.'
                  : 'No matching one-year renewal lines found. Enter an individual record below.',
              );
            }}
          >
            Find renewal lines
          </Button>
          {candidates(preview, false)}
        </details>
        <label className="block">
          Domain and account
          <select
            className={field}
            value={selected}
            onChange={(e) => {
              if (
                fromMail &&
                rows.some(
                  (r) =>
                    domainKey(r) === e.target.value &&
                    toAscii(r.domainName) === fromMail.name,
                )
              )
                select(e.target.value);
              else choose(e.target.value);
            }}
          >
            <option value="">Choose a holding</option>
            {rows.map((r) => (
              <option value={domainKey(r)} key={domainKey(r)}>
                {r.domainName} ·{' '}
                {r.importedRegistrarLabel || r.registrar || 'Imported'}{' '}
                {r.accountLabel || ''}
              </option>
            ))}
          </select>
        </label>
        {p && d && (
          <>
            <div className="rounded-md bg-muted/50 p-3">
              <strong>
                {p.renewal === null
                  ? 'No individual price'
                  : price(p.renewal, p.currency)}
              </strong>{' '}
              ·{' '}
              {p.tianhuEstimate
                ? 'Tian.hu estimate'
                : RENEWAL_SOURCE_LABEL[p.source]}{' '}
              · {RENEWAL_AGE_LABEL[renewalPriceAge(p)]}{' '}
              {p.observedAt && ' · ' + observationLabel(p.observedAt)}
              {p.conflict && (
                <p className="mt-2 text-amber-700 dark:text-amber-300">
                  Prices differ or a premium fee is unconfirmed. Check the
                  registrar before renewing.
                </p>
              )}
              {p.savedQuote && (
                <p>
                  Saved quote ·{' '}
                  {price(p.savedQuote.amount, p.savedQuote.currency)} ·{' '}
                  {observationLabel(p.savedQuote.at)}
                </p>
              )}
              {p.previousQuote && (
                <p>
                  Previous quote ·{' '}
                  {price(p.previousQuote.amount, p.previousQuote.currency)} ·{' '}
                  {observationLabel(p.previousQuote.at)}
                </p>
              )}
              {p.records?.map((r, i) => (
                <div
                  className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2"
                  key={i}
                >
                  <span>
                    {r.kind === 'paid' ? 'Payment' : evidenceLabels[r.kind]} ·{' '}
                    {price(r.amount, r.currency)} · {day(r.at)}{' '}
                    {r.until && ' · valid through ' + day(r.until)}
                  </span>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void run({ action: 'remove', key: selected, record: r })
                    }
                  >
                    Remove record
                  </Button>
                </div>
              ))}
            </div>
            <form
              key={selected}
              className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                const v = evidenceSchema.safeParse({
                  kind,
                  amount: /^\d+(\.\d+)?$/.test(amount.trim())
                    ? Number(amount)
                    : NaN,
                  currency,
                  at:
                    fromMail && day(fromMail.record.at) === date
                      ? fromMail.record.at
                      : Date.parse(date),
                  ...(kind === 'notice'
                    ? {
                        until:
                          fromMail?.record.until &&
                          day(fromMail.record.until) === until
                            ? fromMail.record.until
                            : Date.parse(until) + 86399999,
                      }
                    : {}),
                });
                if (
                  !v.success ||
                  (kind === 'notice' && Number(v.data.until) < Date.now())
                ) {
                  setNotice(
                    'Check the amount, ISO currency, original date and any future deadline within 120 days.',
                  );
                  return;
                }
                void run({ action: 'add', key: selected, record: v.data });
              }}
            >
              <label>
                Source
                <select
                  className={field}
                  value={kind}
                  onChange={(e) => setKind(e.target.value as Evidence['kind'])}
                >
                  {Object.entries(evidenceLabels).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Annual amount
                <input
                  className={field}
                  required
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              <label>
                Currency
                <input
                  className={field}
                  required
                  maxLength={3}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                />
              </label>
              <label>
                Original date
                <input
                  className={field}
                  type="date"
                  max={today()}
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              {kind === 'notice' && (
                <label>
                  Valid through
                  <input
                    className={field}
                    type="date"
                    min={today()}
                    required
                    value={until}
                    onChange={(e) => setUntil(e.target.value)}
                  />
                </label>
              )}
              <Button type="submit" disabled={busy}>
                Save renewal record
              </Button>
            </form>
            {webAuthMode() === 'gateway' && workspace && (
              <div className="space-y-2 border-t pt-3">
                <p className="font-medium">Tian.hu premium check</p>
                {usesTianhu && tianhu && (
                  <p>
                    {tianhu.premium ? 'Premium' : 'Standard'} ·{' '}
                    {observationLabel(tianhu.checked)}
                    {tianhu.renewal != null &&
                      ' · Estimated renewal ' + price(tianhu.renewal, 'USD')}
                    {p.tianhuExpired && ' · Expired estimate'}
                  </p>
                )}
                {usesTianhu && p.tianhu?.error && (
                  <p role="status">Latest Tian.hu check unavailable.</p>
                )}
                <p className="text-muted-foreground">
                  Send only {p.domain} to Tian.hu now and during daily sync. If
                  the registrar has no individual quote, we can use the USD
                  estimate for planning. Confirm the amount and term before
                  renewing.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run({
                      action: 'tianhu',
                      key: selected,
                      enable: !usesTianhu,
                    })
                  }
                >
                  {usesTianhu ? 'Stop Tian.hu checks' : 'Check with Tian.hu'}
                </Button>
              </div>
            )}
            {p.reference && (
              <p>
                Cheapest Domains ·{' '}
                {p.reference.premium === true
                  ? 'Premium'
                  : p.reference.premium === false
                    ? 'Standard'
                    : 'Unconfirmed'}{' '}
                · {observationLabel(p.reference.checked)}{' '}
                {p.reference.standard
                  ? ' · Standard annual rate ' +
                    price(p.reference.standard, 'USD') +
                    ' from ' +
                    observationLabel(p.reference.fetched)
                  : ''}{' '}
                {p.reference.previous
                  ? ' · Previously ' + price(p.reference.previous, 'USD')
                  : ''}{' '}
                {p.reference.error ? ' · Latest check unavailable' : ''}
              </p>
            )}
            <p className="text-muted-foreground">
              Optional daily comparison sends only this domain to Cheapest
              Domains and its lookup providers. Standard prices are estimates.
              Up to 50 names per portfolio.
            </p>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                void run({
                  action: 'compare',
                  key: selected,
                  enable: !watching,
                })
              }
            >
              {watching
                ? 'Stop independent checks'
                : 'Enable independent checks'}
            </Button>
          </>
        )}
        {notice && <p role="status">{notice}</p>}
      </div>
    </details>
  );
}
