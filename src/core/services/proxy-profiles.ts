import type { RegistrarName } from '@aoxborrow/registrar-client';
import {
  DEFAULT_PROXY_ID,
  PROXIES_NAMESPACE,
  type ProxyProfile,
  type ProxyRoute,
} from '../../shared/proxy';
import {
  captureNamespaceCondition,
  matchPersistedDocuments,
  Namespace,
} from '../storage/namespace';
import { managedProxyFor } from './managed-proxy';
import { serialByKey } from './serial-by-key';

const profiles = new Namespace<ProxyProfile>(PROXIES_NAMESPACE);
const inProfileOrder = serialByKey();

export function getProxyProfile(id = DEFAULT_PROXY_ID): ProxyProfile | null {
  return profiles.get(id) ?? null;
}

export function listProxyProfiles(): ProxyProfile[] {
  return Object.values(profiles.all());
}

export function proxyProfilesLoaded(): boolean {
  return profiles.loaded;
}

export function missingProxyProfile(): Error {
  return new Error(
    'This account uses the fixed IP proxy, but no proxy is configured. Add one in Settings → Proxy.',
  );
}

export function proxyProfileWriteCheck(
  id: string,
  matches: (profile: ProxyProfile) => boolean = () => true,
) {
  return profiles.writeCheck(
    id,
    (value) =>
      !!value &&
      typeof value === 'object' &&
      (value as ProxyProfile).id === id &&
      matches(value as ProxyProfile),
  );
}

/** The route for an account, or null for a direct connection. An account that
 * points at a missing profile fails loudly: it must never quietly go direct
 * from an address the registrar hasn't whitelisted. */
export function accountProxyRoute(account: {
  proxyId?: string | null;
  registrar?: RegistrarName;
}): ProxyRoute | null {
  if (!account.proxyId)
    return account.registrar ? managedProxyFor(account.registrar) : null;
  const profile = getProxyProfile(account.proxyId);
  if (!profile) throw missingProxyProfile();
  return { url: profile.url, ip: profile.egressIp };
}

type ProxyRouteSelection = Parameters<typeof accountProxyRoute>[0];

/** Capture the physical proxy and its projected storage dependency. */
export function proxyRouteSnapshot(
  account: ProxyRouteSelection,
  managedOnly = false,
) {
  const profileId = managedOnly ? null : (account.proxyId ?? null);
  const managed = () =>
    account.registrar ? managedProxyFor(account.registrar) : null;
  const proxy = managedOnly ? managed() : accountProxyRoute(account);
  const checks =
    profileId && proxy
      ? [
          proxyProfileWriteCheck(
            profileId,
            (profile) =>
              profile.url === proxy.url && profile.egressIp === proxy.ip,
          ),
        ]
      : [];
  return {
    proxy,
    profileId,
    checks,
    identity: [
      profileId ? 'profile' : proxy ? 'managed' : 'direct',
      profileId,
      proxy?.url ?? null,
      proxy?.ip ?? null,
    ],
    isHostCurrent: () => {
      if (profileId) return true;
      const current = managed();
      return current?.url === proxy?.url && current?.ip === proxy?.ip;
    },
  };
}

export type ProxyRouteSnapshot = ReturnType<typeof proxyRouteSnapshot>;

export function candidateRouteChanged(): Error {
  return new Error(
    'The connection route changed during validation. Try again.',
  );
}

export async function isProxyRouteCurrent(
  route: ProxyRouteSnapshot,
): Promise<boolean> {
  if (!route.isHostCurrent()) return false;
  if (!route.checks.length) return true;
  const pending = captureNamespaceCondition(...route.checks);
  const matches = pending
    ? Boolean(await (await pending)?.isCurrent())
    : await matchPersistedDocuments(route.checks);
  return matches && route.isHostCurrent();
}

export function withProxyProfileChange<T>(
  id: string | null | undefined,
  change: () => Promise<T>,
): Promise<T> {
  // The queue also covers the single-writer desktop store, which has no CAS.
  return id ? inProfileOrder(id, change) : change();
}

export function writeProxyProfile(profile: ProxyProfile): Promise<void> {
  return withProxyProfileChange(profile.id, () =>
    profiles.set(profile.id, profile),
  );
}

export function prepareProxyProfileRemoval(id: string) {
  return {
    // An already absent profile can still have references from an old release.
    condition: profiles.captureWriteCondition(
      id,
      (value) => value !== undefined,
    ),
    change: profiles.prepareDelete(id, 'durable'),
  };
}

/** Pin every selected row and include newly attached rows in the comparison. */
export async function prepareProxyReferenceRemoval<
  T extends { proxyId?: string | null },
>(store: Namespace<T>, id: string, detached: (account: T) => T) {
  const reachesProfile = (value: unknown): value is T =>
    !!value &&
    typeof value === 'object' &&
    'proxyId' in value &&
    value.proxyId === id;
  const selected = Object.entries(await store.readPersisted()).filter(
    ([, account]) => reachesProfile(account),
  );
  const versions = new Map(
    selected.map(([key, account]) => [key, JSON.stringify(account)]),
  );
  return {
    changes: selected.map(([key, account]) =>
      store.prepareSet(key, detached(account)),
    ),
    collection: store.collectionCheck((values) => {
      const usingProxy = Object.entries(values).filter(([, value]) =>
        reachesProfile(value),
      );
      return (
        usingProxy.length === versions.size &&
        usingProxy.every(
          ([key, account]) => versions.get(key) === JSON.stringify(account),
        )
      );
    }),
    detach: async () => {
      for (const [key] of selected) {
        await store.update(key, (current) =>
          reachesProfile(current) ? detached(current) : undefined,
        );
      }
    },
  };
}
