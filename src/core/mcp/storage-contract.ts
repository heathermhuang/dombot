import { mcpGrantLifetimeSeconds } from '../../shared/mcp-tool-scopes';
import { sha256, sha256Hex } from '../../shared/sha256';
import { encodeHex } from '../../shared/hex';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';

export const MCP_ENABLED_KEY = 'mcpEnabled';
export const MCP_TOKEN_PREFIX = 'token:';
// The gateway signs the current workspace generation. Authority from older
// pairings is unreachable, including a late exchange in an older request.
export function mcpGenerationPrefix(generation?: number) {
  return generation === undefined ? '' : 'g' + generation + ':';
}
export const TOKEN_TTL_SEC = 30 * 24 * 60 * 60;

/** Only an explicitly enabled setting admits MCP requests. */
export function isMcpEnabled(value: unknown): boolean {
  return value === true;
}

/** A token record — keyed by the token's hash, never the token itself. */
export interface StoredToken {
  consentVersion?: number;
  resource?: string;
  clientId: string;
  clientName: string;
  scopes: string[];
  pairedAt: number;
  /** Seconds since epoch. */
  expiresAt: number;
}

/** SHA-256 of a token, hex — the key a token is stored under. */
async function hashToken(token: string): Promise<string> {
  const digest = await sha256(token);
  return encodeHex(digest);
}

export async function mcpTokenKey(token: string): Promise<string> {
  return MCP_TOKEN_PREFIX + (await hashToken(token));
}

export function mcpTokenExpiry(): number {
  return Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC;
}

export function isMcpTokenExpired(expiresAt: number): boolean {
  return (
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= Math.floor(Date.now() / 1000)
  );
}

/**
 * The store entry for a token issued by an earlier DomBot (the desktop's
 * mcp-tokens.json), so a host's storage migration can keep the pairing. Runs
 * before hydration, hence returns the raw entry rather than writing it.
 */
export async function legacyTokenEntry(
  info: AuthInfo,
): Promise<{ key: string; value: StoredToken }> {
  return {
    key: await mcpTokenKey(info.token),
    value: {
      clientId: info.clientId,
      clientName: String(info.extra?.clientName ?? info.clientId),
      scopes: info.scopes ?? [],
      pairedAt: Number(info.extra?.pairedAt ?? 0),
      expiresAt: info.expiresAt ?? mcpTokenExpiry(),
    },
  };
}

/** Older stores and imported backups can contain a reusable client secret.
 * Keep existing finite deadlines. Allow one token lifetime to rotate legacy clients. */
export async function upgradeClientRecord(key: string, raw: unknown) {
  if (
    !key.startsWith('client:') ||
    !raw ||
    typeof raw !== 'object' ||
    !('client_secret' in raw) ||
    typeof raw.client_secret !== 'string'
  )
    return;
  const { client_secret, ...metadata } = raw as Record<string, unknown> & {
    client_secret: string;
  };
  const deadline = metadata.client_secret_expires_at;
  return {
    ...metadata,
    client_secret: { sha256: await sha256Hex(client_secret) },
    client_secret_expires_at:
      typeof deadline === 'number' && deadline > 0
        ? deadline
        : mcpTokenExpiry(),
  };
}

/** Existing overlong reader tokens expire at the cap from first pairing. */
export function effectiveMcpExpiry(
  token: Pick<StoredToken, 'expiresAt' | 'pairedAt' | 'scopes'>,
) {
  if (
    !Number.isSafeInteger(token.pairedAt) ||
    token.pairedAt > Date.now() ||
    !Number.isSafeInteger(token.expiresAt)
  )
    return 0;
  return Math.min(
    token.expiresAt,
    Math.floor(token.pairedAt / 1000) + mcpGrantLifetimeSeconds(token.scopes),
  );
}
