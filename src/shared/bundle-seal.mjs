// @ts-check

// Passphrase sealing for exported data bundles (src/core/storage/bundle.ts).
//
// A bundle holds registrar API keys in the clear, so the user can seal it:
// PBKDF2-SHA256 (600k iterations) → AES-256-GCM. The result is still JSON,
// with an `encrypted` envelope where the plain bundle has `namespaces`, and
// keeps the bundle's format/version/exportedAt so it's recognizable.
//
// This runs on the *client* — the renderer (both hosts) and the rotate-secret
// script — never in the Worker: 600k PBKDF2 rounds are a few hundred ms of
// CPU, far past the Workers Free 10 ms budget, and the transport to the
// browser is already TLS + the session. WebCrypto only, so the same code
// runs in a browser, Electron's renderer, and Node.

import { decodeBase64, encodeBase64 } from './base64.mjs';

export const SEAL_KDF = 'PBKDF2-SHA256';
export const SEAL_ALG = 'AES-256-GCM';
export const SEAL_ITERATIONS = 600_000;
export const MAX_BUNDLE_BYTES = 32 * 1024 * 1024;

/**
 * @typedef {object} SealedEnvelope
 * @property {typeof SEAL_KDF} kdf
 * @property {number} iterations
 * @property {string} salt
 * @property {typeof SEAL_ALG} alg
 * @property {string} iv
 * @property {string} ct
 */

/**
 * @typedef {object} BundleHeader
 * @property {string} format
 * @property {number} version
 * @property {string} [exportedAt]
 */

/** @typedef {BundleHeader & {encrypted: SealedEnvelope}} SealedBundle */

export class SealError extends Error {}

/**
 * @param {string} passphrase
 * @param {Uint8Array} salt
 * @param {number} iterations
 */
async function deriveKey(passphrase, salt, iterations) {
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Whether `text` is a sealed bundle (so a passphrase is needed to open it).
 * @param {string} text
 */
export function isSealedBundle(text) {
  try {
    /** @type {{encrypted?: unknown} | null} */
    const head = JSON.parse(text);
    return Boolean(head && typeof head === 'object' && head.encrypted);
  } catch {
    return false;
  }
}

/**
 * Seals plain bundle text under `passphrase`. The bundle's `format`,
 * `version`, and `exportedAt` are copied onto the sealed file so it's still
 * recognizably a DomBot data file.
 * @param {string} text
 * @param {string} passphrase
 */
export async function sealBundle(text, passphrase) {
  /** @type {BundleHeader} */
  const head = JSON.parse(text);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, SEAL_ITERATIONS);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(text),
  );
  /** @type {SealedBundle} */
  const sealed = {
    format: head.format,
    version: head.version,
    exportedAt: head.exportedAt,
    encrypted: {
      kdf: SEAL_KDF,
      iterations: SEAL_ITERATIONS,
      salt: encodeBase64(salt),
      alg: SEAL_ALG,
      iv: encodeBase64(iv),
      ct: encodeBase64(new Uint8Array(ct)),
    },
  };
  return JSON.stringify(sealed, null, 2);
}

/**
 * Opens a sealed bundle, returning the plain bundle text. Throws SealError.
 * @param {string} text
 * @param {string} passphrase
 */
export async function openBundle(text, passphrase) {
  if (text.length > MAX_BUNDLE_BYTES)
    throw new SealError('Data file is too large (maximum 32 MiB).');
  /** @type {SealedBundle | null} */
  let head;
  try {
    head = JSON.parse(text);
  } catch {
    throw new SealError('Not a Domains.Domains data file (invalid JSON).');
  }
  const e = head?.encrypted;
  if (!e) throw new SealError('This file is not sealed.');
  if (e.kdf !== SEAL_KDF || e.alg !== SEAL_ALG) {
    throw new SealError('Unsupported encryption in this file.');
  }
  if (!passphrase) throw new SealError('This file needs its passphrase.');
  // Validate work factors and envelope sizes before spending CPU on a file.
  if (e.iterations !== SEAL_ITERATIONS)
    throw new SealError('Unsupported key derivation cost.');
  let salt, iv, ct;
  try {
    if (![e.salt, e.iv, e.ct].every((v) => typeof v === 'string'))
      throw new Error();
    salt = decodeBase64(e.salt);
    iv = decodeBase64(e.iv);
    ct = decodeBase64(e.ct);
    if (salt.length !== 16 || iv.length !== 12 || ct.length < 16)
      throw new Error();
  } catch {
    throw new SealError('Malformed encrypted data file.');
  }
  const key = await deriveKey(passphrase, salt, e.iterations);
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return new TextDecoder().decode(plain);
  } catch {
    throw new SealError('Wrong passphrase.');
  }
}
