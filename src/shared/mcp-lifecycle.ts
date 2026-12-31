// Shared and tenant-local grants cover the entire portfolio. Replacing or
// removing an existing credential therefore requires portfolio-wide consent.
export function replacesMcpAuthority(method: string) {
  return [
    'saveRegistrarCredentials',
    'removeRegistrarAccount',
    'saveMarketCredentials',
    'linkMarketAccount',
    'removeMarketAccount',
    'importData',
  ].includes(method);
}

export function managesMcpAuthority(method: string) {
  return [
    'listMcpClients',
    'revokeMcpClient',
    'listPendingApprovals',
    'resolveApproval',
  ].includes(method);
}

export const MCP_GENERATION_RECEIPT = 'X-DomBot-Mcp-Generation';
