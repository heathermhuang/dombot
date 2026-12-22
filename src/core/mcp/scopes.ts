import { toolScope } from '../../shared/mcp-tool-scopes';
export { HOSTED_SCOPES } from '../../shared/mcp-tool-scopes';

export function permitsTool(name: string, scopes: readonly string[]): boolean {
  const scope = toolScope(name);
  return scope !== undefined && scopes.includes(scope);
}
