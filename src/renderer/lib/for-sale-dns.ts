import { useCallback, useEffect, useRef, useState } from 'react';
import type { SaleDnsStatus } from '../../shared/for-sale-dns';
import { salesRequest } from './sales-client';

type Result = { status?: SaleDnsStatus; error?: string; reauth?: boolean };
const retryDelays = [5_000, 10_000, 20_000, 30_000];

export function useForSaleDns(listingId: string) {
  const path = `/listings/${listingId}/for-sale-dns`;
  const [result, setResult] = useState<Result>({});
  const [checking, setChecking] = useState(true);
  const [adding, setAdding] = useState(false);
  const write = useRef(false);
  const sequence = useRef(0);
  const polls = useRef(0);

  const refresh = useCallback(
    async (background = false) => {
      if (write.current) return;
      const seq = ++sequence.current;
      if (!background) setChecking(true);
      try {
        const status = await salesRequest<SaleDnsStatus>(path);
        if (seq === sequence.current) setResult({ status });
      } catch {
        if (seq === sequence.current) {
          setResult((prior) => ({
            status:
              prior.status?.state === 'pending' ? prior.status : undefined,
            error: 'Could not check domain discovery. Try again.',
          }));
        }
      } finally {
        if (seq === sequence.current) setChecking(false);
      }
    },
    [path],
  );

  const invalidateRequests = useCallback(() => {
    sequence.current++;
  }, []);
  useEffect(() => {
    void refresh();
    return invalidateRequests;
  }, [invalidateRequests, refresh]);

  useEffect(() => {
    if (adding || checking || result.status?.state !== 'pending') return;
    const delay = retryDelays[polls.current];
    if (!delay) return;
    const timer = window.setTimeout(() => {
      polls.current++;
      void refresh(true);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [adding, checking, refresh, result]);

  async function add() {
    const token = result.status?.plan?.token;
    if (!token || write.current || checking) return;
    write.current = true;
    const seq = ++sequence.current;
    polls.current = 0;
    setAdding(true);
    try {
      const status = await salesRequest<SaleDnsStatus>(path, 'POST', { token });
      if (seq === sequence.current) setResult({ status });
    } catch (error) {
      if (seq === sequence.current) {
        if (
          error &&
          typeof error === 'object' &&
          'reauth' in error &&
          error.reauth === '/account/reauth'
        ) {
          setResult({
            error: 'Confirm your identity, then review the DNS change again.',
            reauth: true,
          });
          return;
        }
        const stale =
          error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 'DNS_PLAN_CHANGED';
        setResult(
          stale
            ? { error: 'The listing or DNS provider changed. Check again.' }
            : {
                status: {
                  state: 'pending',
                  record: result.status?.record ?? null,
                },
                error:
                  'The request results are uncertain. Checking again before another change.',
              },
        );
      }
    } finally {
      write.current = false;
      if (seq === sequence.current) setAdding(false);
    }
  }

  return { ...result, checking, adding, add, refresh };
}

export const saleDnsStatusText: Record<SaleDnsStatus['state'], string> = {
  verified: 'Listing link verified in public DNS',
  multiple: 'Your listing link and other sale contacts were found',
  pending: 'Waiting to verify the listing link in public DNS',
  conflict: 'Review an existing public DNS record',
  unavailable: 'Could not check public DNS',
  missing: 'Listing link not found in public DNS',
  review: 'Your DNS provider needs review',
  ineligible: 'An active sale page is needed for domain discovery',
};

export const saleDnsProviderName = {
  cloudflare: 'Cloudflare',
  dynadot: 'Dynadot',
};
