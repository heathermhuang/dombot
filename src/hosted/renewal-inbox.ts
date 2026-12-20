import { renewalMailText } from '../../hosted/email';
import { z } from 'zod';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import {
  candidateSchema,
  type Candidate,
  parseRenewalLines,
} from '../shared/renewal-evidence';
import { PROOF_HEADER, signGatewayRequest } from '../shared/gateway-proof';
import { workspaceFor, workspaceKey, workspaceService } from './workspaces';
import { Accounts } from './accounts';
import { receiveSalesReply } from './sales-relay';

export function receiptTarget(to: string, base: string | undefined) {
  const [local, domain] = base?.toLowerCase().split('@') ?? [];
  if (!local || !domain || local.length > 5) return null;
  const address = to.toLowerCase();
  if (!address.startsWith(local + '+r') || !address.endsWith('@' + domain))
    return null;
  const match =
    /^([a-f0-9]{8})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{12})([a-f0-9]{24})$/.exec(
      address.slice(local.length + 2, -domain.length - 1),
    );
  if (!match) return null;
  return { id: match.slice(1, 6).join('-'), token: match[6] };
}
export async function receiveAccountEmail(
  message: ForwardableEmailMessage,
  env: HostedEnv,
  ctx: ExecutionContext,
) {
  const target = receiptTarget(message.to, env.SALES_RELAY_ADDRESS);
  if (!target) return receiveSalesReply(message, env, ctx);
  const reject = () =>
    message.setReject(
      'Renewal inbox unavailable or no supported renewal lines.',
    );
  if (env.SALES_RELAY_ENABLED !== 'true' || message.rawSize > 262144)
    return reject();
  const parsed = await renewalMailText(message).catch(() => null);
  if (!parsed) return reject();
  const rows = parseRenewalLines(parsed.text, parsed.at);
  if (!rows.length) return reject();
  if (!(await stage(env, target, rows))) return reject();
}
async function stage(
  env: HostedEnv,
  target: { id: string; token: string },
  rows: Candidate[],
) {
  const { id, token } = target;
  const configured = await workspaceFor(env, id);
  if (!configured) return false;
  const user = await env.CONTROL_DB.prepare(
    'SELECT u.id FROM users u JOIN workspaces w ON u.workspace_id=w.id WHERE w.id=? AND w.enabled=1 AND NOT EXISTS(SELECT 1 FROM closure_requests WHERE workspace_id=w.id)',
  )
    .bind(id)
    .first<{ id: string }>();
  if (
    !user ||
    !(await new Accounts(env.CONTROL_DB, env.AUTH_PEPPER).rateLimit(
      'receipt:' + id,
      30,
    ))
  )
    return false;
  // Only the fixed staging operation is available to inbound mail. The owner
  // must confirm the exact holding, amount, currency and date in the product.
  const request = new Request(
    'https://workspace.internal/api/renewalEvidence',
    {
      method: 'POST',
      headers: {
        Origin: 'https://workspace.internal',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ args: [{ action: 'receive', token, rows }] }),
    },
  );
  request.headers.set(
    PROOF_HEADER,
    await signGatewayRequest(await workspaceKey(env, id), id, user.id, request),
  );
  const res = await workspaceService(env, configured.binding).fetch(request);
  await res.body?.cancel();
  return res.ok;
}

const capture = z
  .object({
    inbox: z.string().max(254),
    at: z.number().int().positive().safe(),
    years: z.literal(1),
    currency: z.string().regex(/^[A-Z]{3}$/),
    rows: z
      .array(
        z
          .object({ name: z.string().max(253), amount: z.number().positive() })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

// A private inbox is a revocable suggestion capability. No cookies, no
// customer-selected RPC method, and no indication which holdings matched.
export async function receiveCapture(request: Request, env: HostedEnv) {
  const decline = () =>
    Response.json(
      { error: 'Unable to accept renewal suggestions.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  if (
    env.SALES_RELAY_ENABLED !== 'true' ||
    new URL(request.url).origin !== env.CANONICAL_ORIGIN ||
    request.headers.has('Cookie') ||
    request.headers.has('Authorization') ||
    request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !==
      'application/json' ||
    !request.body
  )
    return decline();
  const parsed = await readBoundedUtf8(request.body, 16384)
    .then((text) => capture.safeParse(JSON.parse(text)))
    .catch(() => null);
  if (!parsed?.success) return decline();
  const { at, currency, inbox, rows } = parsed.data;
  const now = Date.now(),
    target = receiptTarget(inbox, env.SALES_RELAY_ADDRESS);
  if (
    !target ||
    at > now + 30000 ||
    now - at > 300000 ||
    new Set(rows.map((r) => r.name)).size !== rows.length
  )
    return decline();
  const suggestions = z
    .array(candidateSchema)
    .safeParse(
      rows.map((r) => ({
        name: r.name,
        record: { kind: 'snapshot', at, currency, amount: r.amount },
      })),
    );
  if (!suggestions.success) return decline();
  if (
    !(await new Accounts(env.CONTROL_DB, env.AUTH_PEPPER).rateLimit(
      'capture:' + (request.headers.get('CF-Connecting-IP') ?? 'unknown'),
      60,
    ))
  )
    return decline();
  if (!(await stage(env, target, suggestions.data).catch(() => false)))
    return decline();
  return new Response(null, {
    status: 202,
    headers: { 'Cache-Control': 'no-store' },
  });
}
