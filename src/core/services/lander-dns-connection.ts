import type { RegistrarCredentials } from '@aoxborrow/registrar-client';
import type { DocReadGuard } from '../storage/doc-store';
import { accountById, registrarRouteSnapshot } from './accounts';
import { getStoredCredentials } from './credentials';
import { captureRoutedRegistrarAuthority } from './registrar-authority';
import { isRegistrarEnabled } from './registrar-state';
import { sendThroughProxy } from './proxy-transport';
import { withRequestAdmission } from './request-admission';

export class LanderDnsError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly uncertain = false,
  ) {
    super(message);
  }
}

export interface LanderDnsGuard extends DocReadGuard {
  rejection?(): Promise<LanderDnsError>;
  onAdmitted?(): void;
}

export function expiredDnsLease(): LanderDnsError {
  return new LanderDnsError(
    'DNS_LEASE',
    'The connection lease is no longer valid. No DNS request was sent.',
  );
}

/** These errors are raised by admission before dispatch, or by a stale read. */
export function isDnsAdmissionError(error: unknown): error is LanderDnsError {
  return (
    error instanceof LanderDnsError &&
    ['DNS_CONNECTION', 'DNS_LEASE', 'DNS_PUBLICATION'].includes(error.code)
  );
}

/** Keep one authority for a provider instance, including its snapshot and readback. */
export function landerDnsConnection(
  accountId: string,
  provider: 'cloudflare' | 'dynadot',
  configured: (credentials: RegistrarCredentials) => boolean,
  accountError: string,
  fetcher: typeof fetch,
  admission?: LanderDnsGuard,
) {
  const resolve = () => {
    const account = accountById(accountId);
    const credentials = getStoredCredentials(accountId);
    if (
      account.registrar !== provider ||
      !isRegistrarEnabled(accountId) ||
      !configured(credentials)
    )
      throw new LanderDnsError('DNS_ACCOUNT', accountError);
    return { account, credentials };
  };
  const captureAuthority = async () => {
    const { account, credentials } = resolve();
    const route = registrarRouteSnapshot(account);
    const authority = await captureRoutedRegistrarAuthority(accountId, route);
    return { credentials, proxy: route.proxy, authority };
  };
  let captured: ReturnType<typeof captureAuthority> | undefined;
  const capture = () => (captured ??= captureAuthority());
  async function requireCurrent(guard?: LanderDnsGuard) {
    const selected = await capture();
    if (!(await selected.authority?.isCurrent([], guard).catch(() => false))) {
      if (guard && !(await guard.isCurrent().catch(() => false)))
        throw (await guard.rejection?.()) ?? expiredDnsLease();
      throw new LanderDnsError(
        'DNS_CONNECTION',
        'The DNS account connection changed. Review the current account before continuing.',
      );
    }
    return selected;
  }
  return {
    // The setup controller uses the saved API key as the long-lived plan identity.
    credentials: () => resolve().credentials,
    capture,
    requireCurrent,
    send: async (input: RequestInfo | URL, init?: RequestInit) => {
      const { proxy } = await capture();
      const admit = async () => {
        const writeGuard =
          (init?.method ?? 'GET') === 'GET' ? undefined : admission;
        await requireCurrent(writeGuard);
        init?.signal?.throwIfAborted();
        writeGuard?.onAdmitted?.();
      };
      return proxy
        ? sendThroughProxy(proxy, String(input), init ?? {}, admit)
        : withRequestAdmission(fetcher, admit)(input, init);
    },
  };
}
