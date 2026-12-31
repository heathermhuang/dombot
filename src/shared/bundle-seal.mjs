// @ts-check

// Passphrase sealing for exported data bundles (src/core/storage/bundle.ts).
//
// A bundle holds registrar API keys in the clear, so the user can seal it:
// PBKDF2-SHA256 (600k iterations) → AES-256-GCM. The result is still JSON,
// with an `encrypted` envelope where the plain bundle has `namespaces`, and
// keeps the bundle's format/version/exportedAt so it's recognizable.
//
// Stretch the passphrase on the client. Only a fresh, single-export key and
// salt go to the host. Seal before sending any backup to a renderer.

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
async function deriveKey(passphrase, salt, iterations, extractable = false) {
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
    extractable,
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
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return encryptBundle(
    text,
    salt,
    await deriveKey(passphrase, salt, SEAL_ITERATIONS),
  );
}

/** @param {string} passphrase */
export async function prepareExport(passphrase) {
  if (!passphrase?.trim()) throw new SealError('Enter a backup passphrase.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(passphrase, salt, SEAL_ITERATIONS, true);
  return {
    salt: encodeBase64(salt),
    key: encodeBase64(
      new Uint8Array(
        /** @type {ArrayBuffer} */ (await crypto.subtle.exportKey('raw', key)),
      ),
    ),
  };
}

/** @param {unknown} value
 * @returns {value is {key:string,salt:string}} */
export function validExportKey(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    !('salt' in value) ||
    !('key' in value)
  )
    return false;
  const { key, salt } = value;
  return (
    typeof key === 'string' &&
    typeof salt === 'string' &&
    /^[A-Za-z0-9+/]{43}=$/.test(key) &&
    /^[A-Za-z0-9+/]{22}==$/.test(salt)
  );
}

/** @param {string} text
 * @param {unknown} material */
export async function sealForExport(text, material) {
  if (!validExportKey(material))
    throw new SealError('Backup protection is required.');
  const key = await crypto.subtle.importKey(
    'raw',
    decodeBase64(material.key),
    'AES-GCM',
    false,
    ['encrypt'],
  );
  return encryptBundle(text, decodeBase64(material.salt), key);
}

/** @param {string} text
 * @param {Uint8Array} salt
 * @param {CryptoKey} key */
async function encryptBundle(text, salt, key) {
  const head = JSON.parse(text);
  const iv = crypto.getRandomValues(new Uint8Array(12));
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
