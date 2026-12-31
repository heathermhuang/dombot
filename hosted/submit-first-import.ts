import type { ImportRow } from '../src/shared/ipc';
import { approveTransaction } from './browser-transaction';

// Spelling changes may propagate to an existing marketplace listing. Keep
// the entire review below the gateway's 128,000 character approval limit.
export function importBatchSize(rows: ImportRow[]) {
  if (!rows.some((row) => row.spelling)) return 2000;
  const largest = rows.reduce(
    (max, row) => Math.max(max, JSON.stringify(row).length + 1),
    1,
  );
  return Math.min(2000, Math.max(1, Math.floor(120000 / largest)));
}
export async function submitFirstImport(
  action: string,
  rows: ImportRow[],
  importId: string,
  pending: () => void,
) {
  const body = JSON.stringify({ args: [rows, { importId }] });
  const submit = (approval?: string) =>
    fetch(action, {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      keepalive: new TextEncoder().encode(body).length <= 48 * 1024,
      headers: {
        'Content-Type': 'application/json',
        ...(approval ? { 'X-Owner-Transaction': approval } : {}),
      },
      body,
    });
  let response = await submit();
  if (
    response.status === 503 &&
    response.headers.get('X-Setup-Reference') &&
    response.headers.get('Retry-After') === '30'
  ) {
    await response.body?.cancel();
    pending();
    await new Promise((resolve) => setTimeout(resolve, 30_000));
    response = await submit();
  }
  if (response.status === 428 && rows.some((row) => row.spelling)) {
    const proposal = (
      await response
        .clone()
        .json()
        .catch(() => null)
    )?.transaction;
    if (proposal) {
      const target = new URL(action, location.href);
      if (
        target.origin !== location.origin ||
        !/^\/w\/[a-f0-9-]{36}\/api\/importDomains$/.test(target.pathname)
      )
        throw Error('Invalid import destination.');
      if (!(await approveTransaction(proposal, window.fetch.bind(window))))
        throw Error('Import cancelled. Your list is still here.');
      return submit(proposal.id);
    }
  }
  return response;
}
