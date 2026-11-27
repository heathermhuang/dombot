import { encodeBase64Url } from './base64';

/** Compare the S256 proof after the caller's verifier admission checks. */
export async function verifyPkce(
  verifier: string,
  challenge: string,
): Promise<boolean> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier),
  );
  return encodeBase64Url(new Uint8Array(digest)) === challenge;
}
