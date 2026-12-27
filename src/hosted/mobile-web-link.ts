import { z } from 'zod';
import { agentReadySetupLink } from '../agent-readiness/setup-link';
import { saleDomainSchema } from '../shared/hosted-sales';

const workspace = z.uuid();
const listing = z.uuid();
const holding = z.string().min(1).max(420);
const task = z.enum([
  'holding',
  'renew',
  'transfer',
  'url-forwarding',
  'email-forwarding',
  'registrar',
  'bulk',
  'listing',
  'preview',
  'readiness',
  'dns',
]);
export const mobileWebPath = '/mobile/v1/open';

export function mobileWebLink(query: URLSearchParams) {
  const scope = workspace.safeParse(query.get('workspace'));
  const name = saleDomainSchema.safeParse(query.get('domain'));
  const action = task.safeParse(query.get('task'));
  const id = listing.safeParse(query.get('listing'));
  const key = holding.safeParse(query.get('holding'));
  const account = z.string().min(1).max(100).safeParse(query.get('account'));
  if (!scope.success || !name.success || !action.success) return null;
  const base = '/w/' + scope.data + '/';
  const domain = encodeURIComponent(name.data);
  let path: string;
  switch (action.data) {
    case 'readiness':
      path = '/account/readiness/' + domain + '?goal=sale';
      break;
    case 'preview':
      if (!id.success) return null;
      path = base + 'sales/listings/' + id.data + '/preview';
      break;
    case 'listing':
      path = id.success
        ? base + '#/sales/listings/' + id.data
        : agentReadySetupLink(name.data, 'sale');
      break;
    case 'dns':
      if (!id.success) return null;
      path = base + '#/sales/listings/' + id.data + '/setup?view=for-sale';
      break;
    case 'registrar':
      if (!account.success) return null;
      path =
        base +
        '#/settings?tab=registrars&account=' +
        encodeURIComponent(account.data);
      break;
    default:
      if (!key.success) return null;
      path =
        base +
        '#/?' +
        new URLSearchParams({
          q: name.data,
          holding: key.data,
          task: action.data,
        });
  }
  return { workspace: scope.data, path };
}
