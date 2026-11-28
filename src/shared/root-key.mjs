// @ts-check

import { encodeBase64Url } from './base64.mjs';

export const ROOT_GENERATION_HEADER = 'X-DomBot-Root-Generation';

const encoder = new TextEncoder();

/**
 * Derives a 32-byte key from the Worker root for the given purpose.
 * @param {Uint8Array} root
 * @param {string} purpose
 * @param {Uint8Array} [salt]
 */
export async function deriveRootKey(root, purpose, salt = new Uint8Array(0)) {
  const key = await crypto.subtle.importKey('raw', root, 'HKDF', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode(purpose) },
    key,
    256,
  );
  return new Uint8Array(bits);
}

/**
 * Public root-generation commitment independent of the password and session key.
 * @param {Uint8Array} root
 */
export async function rootGeneration(root) {
  return encodeBase64Url(
    await deriveRootKey(root, 'dombot/root-generation/v1'),
  );
}
