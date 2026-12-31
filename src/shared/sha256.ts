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

/** Constant-time equality of two strings (compared as SHA-256 digests, so
 *  length differences leak nothing either). */
export async function timingSafeEqualStrings(
  a: string,
  b: string,
): Promise<boolean> {
  const [da, db] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < da.length; i++) diff |= da[i] ^ db[i];
  return diff === 0;
}
