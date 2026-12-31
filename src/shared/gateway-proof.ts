import { MANAGED_SCOPES } from './mcp-tool-scopes';
import { sha256 } from './sha256';
import { encodeHex } from './hex';
import { SignJWT, jwtVerify, decodeJwt } from 'jose';
import { salesAdmissionSchema, type SalesAdmission } from './sales-admission';
import { z } from 'zod';

export const MCP_DELEGATION_TOKEN = 'gateway-mcp-delegation';
const mcpToolsSchema = z
  .array(z.string().regex(/^[a-z][a-z0-9_]{0,79}$/))
  .max(80);
const mcpSchema = z.object({
  generation: z.number().int().positive().safe().optional(),
  clientId: z.string().uuid(),
  scopes: z
    .array(z.enum(MANAGED_SCOPES))
    .min(1)
    .max(3)
    .refine((s) => new Set(s).size === s.length),
  expiresAt: z.number().int().positive(),
});
export type McpDelegation = z.infer<typeof mcpSchema>;

export const PROOF_HEADER = 'x-dombot-gateway-proof';
const encoder = new TextEncoder();
async function fingerprint(request: Request): Promise<string> {
  const url = new URL(request.url);
  const bytes =
    request.method === 'GET' || request.method === 'HEAD'
      ? new Uint8Array()
      : new Uint8Array(await request.clone().arrayBuffer());
  const digest = await sha256(bytes);
  return `${request.method} ${url.pathname}${url.search} ${encodeHex(digest)}`;
}

