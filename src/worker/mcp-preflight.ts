import { hasCurrentConsent } from '../shared/mcp-tool-scopes';
import { z } from 'zod';
import {
  isMcpEnabled,
  effectiveMcpExpiry,
  isMcpTokenExpired,
  mcpTokenKey,
  mcpGenerationPrefix,
  MCP_ENABLED_KEY,
} from '../core/mcp/storage-contract';
import { MCP_NAMESPACE, SETTINGS_NAMESPACE } from '../core/storage/names';
import { parseRootSecret } from './keys';
import { openTenantDocuments } from './storage/d1-doc-store';
import {
  delegatedMcpAuth,
  verifyGatewayRequest,
} from '../shared/gateway-proof';

/** Reject unpaired callers before the coordinator's stateful request queue.
 * Read at most the enable flag and one hashed token row, never the portfolio
 * or registrar credentials. The core rechecks both under its lock, so a
 * concurrent disable/revoke cannot be bypassed by a successful preflight. */
export async function mcpPreflight(
  request: Request,
  env: Env,
): Promise<Response | null> {
  if (new URL(request.url).pathname !== '/mcp') return null;
  const resource =
    new URL(request.url).origin + env.DOMBOT_PUBLIC_BASE_PATH + '/mcp';
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'WWW-Authenticate',
    'Cache-Control': 'no-store',
  };
  if (request.method === 'OPTIONS')
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers':
          'Authorization, Content-Type, Mcp-Protocol-Version',
      },
    });
  const fail = () =>
    Response.json(
      { error: 'invalid_token' },
      {
        status: 401,
        headers: {
          ...cors,
          'WWW-Authenticate': `Bearer error="invalid_token", resource_metadata="${resource.replace(/\/mcp$/, '')}/.well-known/oauth-protected-resource/mcp"`,
        },
      },
    );
  const match = /^Bearer ([a-f0-9]{64})$/i.exec(
    request.headers.get('authorization') ?? '',
  );
  const delegated = await delegatedMcpAuth(request, env);
  if (!match && !delegated) return fail();
  const { store } = await openTenantDocuments(
    env.DB,
    parseRootSecret(env.DOMBOT_SECRET),
  );
  if (!isMcpEnabled(await store.get(SETTINGS_NAMESPACE, MCP_ENABLED_KEY)))
    return Response.json(
      { error: 'MCP server is disabled' },
      { status: 404, headers: cors },
    );
  if (delegated) return null;
  let prefix = '';
  if (env.DOMBOT_AUTH === 'gateway') {
    const proof = await verifyGatewayRequest(
      env.DOMBOT_GATEWAY_SECRET ?? '',
      env.DOMBOT_WORKSPACE_ID ?? '',
      request,
    );
    if (!proof?.mcpGeneration) return fail();
    prefix = mcpGenerationPrefix(proof.mcpGeneration);
  }
  const token = z
    .object({
      expiresAt: z.number(),
      pairedAt: z.number(),
      resource: z.string(),
      scopes: z.array(z.string()),
      consentVersion: z.number().optional(),
    })
    .safeParse(
      await store.get(MCP_NAMESPACE, prefix + (await mcpTokenKey(match![1]))),
    );
  if (
    !token.success ||
    !hasCurrentConsent(token.data.scopes, token.data.consentVersion) ||
    isMcpTokenExpired(effectiveMcpExpiry(token.data)) ||
    token.data.resource !== resource
  )
    return fail();
  return null;
}
