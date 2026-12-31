import { describe, it, expect } from 'vitest';
import { mcpPolicyDenial } from './mcp-policy';
const rpc = (name: string) => ({
  method: 'tools/call',
  params: {
    name,
    arguments: { accountId: 'owned-account' },
    scopes: ['domains:spend'],
  },
});
describe('explicit upstream paid MCP permission', () => {
  it.each([
    'domain_renew',
    'registrar_register_domain',
    'registrar_transfer_domain',
  ])(
    'requires persisted paid consent for %s, never request-supplied scopes',
    (name) => {
      expect(mcpPolicyDenial(rpc(name), 'owner')).toMatch(
        /spending budget is zero/,
      );
      expect(
        mcpPolicyDenial(rpc(name), 'owner', undefined, [
          'portfolio:read',
          'domains:write',
        ]),
      ).toMatch(/spending budget is zero/);
      expect(
        mcpPolicyDenial(rpc(name), 'owner', undefined, ['domains:spend']),
      ).toMatch(/outside/);
    },
  );
  it('retains restrictive operator policy even with explicit paid consent', () => {
    const policy = JSON.stringify({
      owner: { allowedTools: ['folder_list'], accountIds: [] },
    });
    expect(
      mcpPolicyDenial(rpc('domain_renew'), 'owner', policy, ['domains:spend']),
    ).toMatch(/outside/);
  });
});

it.each(['unclassified_fixture', 'constructor', 'toString'])(
  'rejects unknown tools even with paid consent (%s)',
  (name) => {
    expect(
      mcpPolicyDenial(rpc(name), 'owner', undefined, ['domains:spend']),
    ).toContain('Unknown tool');
  },
);

describe('workspace policy defaults', () => {
  it.each([
    undefined,
    '',
    'bad JSON',
    '{}',
    '{"owner":{}}',
    '{"other":{"allowedTools":["folder_create"]}}',
    '{"owner":{"allowedTools":["folder_create"],"accountId":[]}}',
  ])('limits missing or invalid policy to safe cached reads (%s)', (raw) => {
    for (const name of ['folder_list', 'portfolio_query'])
      expect(
        mcpPolicyDenial(rpc(name), 'owner', raw, ['portfolio:read']),
      ).toBeNull();
    for (const name of [
      'folder_create',
      'domain_get',
      'registrar_sync',
      'domain_renew',
    ])
      expect(
        mcpPolicyDenial(rpc(name), 'owner', raw, [
          'portfolio:read',
          'domains:write',
          'domains:spend',
        ]),
      ).toBeTruthy();
  });

  it('intersects explicit workspace policy with persisted permissions', () => {
    const raw = JSON.stringify({
      owner: { allowedTools: ['folder_create', 'folder_list'] },
    });
    expect(
      mcpPolicyDenial(rpc('folder_create'), 'owner', raw, ['portfolio:read']),
    ).toBeTruthy();
    expect(
      mcpPolicyDenial(rpc('folder_create'), 'owner', raw, ['domains:write']),
    ).toBeNull();
    expect(
      mcpPolicyDenial(rpc('portfolio_query'), 'owner', raw, ['portfolio:read']),
    ).toBeTruthy();
    expect(
      mcpPolicyDenial(rpc('folder_create'), 'other', raw, ['domains:write']),
    ).toBeTruthy();
  });
});

it.each([
  'domain_dns_set',
  'domain_set_lock',
  'domain_transfer_out_approve',
  'market_sale_auth_code_set',
  'domain_renew',
])('requires a transaction even when %s is explicitly allowed', (name) => {
  const policy = JSON.stringify({ owner: { allowedTools: [name] } });
  expect(
    mcpPolicyDenial(rpc(name), 'owner', policy, [
      'domains:write',
      'domains:spend',
    ]),
  ).toMatch(/owner|zero/);
});
