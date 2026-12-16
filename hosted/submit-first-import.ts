import type { ImportRow } from '../src/shared/ipc';

/** Only setup rejects the request with this reference before forwarding any rows. */
export async function submitFirstImport(
  action: string,
  rows: ImportRow[],
  importId: string,
  pending: () => void,
) {
  const body = JSON.stringify({ args: [rows, { importId }] });
  const submit = () =>
    fetch(action, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
  const response = await submit();
  if (
    response.status !== 503 ||
    !response.headers.get('X-Setup-Reference') ||
    response.headers.get('Retry-After') !== '30'
  )
    return response;
  await response.body?.cancel();
  pending();
  await new Promise((resolve) => setTimeout(resolve, 30_000));
  return submit();
}
