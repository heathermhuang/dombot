import { requiresOwnerTransaction } from '../shared/owner-transaction';
import { toolScope } from '../shared/mcp-tool-scopes';
import { z } from 'zod';

const policySchema = z.record(
  z.string(),
  z
    .object({
      // No policy grants OAuth scope. This is an additional restriction only.
      allowedTools: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,79}$/)).max(80),
      accountIds: z.array(z.string().min(1).max(120)).max(100).default([]),
    })
    .strict(),
);
const fallback = {
  allowedTools: [
    'folder_list',
    'portfolio_query',
    'domain_history',
    'portfolio_alerts',
    'registrar_list',
  ],
  accountIds: [],
};
export function workspaceMcpPolicy(workspace: string, raw?: string) {
  if (!raw) return fallback;
  try {
    const parsed = policySchema.safeParse(JSON.parse(raw));
    if (parsed.success && Object.hasOwn(parsed.data, workspace))
      return parsed.data[workspace];
  } catch {
    // Invalid policy never unlocks tools outside the cached read subset.
  }
  return fallback;
}

export function workspaceMcpTools(workspace: string, raw?: string) {
  return workspaceMcpPolicy(workspace, raw).allowedTools.filter(
    (name) =>
      toolScope(name) && !requiresOwnerTransaction(name, { locked: true }),
  );
}
export function mcpPolicyDenial(
  body: unknown,
  workspace: string,
  raw?: string,
  grantedScopes?: readonly string[],
): string | null {
  if (Array.isArray(body)) return 'Batch MCP requests are not supported';
  if (!body || typeof body !== 'object') return null;
  const rpc = body as {
    method?: unknown;
    params?: { name?: unknown; arguments?: { accountId?: unknown } };
  };
  if (rpc.method !== 'tools/call') return null;
  const name = rpc.params?.name;
  if (typeof name !== 'string') return 'Invalid tool request';
  const scope = toolScope(name);
  if (!scope) return 'Unknown tool. Update the hosted tool policy before use.';
  if (scope === 'domains:spend' && !grantedScopes?.includes('domains:spend'))
    return 'Paid registrar operations require individual owner approval. This connection’s spending budget is zero.';
  if (grantedScopes && !grantedScopes.includes(scope))
    return 'This tool requires a separate permission. Reconnect to review access.';
  const policy = workspaceMcpPolicy(workspace, raw);
  if (!policy.allowedTools.includes(name))
    return 'This tool is outside this workspace’s agent access policy';
  if (
    policy.accountIds.length &&
    ![
      'registrar_list',
      'folder_list',
      'folder_create',
      'folder_rename',
      'folder_order_set',
      'folder_delete',
    ].includes(name)
  ) {
    const id = rpc.params?.arguments?.accountId;
    const scoped = new Set([
      'domain_get',
      'domain_dns_get',
      'domain_nameservers_get',
      'domain_contacts_get',
      'domain_dnssec_get',
      'domain_email_forwarding_get',
      'domain_url_forwarding_get',
      'domain_renewal_price',
      'registrar_test',
      'registrar_domains',
      'registrar_sync',
      'registrar_pricing',
      'registrar_check_availability',
      'domain_dns_set',
      'domain_nameservers_set',
      'domain_nameservers_reset',
      'domain_contacts_set',
      'domain_set_privacy',
      'domain_set_autorenew',
      'domain_set_lock',
      'domain_email_forwarding_set',
      'domain_url_forwarding_set',
      'domain_auth_code_get',
    ]);
    // Portfolio-wide aggregation cannot be scoped by an account selector.
    if (
      !scoped.has(name) ||
      typeof id !== 'string' ||
      !policy.accountIds.includes(id)
    )
      return 'Choose an explicitly permitted registrar account for this tool';
  }
  if (requiresOwnerTransaction(name, rpc.params?.arguments))
    return 'This operation requires individual owner approval in the portfolio.';
  return null;
}
