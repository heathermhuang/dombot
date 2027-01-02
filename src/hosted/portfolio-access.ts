import { z } from 'zod';
const scope = z.array(z.union([z.literal('*'), z.string().uuid()])).max(1000);
export function portfolioScope(raw?: string): string[] {
  try {
    return scope.parse(JSON.parse(raw ?? '[]'));
  } catch {
    return [];
  }
}
export function inPortfolioScope(ids: readonly string[], workspace: string) {
  return !!workspace && (ids.includes('*') || ids.includes(workspace));
}
