import { encodeHex } from './hex';

/** SHA-256 over a byte source or UTF-8 text. */
export async function sha256(
  value: string | BufferSource,
): Promise<Uint8Array> {
  const bytes =
    typeof value === 'string' ? new TextEncoder().encode(value) : value;
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

export async function sha256Hex(value: string | BufferSource): Promise<string> {
  return encodeHex(await sha256(value));
}
