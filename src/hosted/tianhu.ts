import { z } from 'zod';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { domainPattern } from '../shared/renewal-evidence';
import { PROOF_HEADER, verifyGatewayRequest } from '../shared/gateway-proof';
import { workspaceKey } from './workspaces';

const envelope = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.literal(1),
  error: z.never().optional(),
  result: z.object({
    isError: z.literal(false).optional(),
    content: z
      .array(
        z.object({
          type: z.literal('text'),
          text: z.string(),
        }),
      )
      .length(1),
  }),
});
const quote = z.object({
  code: z.literal(200),
  data: z.object({
    domain: domainPattern.optional(),
    premium: z.enum(['true', 'false']),
    renew_usd: z
      .number()
      .positive()
      .max(1_000_000)
      .refine((n) => Number(n.toFixed(2)) === n)
      .nullish(),
  }),
});

// Only domain_pricing carries a name-specific premium flag. The provider
// doesn't echo a name on all responses, so never batch or correlate by order.
export async function lookupTianhu(domain: string, key: string) {
  const response = await fetch('https://api.tian.hu/mcp', {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(6000),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'X-Api-Key': key,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'domain_pricing', arguments: { domain } },
    }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('Lookup unavailable');
  }
  const body = await readBoundedUtf8(response.body, 16384);
  const events = body.split(/\r?\n/).filter((line) => line.startsWith('data:'));
  const rpc = envelope.parse(
    JSON.parse(events.length === 1 ? events[0].slice(5) : body),
  );
  const { data } = quote.parse(JSON.parse(rpc.result.content[0].text));
  if (data.domain !== undefined && data.domain !== domain)
    throw Error('Mismatched domain');
  return { premium: data.premium === 'true', renewal: data.renew_usd ?? null };
}

export async function tianhuInternal(
  request: Request,
  env: HostedEnv,
  workspace: string,
) {
  const denied = () => new Response(null, { status: 403 });
  if (
    request.method !== 'POST' ||
    new URL(request.url).origin !== 'https://directory.internal' ||
    !request.headers.has(PROOF_HEADER)
  )
    return denied();
  const key = env.TIANHU_API_KEY;
  if (!key) return new Response(null, { status: 503 });
  try {
    const input = await readBoundedUtf8(request.clone().body, 512);
    const domain = domainPattern.parse(JSON.parse(input));
    const proof = await verifyGatewayRequest(
      await workspaceKey(env, workspace),
      workspace,
      request,
    );
    if (!proof || proof.owner !== null || proof.sales || proof.mcp)
      return denied();
    const enabled = await env.CONTROL_DB.prepare(
      'SELECT 1 FROM workspaces w WHERE id=? AND enabled=1 AND NOT EXISTS(SELECT 1 FROM closure_requests c WHERE c.workspace_id=w.id)',
    )
      .bind(workspace)
      .first();
    if (!enabled) return denied();
    return Response.json(await lookupTianhu(domain, key), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
