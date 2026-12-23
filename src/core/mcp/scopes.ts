import { toolScope } from '../../shared/mcp-tool-scopes';
export { HOSTED_SCOPES } from '../../shared/mcp-tool-scopes';

export function permitsTool(name: string, scopes: readonly string[]): boolean {
  // Enabling a configured registrar immediately refreshes it.
  if (name === 'registrar_set_enabled' && !scopes.includes('portfolio:sync'))
    return false;
  const scope = toolScope(name);
  return scope !== undefined && scopes.includes(scope);
}
