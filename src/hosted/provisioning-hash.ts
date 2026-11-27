import { encodeHex } from '../shared/hex';
export async function provisioningHash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return encodeHex(new Uint8Array(digest));
}
