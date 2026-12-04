import { scanDomain } from './scan';

export const agentReadySetupPath = '/account/setup/agent-ready';
export const agentReadySitemapPath = agentReadySetupPath + '/sitemap';
export const agentReadySitemapVerifyPath = agentReadySitemapPath + '/verify';
const tasks = [
  'domain',
  'content',
  'crawlers',
  'discovery',
  'sale',
  'connect',
  'add',
] as const;
export type ReadinessTask = (typeof tasks)[number];

export function agentReadySetupLink(domain: string, task: ReadinessTask) {
  return agentReadySetupPath + '?' + new URLSearchParams({ domain, task });
}

export function parseAgentReadySetup(input: unknown) {
  if (
    typeof input !== 'string' ||
    input.length > 1400 ||
    !input.startsWith(agentReadySetupPath + '?') ||
    /[\\\r\n#]/u.test(input)
  )
    return null;
  const params = new URLSearchParams(
    input.slice(agentReadySetupPath.length + 1),
  );
  const raw = params.get('domain');
  const task = tasks.find((value) => value === params.get('task'));
  if (!raw || raw.length > 253 || !task || [...params].length !== 2)
    return null;
  try {
    const domain = scanDomain(raw);
    return { domain, task, next: agentReadySetupLink(domain, task) };
  } catch {
    return null;
  }
}
