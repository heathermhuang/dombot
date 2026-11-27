import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';

export const MCP_ENABLED_KEY = 'mcpEnabled';
export const MCP_TOKEN_PREFIX = 'token:';
export const TOKEN_TTL_SEC = 365 * 24 * 60 * 60;

/** Only an explicitly enabled setting admits MCP requests. */
export function isMcpEnabled(value: unknown): boolean {
  return value === true;
}

/** A token record — keyed by the token's hash, never the token itself. */
export interface StoredToken {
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
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function mcpTokenKey(token: string): Promise<string> {
  return MCP_TOKEN_PREFIX + (await hashToken(token));
}

export function mcpTokenExpiry(): number {
  return Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC;
}

export function isMcpTokenExpired(expiresAt: number): boolean {
  return expiresAt < Math.floor(Date.now() / 1000);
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
