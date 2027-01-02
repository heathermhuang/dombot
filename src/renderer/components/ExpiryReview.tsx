import { useState } from 'react';
import type { Domain } from '../../shared/ipc';
import { toAscii } from '../../shared/domain-name';
import { type ExpiryResult, expiryBatchSize } from '../../shared/expiry-review';
import { hostPath } from '../lib/platform';
import { useAppStore } from '../store/app';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogTrigger,
} from './ui/dialog';

async function send<T>(body: unknown): Promise<T> {
  const response = await fetch(hostPath('/registry-expiries'), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Refresh and try again.');
  return result;
}

export function ExpiryReview({ rows }: { rows: Domain[] }) {
  const [queue, setQueue] = useState<string[]>([]);
  const [results, setResults] = useState<ExpiryResult[]>([]);
  const [selected, choose] = useState<string[]>([]);
  const [error, fail] = useState(''),
    [status, note] = useState(''),
    [busy, wait] = useState(false);
  const names = rows
    .filter(
      (r) =>
        r.source === 'imported' &&
        !r.parkio &&
        !r.expirationDate &&
        !r.renewalDate,
    )
    .map((r) => toAscii(r.domainName));
  const next = queue.slice(0, expiryBatchSize);
  const reset = () => {
    setResults([]);
    choose([]);
    fail('');
  };
  const advance = () => {
    reset();
    setQueue((q) => q.slice(next.length));
  };
  const toggle = (name: string) =>
    choose((prev) =>
      prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name],
    );
  async function check() {
    wait(true);
    fail('');
    note('');
    try {
      const data = await send<{ results: ExpiryResult[] }>({
        mode: 'check',
        names: next,
      });
      setResults(data.results);
      choose(
        data.results.filter((r) => r.date && r.proof).map((r) => r.domain),
      );
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Registry unavailable. Try again.');
    } finally {
      wait(false);
    }
  }
  async function save() {
    wait(true);
    fail('');
    try {
      const items = results
        .filter((r) => selected.includes(r.domain))
        .map(({ domain, date, proof }) => ({ domain, date, proof }));
      const data = await send<{ saved: number }>({ mode: 'save', items });
      advance();
      note(
        'Saved ' +
          data.saved +
          ' expiry ' +
          (data.saved === 1 ? 'date' : 'dates') +
          '.',
      );
      try {
        await useAppStore.getState().loadImportedDomains();
      } catch {
        fail('Dates saved. Reload to see the latest portfolio.');
      }
    } catch (e) {
      fail(
        e instanceof Error
          ? e.message
          : 'Save unconfirmed. Refresh before retrying.',
      );
    } finally {
      wait(false);
    }
  }
  const [open, setOpen] = useState(false);
  if (!names.length && !open) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!busy) {
          reset();
          note('');
          setQueue(v ? [...new Set(names)] : []);
          setOpen(v);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          Check missing dates
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Check missing dates</DialogTitle>
          <DialogDescription>
            Check the names below with their public registries. Only selected
            blank expiry dates will be filled. Prices and auto-renew stay
            unchanged.
          </DialogDescription>
        </DialogHeader>
        {status && (
          <p role="status" className="text-sm text-brand">
            {status}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {!!queue.length && (
          <div className="divide-y rounded-lg border">
            {(results.length
              ? results
              : next.map((domain) => ({ domain }) as ExpiryResult)
            ).map((item) => (
              <label
                key={item.domain}
                className="flex min-h-12 items-center gap-3 px-3 py-2 text-sm"
              >
                {item.proof && (
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={selected.includes(item.domain)}
                    onChange={() => toggle(item.domain)}
                  />
                )}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                  <span className="break-all font-medium">{item.domain}</span>
                  <span className="text-muted-foreground sm:max-w-[52%] sm:shrink-0 sm:text-right">
                    {item.date ? item.date + ' · ' + item.source : item.reason}
                  </span>
                </span>
              </label>
            ))}
          </div>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
          {queue.length > next.length && (
            <Button
              variant="ghost"
              disabled={busy || !!selected.length}
              onClick={advance}
            >
              Next group ({queue.length - next.length} left)
            </Button>
          )}
          {results.length > 0 && (
            <Button variant="outline" disabled={busy} onClick={reset}>
              Review again
            </Button>
          )}
          {queue.length === 0 ? (
            <Button onClick={() => setOpen(false)}>Done</Button>
          ) : results.length ? (
            <Button
              disabled={busy || !selected.length}
              onClick={() => void save()}
            >
              {busy
                ? 'Saving…'
                : 'Save selected dates (' + selected.length + ')'}
            </Button>
          ) : (
            <Button disabled={busy} onClick={() => void check()}>
              {busy
                ? 'Checking…'
                : 'Check ' +
                  next.length +
                  (next.length === 1 ? ' domain' : ' domains')}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
