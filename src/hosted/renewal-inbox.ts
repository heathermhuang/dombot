import { renewalMailText } from '../../hosted/email';
import { parseRenewalLines } from '../shared/renewal-evidence';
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
  const { id, token } = target;
  const configured = await workspaceFor(env, id);
  if (!configured) return reject();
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
    return reject();
  const parsed = await renewalMailText(message).catch(() => null);
  if (!parsed) return reject();
  const rows = parseRenewalLines(parsed.text, parsed.at);
  if (!rows.length) return reject();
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
  if (!res.ok) return reject();
}
