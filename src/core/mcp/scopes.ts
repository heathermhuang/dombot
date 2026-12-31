import { toolScope } from '../../shared/mcp-tool-scopes';
export { HOSTED_SCOPES } from '../../shared/mcp-tool-scopes';

export function permitsTool(name: string, scopes: readonly string[]): boolean {
  // Both operations combine management with a live provider refresh.
  if (
    (name === 'registrar_set_enabled' || name === 'market_sync') &&
    !scopes.includes('portfolio:sync')
  )
    return false;
  const scope = toolScope(name);
  return scope !== undefined && scopes.includes(scope);
}
