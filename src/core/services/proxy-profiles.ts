import {
  DEFAULT_PROXY_ID,
  PROXIES_NAMESPACE,
  type ProxyProfile,
} from '../../shared/proxy';
import { matchPersistedDocuments, Namespace } from '../storage/namespace';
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

export async function requireProxyProfile(id: string): Promise<void> {
  if (!(await matchPersistedDocuments([proxyProfileWriteCheck(id)])))
    throw missingProxyProfile();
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
