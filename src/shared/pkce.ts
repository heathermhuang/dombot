import { sha256 } from './sha256';
import { encodeBase64Url } from './base64.mjs';

/** Compare the S256 proof after the caller's verifier admission checks. */
export async function verifyPkce(
  verifier: string,
  challenge: string,
): Promise<boolean> {
  const digest = await sha256(verifier);
  return encodeBase64Url(digest) === challenge;
}