export async function signGatewayRequest(
  secret: string,
  workspace: string,
  owner: string | null,
  request: Request,
  sales?: SalesAdmission,
  mcp?: McpDelegation,
  mcpGeneration?: number,
  mcpTools?: string[],
): Promise<string> {
  if (secret.length < 32) throw new Error('Gateway key is not configured');
  if (mcp && (owner !== null || sales)) throw Error('Invalid MCP delegation');
  if (
    mcpGeneration !== undefined &&
    (sales || mcp || !Number.isSafeInteger(mcpGeneration) || mcpGeneration < 1)
  )
    throw Error('Invalid MCP generation');
  return new SignJWT({
    ...(mcpGeneration !== undefined ? { version: 4, mcpGeneration } : {}),
    owner,
    ...(mcpTools ? { mcpTools: mcpToolsSchema.parse(mcpTools) } : {}),
    request: await fingerprint(request),
    ...(sales ? { version: 2, sales: salesAdmissionSchema.parse(sales) } : {}),
    ...(mcp ? { version: 3, mcp: mcpSchema.parse(mcp) } : {}),
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('domains-gateway')
    .setAudience(workspace)
    .setIssuedAt()
    .setExpirationTime('30s')
    .sign(encoder.encode(secret));
}

export async function verifyGatewayRequest(
  secret: string,
  workspace: string,
  request: Request,
  rejected?: (reason: string) => void,
): Promise<{
  owner: string | null;
  sales?: SalesAdmission;
  mcp?: McpDelegation;
  mcpGeneration?: number;
  mcpTools?: string[];
} | null> {
  if (!secret || secret.length < 32 || !workspace) return null;
  const token = request.headers.get(PROOF_HEADER);
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, encoder.encode(secret), {
      algorithms: ['HS256'],
      issuer: 'domains-gateway',
      audience: workspace,
      maxTokenAge: '35s',
      // Gateway and coordinator run on separate Cloudflare hosts. A small
      // clock offset must not reject a correctly signed request as future-issued.
      // exp still bounds its lifetime to 30 + 5 seconds.
      clockTolerance: 5,
    });
    if (payload.request !== (await fingerprint(request))) return null;
    if (payload.owner !== null && typeof payload.owner !== 'string')
      return null;
    const mcpTools =
      payload.mcpTools === undefined
        ? {}
        : { mcpTools: mcpToolsSchema.parse(payload.mcpTools) };
    if (payload.version === 4) {
      const generation = payload.mcpGeneration;
      if (
        typeof generation !== 'number' ||
        !Number.isSafeInteger(generation) ||
        generation < 1 ||
        payload.mcp !== undefined ||
        payload.sales !== undefined
      )
        return null;
      return {
        owner: payload.owner as string | null,
        mcpGeneration: generation,
        ...mcpTools,
      };
    }
    if (payload.mcpGeneration !== undefined) return null;
    if (payload.version === 3) {
      const mcp = mcpSchema.safeParse(payload.mcp);
      if (
        !mcp.success ||
        payload.owner !== null ||
        payload.sales !== undefined ||
        new URL(request.url).pathname !== '/mcp' ||
        !['GET', 'POST', 'DELETE'].includes(request.method) ||
        request.headers.get('authorization') !==
          `Bearer ${MCP_DELEGATION_TOKEN}` ||
        mcp.data.expiresAt <= Math.floor(Date.now() / 1000)
      )
        return null;
      return { owner: null, mcp: mcp.data, ...mcpTools };
    }
    if (payload.mcp !== undefined) return null;
    if (payload.version === 2) {
      const sales = salesAdmissionSchema.safeParse(payload.sales);
      if (!sales.success) return null;
      return { owner: payload.owner as string | null, sales: sales.data };
    }
    if (payload.sales !== undefined || payload.version !== undefined)
      return null;
    return { owner: payload.owner as string | null, ...mcpTools };
  } catch (error) {
    let reason = 'invalid';
    if (error && typeof error === 'object' && 'code' in error) {
      if (error.code === 'ERR_JWT_EXPIRED') reason = 'expired';
      if (error.code === 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED')
        reason = 'signature';
      if (error.code === 'ERR_JWT_CLAIM_VALIDATION_FAILED') {
        reason = 'claims';
        try {
          const issuedAt = decodeJwt(token).iat;
          if (
            typeof issuedAt === 'number' &&
            issuedAt > Math.floor(Date.now() / 1000)
          )
            reason = 'issued_in_future';
        } catch {
          /* No untrusted claims or tokens enter diagnostics. */
        }
      }
    }
    rejected?.(reason);
    return null;
  }
}

/** Internal delegation is authenticated separately from public OAuth tokens.
 * It authorizes only the tenant MCP resource and never browser/owner APIs. */
export async function delegatedMcpAuth(
  request: Request,
  env: {
    DOMBOT_AUTH?: string;
    DOMBOT_GATEWAY_SECRET?: string;
    DOMBOT_WORKSPACE_ID?: string;
    DOMBOT_PUBLIC_BASE_PATH?: string;
  },
) {
  if (env.DOMBOT_AUTH !== 'gateway') return null;
  const admission = await verifyGatewayRequest(
    env.DOMBOT_GATEWAY_SECRET ?? '',
    env.DOMBOT_WORKSPACE_ID ?? '',
    request,
  );
  if (!admission?.mcp) return null;
  return {
    token: MCP_DELEGATION_TOKEN,
    clientId: admission.mcp.clientId,
    scopes: [...admission.mcp.scopes],
    expiresAt: admission.mcp.expiresAt,
    resource: new URL(
      new URL(request.url).origin +
        (env.DOMBOT_PUBLIC_BASE_PATH ?? '') +
        '/mcp',
    ),
  };
}

/** A public edge key can admit only anonymous sales requests, never owners. */
export async function verifyTenantAdmission(
  env: {
    DOMBOT_GATEWAY_SECRET?: string;
    DOMBOT_SALES_EDGE_SECRET?: string;
    DOMBOT_WORKSPACE_ID?: string;
  },
  request: Request,
  rejected?: (reason: string) => void,
) {
  const main = await verifyGatewayRequest(
    env.DOMBOT_GATEWAY_SECRET ?? '',
    env.DOMBOT_WORKSPACE_ID ?? '',
    request,
    rejected,
  );
  if (main) return main;
  const edge = await verifyGatewayRequest(
    env.DOMBOT_SALES_EDGE_SECRET ?? '',
    env.DOMBOT_WORKSPACE_ID ?? '',
    request,
  );
  return edge?.owner === null && edge.sales?.purpose === 'sales-public'
    ? edge
    : null;
}
