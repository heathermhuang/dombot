import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { RegistrarCredentials } from '@aoxborrow/registrar-client';
import type { Cipher } from '../../core/storage/encrypted';
import type { DocStore } from '../../core/storage/doc-store';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { CREDENTIALS_NAMESPACE, MCP_NAMESPACE } from '../../core/storage/names';
import { legacyTokenEntry } from '../../core/mcp/storage-contract';

// One-time migration from the pre-DocStore layout. Every JSON store kept its
// file name and shape under FsDocStore, so nothing needs rewriting except
// credentials: they used to be one `credentials.dat` blob (the whole
// `{ registrar: creds }` map encrypted with safeStorage, or plaintext under
// DOMBOT_ALLOW_PLAINTEXT_CREDENTIALS=1). Now each registrar is its own key in
// the `credentials` namespace, sealed per value by EncryptedDocStore.
//
// Runs before hydration, idempotent: the trigger is the legacy file existing.
// Retire the source only after every value has been read back.
// If the blob can't be read — encrypted, but no keyring available right now —
// it's left in place and retried next launch, so nothing is lost.

export const LEGACY_CREDENTIALS_FILE = 'credentials.dat';

export interface LegacyCredentialsReader {
  /** Decrypts a safeStorage blob, or returns null if that's not possible now. */
  decrypt(blob: Buffer): string | null;
}

/** Parses the legacy blob to the registrar map, or null if unreadable. */
function parseLegacy(
  raw: Buffer,
  reader: LegacyCredentialsReader,
): Record<string, RegistrarCredentials> | null {
  const attempt = (text: string | null) => {
    if (text === null) return null;
    try {
      const parsed = JSON.parse(text) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, RegistrarCredentials>)
        : null;
    } catch {
      return null;
    }
  };
  // Plaintext first (cheap, and what the opt-in fallback wrote), then decrypt.
  return attempt(raw.toString('utf8')) ?? attempt(reader.decrypt(raw));
}

// Existing backups are recovery material only. Never replay one over a
// newer account or re-enable an old pairing. Restrict even unreadable files.
function source(file: string) {
  for (const name of [file, file + '.pre-v1.bak']) {
    const stat = fs.lstatSync(name, { throwIfNoEntry: false });
    if (!stat) continue;
    if (!stat.isFile() || stat.nlink !== 1)
      throw new Error('Invalid migration source');
    fs.chmodSync(name, 0o600);
    return { name, raw: fs.readFileSync(name), backup: name !== file };
  }
}

function retire(input: NonNullable<ReturnType<typeof source>>) {
  // A concurrent change must survive for recovery.
  const current = fs.lstatSync(input.name);
  if (!current.isFile() || !fs.readFileSync(input.name).equals(input.raw))
    return false;
  fs.unlinkSync(input.name);
  return true;
}

// Preserve unmatched recovery material without importing it. A locked
// keyring or a conflicting recovery file leaves the owner-only original.
async function preserve(
  input: NonNullable<ReturnType<typeof source>>,
  cipher?: Cipher,
) {
  if (!input.backup || !cipher) return false;
  const file = input.name + '.sealed';
  try {
    const bytes = input.raw.toString('base64');
    if (!fs.existsSync(file)) {
      const envelope = { alg: cipher.alg, ct: await cipher.seal(bytes) };
      fs.writeFileSync(file, JSON.stringify(envelope), {
        flag: 'wx',
        mode: 0o600,
        flush: true,
      });
    }
    if (!fs.lstatSync(file).isFile()) return false;
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved.alg === cipher.alg && (await cipher.open(saved.ct)) === bytes)
      return retire(input);
  } catch {
    console.warn('[storage] legacy recovery file retained for retry');
  }
  return false;
}

/** Leave unreadable or incomplete sources intact for recovery. */
export async function migrateLegacyCredentials(
  userData: string,
  store: DocStore,
  reader: LegacyCredentialsReader,
  cipher?: Cipher,
): Promise<boolean> {
  const input = source(path.join(userData, LEGACY_CREDENTIALS_FILE));
  if (!input) return true;
  const legacy = parseLegacy(input.raw, reader);
  if (!legacy) return preserve(input, cipher);
  const entries = Object.entries(legacy);
  if (entries.some(([, v]) => !v || typeof v !== 'object' || Array.isArray(v)))
    return preserve(input, cipher);
  for (const [id, value] of entries) {
    if (!Object.keys(value).length) continue;
    const current = await store.get(CREDENTIALS_NAMESPACE, id);
    if (!input.backup && current === null)
      await store.put(CREDENTIALS_NAMESPACE, id, value);
    if (!isDeepStrictEqual(await store.get(CREDENTIALS_NAMESPACE, id), value))
      return preserve(input, cipher);
  }
  return retire(input);
}

export const LEGACY_MCP_TOKENS_FILE = 'mcp-tokens.json';

export async function migrateLegacyMcpTokens(
  userData: string,
  store: DocStore,
  cipher?: Cipher,
): Promise<number> {
  const input = source(path.join(userData, LEGACY_MCP_TOKENS_FILE));
  if (!input) return 0;
  let list: AuthInfo[];
  try {
    list = JSON.parse(input.raw.toString('utf8'));
    if (
      !Array.isArray(list) ||
      list.some(
        (info) =>
          !info ||
          typeof info.token !== 'string' ||
          !info.token ||
          typeof info.clientId !== 'string' ||
          !info.clientId,
      )
    ) {
      await preserve(input, cipher);
      return 0;
    }
  } catch {
    await preserve(input, cipher);
    return 0;
  }
  let count = 0;
  for (const info of list) {
    const { key, value } = await legacyTokenEntry(info);
    const current = await store.get(MCP_NAMESPACE, key);
    if (!input.backup && current === null) {
      await store.put(MCP_NAMESPACE, key, value);
      count++;
    }
    const stored = await store.get(MCP_NAMESPACE, key);
    if (!isDeepStrictEqual(stored, value)) {
      await preserve(input, cipher);
      return count;
    }
  }
  retire(input);
  return count;
}
