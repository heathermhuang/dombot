import { useCallback, useEffect, useRef, useState } from 'react';
import { hostPath } from './platform';

export async function salesRequest<T>(
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
  const controller = method === 'GET' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), 15_000)
    : null;
  try {
    const response = await fetch(hostPath(`/sales${path}`), {
      method,
      credentials: 'same-origin',
      ...(controller ? { signal: controller.signal } : {}),
      ...(body === undefined
        ? {}
        : {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
    });
    const value = await response.json().catch(() => {
      throw Object.assign(
        new Error(
          response.status === 401 || response.redirected
            ? 'Could not read Sales. Check that you are signed in, then retry.'
            : 'Sales information could not be loaded. Try again.',
        ),
        { status: response.status },
      );
    });
    if (!response.ok)
      throw Object.assign(
        new Error(
          value.error ?? 'Could not reach Sales. Your edits are still here.',
        ),
        { status: response.status, code: value.code, reauth: value.reauth },
      );
    return value;
  } catch (error) {
    if (controller?.signal.aborted)
      throw new Error('Sales records took too long to load. Please try again.');
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
export function useSalesData<T>(path: string) {
  const [result, setResult] = useState<{ path: string; data: T } | null>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true);
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const seq = ++latest.current;
    setLoading(true);
    setError('');
    try {
      const value = await salesRequest<T>(path);
      if (seq === latest.current) setResult({ path, data: value });
    } catch (e) {
      if (seq === latest.current)
        setError(e instanceof Error ? e.message : 'Loading failed.');
    } finally {
      if (seq === latest.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return {
    data: result?.data ?? null,
    dataPath: result?.path,
    error,
    loading,
    reload,
  };
}
export function useSalesAction() {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [reauth, setReauth] = useState('');
  const running = useRef(false);
  const run = async (work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    setReauth('');
    try {
      await work();
    } catch (e) {
      if (
        e &&
        typeof e === 'object' &&
        'reauth' in e &&
        e.reauth === '/account/reauth'
      )
        setReauth('/account/reauth');
      setError(
        e instanceof Error
          ? e.message
          : 'Could not save. Your edits are still here.',
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { error, busy, notice, setNotice, reauth, run };
}
export function downloadSales(name: string, value: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
