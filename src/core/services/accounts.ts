import {
  registrars,
  type RegistrarName,
  type RegistrarCredentials,
} from '@aoxborrow/registrar-client';
import type { RegistrarAccount } from '../../shared/ipc';
import { REGISTRAR_ACCOUNTS_NAMESPACE } from '../storage/names';
import {
  commitNamespaceChangesIf,
  commitNamespacePuts,
  captureNamespaceCondition,
  matchPersistedDocuments,
  Namespace,
  supportsNamespaceBatches,
  type NamespaceChange,
} from '../storage/namespace';
import type { DocChange, DocWriteCheck } from '../storage/doc-store';
import {
  commitRegistrarCredentialsWithAccount,
  getStoredCredentials,
  registrarCredentialWriteCheck,
  setStoredCredentials,
  withRegistrarCredentialChange,
} from './credentials';
import {
  accountDisplayLabel,
  accountNumber,
  autoLabel,
} from '../../shared/account-label';

import {
  candidateRouteChanged,
  isProxyRouteCurrent,
  missingProxyProfile,
  prepareProxyReferenceRemoval,
  proxyProfileWriteCheck,
  proxyRouteSnapshot,
  type ProxyRouteSnapshot,
  withProxyProfileChange,
} from './proxy-profiles';

// Default IDs deliberately equal legacy storage keys: no credential rewrite or
// loss of cached domains, folders, manual prices, or disabled state on upgrade.
type StoredAccount = RegistrarAccount & { removed?: boolean };
const store = new Namespace<StoredAccount>(REGISTRAR_ACCOUNTS_NAMESPACE);

function defaultAccount(registrar: RegistrarName): RegistrarAccount {
  return { id: registrar, registrar, label: 'Default' };
}

export function listAccounts(): RegistrarAccount[] {
  const saved = store.all();
  const defaults = (Object.keys(registrars) as RegistrarName[]).map(
    (registrar) => saved[registrar] ?? defaultAccount(registrar),
  );
  return [
    ...defaults,
    ...Object.values(saved).filter((a) => a.id !== a.registrar),
  ].filter((a) => !('removed' in a && a.removed));
}

export function accountById(id: string): RegistrarAccount {
  const account = listAccounts().find((a) => a.id === id);
  if (!account) throw unknownAccount(id);
  return account;
}

/** Check connection metadata without tying it to the account's display label. */
function registrarRouteWriteCheck(
  account: RegistrarAccount,
  matchProxy: boolean,
): DocWriteCheck {
  const { id, registrar } = account;
  const proxyId = account.proxyId ?? null;
  return store.writeCheck(id, (value) => {
    if (value === null)
      return id === registrar && (!matchProxy || proxyId === null);
    if (!value || typeof value !== 'object') return false;
    const row = value as StoredAccount;
    return (
      row.id === id &&
      row.registrar === registrar &&
      !row.removed &&
      (!matchProxy || (row.proxyId ?? null) === proxyId)
    );
  });
}

/** Include the registrar's durable proxy assignment alongside the physical route. */
export function registrarRouteSnapshot(
  account: RegistrarAccount,
  {
    managedOnly = false,
    proxyId,
  }: { managedOnly?: boolean; proxyId?: string | null } = {},
) {
  const assigned = proxyId === undefined;
  const route = proxyRouteSnapshot(
    {
      registrar: account.registrar,
      proxyId: assigned ? account.proxyId : proxyId,
    },
    managedOnly,
  );
  return {
    ...route,
    checks: [
      registrarRouteWriteCheck(account, !managedOnly && assigned),
      ...route.checks,
    ],
  };
}

function unknownAccount(id: string): Error {
  return new Error(`Unknown account "${id}". Choose an account in Settings.`);
}

/** An account the user actually has, as opposed to the placeholder every
 * registrar gets so legacy single-account storage keys keep resolving. */
export function isSavedAccount(id: string): boolean {
  return store.has(id) || Object.keys(getStoredCredentials(id)).length > 0;
}

/** Nicknames tell sibling accounts apart, so they are unique per registrar
 * (case-insensitively) among accounts the user actually has. */
export function assertUniqueAccountLabel(
  registrar: RegistrarName,
  label: string,
  exceptId?: string,
): void {
  // Compare what is shown: `Default`, `Main` and `Account 1` are all "#1".
  const shown = (value: string) => accountDisplayLabel(value).toLowerCase();
  const wanted = shown(label);
  const clash = listAccounts().find(
    (a) =>
      a.registrar === registrar &&
      a.id !== exceptId &&
      isSavedAccount(a.id) &&
      shown(a.label) === wanted,
  );
  if (clash)
    throw new Error(
      `Another account is already named "${accountDisplayLabel(clash.label)}". Choose a different name.`,
    );
}

/** Numbers already standing for a registrar's unnamed accounts. */
function numbersInUse(registrar: RegistrarName, exceptId?: string): number[] {
  return listAccounts()
    .filter(
      (a) =>
        a.registrar === registrar && a.id !== exceptId && isSavedAccount(a.id),
    )
    .map((a) => accountNumber(a.label))
    .filter((n): n is number => n !== null);
}

/** The label for a new unnamed account: one past the highest number in use, so
 * a number is never handed to a different account while its owner exists and
 * removing #1 doesn't turn #2 into #1. */
export function nextAccountLabel(registrar: RegistrarName): string {
  return autoLabel(Math.max(0, ...numbersInUse(registrar)) + 1);
}

function cleanLabel(label: string): string {
  const value = label.trim();
  if (!value || value.length > 100)
    throw new Error('Account name must contain 1–100 characters.');
  return value;
}

function accountRoutePublication(
  proxyId: string | null | undefined,
  route: ProxyRouteSnapshot | undefined,
) {
  const checks =
    route?.checks ?? (proxyId ? [proxyProfileWriteCheck(proxyId)] : []);
  return {
    checks,
    changed: candidateRouteChanged,
    requireCurrent: async () => {
      if (route) {
        if (!(await isProxyRouteCurrent(route))) throw candidateRouteChanged();
      } else if (checks.length && !(await matchPersistedDocuments(checks))) {
        throw missingProxyProfile();
      }
    },
  };
}

export async function createAccount(
  registrar: RegistrarName,
  label: string,
  credentials?: RegistrarCredentials,
  selection?: string | ProxyRouteSnapshot,
  /** A fixed id, for seeded data (the demo); a new account gets a random one. */
  id: string = crypto.randomUUID(),
): Promise<RegistrarAccount> {
  if (!Object.hasOwn(registrars, registrar))
    throw new Error('Unknown registrar.');
  const route = typeof selection === 'object' ? selection : undefined;
  const proxyId = typeof selection === 'string' ? selection : route?.profileId;
  const account: RegistrarAccount = {
    id,
    registrar,
    label: cleanLabel(label),
    ...(proxyId ? { proxyId } : {}),
  };
  return withProxyProfileChange(proxyId, async () => {
    assertUniqueAccountLabel(registrar, account.label);
    const routePublication = accountRoutePublication(proxyId, route);
    await routePublication.requireCurrent();
    // Anchor the write to the candidate row. Proxy checks project the physical
    // route so a profile label change can be retried with the same validation.
    const pending = routePublication.checks.length
      ? captureNamespaceCondition(store.writeCheck(id, () => true))
      : undefined;
    const condition = await pending;
    if (condition === null) throw routePublication.changed();
    const commit = condition
      ? async (changes: readonly DocChange[]) => {
          for (let attempt = 0; attempt < 3; attempt++) {
            if (
              await condition.commit(
                changes,
                undefined,
                routePublication.checks,
              )
            )
              return true;
            if (!(await condition.isCurrent(routePublication.checks)))
              return false;
          }
          return false;
        }
      : undefined;
    if (
      credentials &&
      (await commitRegistrarCredentialsWithAccount(
        credentials,
        store.prepareSet(account.id, account),
        commit,
      ))
    )
      return account;

    if (!credentials && (commit || supportsNamespaceBatches())) {
      const publication = [store.prepareSet(account.id, account)];
      if (!commit) await commitNamespacePuts(publication);
      else if (!(await commitNamespaceChangesIf(publication, commit)))
        throw routePublication.changed();
      return account;
    }

    if (commit) throw routePublication.changed();

    // Persist secrets first. A failed test/save never exposes an empty account.
    if (credentials) await setStoredCredentials(account.id, credentials);
    try {
      await store.set(account.id, account);
    } catch (err) {
      const all = store.all();
      delete all[account.id];
      store.replace(all);
      if (credentials) await setStoredCredentials(account.id, {});
      throw err;
    }
    return account;
  });
}

/** Sets an account's nickname. A blank nickname removes it: the account goes
 * back to a number, the lowest its siblings aren't using (so the account that
 * was #1 before it was named is #1 again). */
export async function renameAccount(id: string, label: string): Promise<void> {
  const account = accountById(id);
  let next: string;
  if (label.trim()) {
    next = cleanLabel(label);
    assertUniqueAccountLabel(account.registrar, next, id);
  } else {
    const taken = new Set(numbersInUse(account.registrar, id));
    let n = 1;
    while (taken.has(n)) n++;
    next = autoLabel(n);
  }
  const rename = (current: StoredAccount) => {
    if (current.removed) throw unknownAccount(id);
    return { ...current, label: next };
  };
  if (
    await commitAccountChange(id, (current) => [
      store.prepareSet(id, rename(current)),
    ])
  )
    return;
  await store.update(id, (current) => rename(current ?? account));
}

export function prepareRegistrarProxyRemoval(proxyId: string) {
  return prepareProxyReferenceRemoval(store, proxyId, (account) =>
    withAccountProxy(account, null),
  );
}

function withAccountProxy<T extends RegistrarAccount>(
  account: T,
  proxyId: string | null | undefined,
) {
  if (proxyId === undefined || (account.proxyId ?? null) === proxyId)
    return account;
  const updated = { ...account };
  if (proxyId === null) delete updated.proxyId;
  else updated.proxyId = proxyId;
  return updated;
}

/** Re-evaluate metadata after a conflicting write, without repeating provider checks. */
async function commitAccountChange(
  id: string,
  prepare: (account: StoredAccount) => readonly NamespaceChange[],
  checks: readonly DocWriteCheck[] = [],
  route?: ReturnType<typeof accountRoutePublication>,
): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    let account: StoredAccount | undefined;
    const accountCheck = store.writeCheck(id, (value) => {
      if (value === null && Object.hasOwn(registrars, id)) {
        account = defaultAccount(id as RegistrarName);
      } else if (
        value &&
        typeof value === 'object' &&
        'id' in value &&
        value.id === id
      ) {
        account = value as StoredAccount;
      }
      return account !== undefined;
    });
    const pending = captureNamespaceCondition(accountCheck, ...checks);
    if (!pending) return false;
    const condition = await pending;
    if (!condition || !account) throw unknownAccount(id);
    await route?.requireCurrent();
    if (
      await commitNamespaceChangesIf(prepare(account), (changes) =>
        condition.commit(changes, undefined, route?.checks),
      )
    )
      return true;
  }
  throw new Error('Registrar account changed while saving. Try again.');
}

/** Publish credentials and a requested proxy selection while the account is active. */
export async function saveAccountCredentials(
  id: string,
  credentials: RegistrarCredentials,
  proxyId?: string | null,
  invalidate?: (
    previousCredentials: RegistrarCredentials,
  ) => readonly NamespaceChange[],
  route?: ProxyRouteSnapshot,
): Promise<void> {
  const publication = accountRoutePublication(proxyId, route);
  await withProxyProfileChange(route?.profileId ?? proxyId, () =>
    withRegistrarCredentialChange(
      id,
      credentials,
      async (credentialsChange) => {
        const deleting = 'delete' in credentialsChange.document;
        let previous: RegistrarCredentials = {};
        const checks =
          invalidate && !deleting
            ? [
                registrarCredentialWriteCheck(id, (value) => {
                  previous = value;
                }),
              ]
            : [];
        if (
          await commitAccountChange(
            id,
            (account) => {
              if (account.removed) throw unknownAccount(id);
              const updated = withAccountProxy(account, proxyId);
              const changes = [
                ...(invalidate?.(previous) ?? []),
                credentialsChange,
              ];
              if (updated !== account)
                changes.push(store.prepareSet(id, updated));
              return changes;
            },
            checks,
            publication,
          )
        )
          return;
        await publication.requireCurrent();
        const account = accountById(id);
        const cacheChanges = invalidate?.(getStoredCredentials(id)) ?? [];
        await credentialsChange.write();
        if (proxyId !== undefined)
          await store.update(id, (current) => {
            const latest = current ?? account;
            const updated = withAccountProxy(latest, proxyId);
            return updated === latest ? undefined : updated;
          });
        await Promise.all(cacheChanges.map((change) => change.write()));
      },
    ),
  );
}

/** Accounts whose changes sync records (see `trackedSince`). */
export function trackedAccountIds(): Set<string> {
  const out = new Set<string>();
  for (const a of Object.values(store.all()))
    if (typeof a.trackedSince === 'number') out.add(a.id);
  return out;
}

/** Starts tracking changes for accounts that just synced for the first time. */
export async function markAccountsTracked(
  ids: string[],
  now: number,
): Promise<void> {
  await Promise.all(
    ids.map((id) => {
      // An implicit legacy account can adopt its first durable account record.
      const legacy =
        !store.has(id) && Object.hasOwn(registrars, id)
          ? listAccounts().find((account) => account.id === id)
          : undefined;
      return store.update(id, (current) => {
        const account = current ?? legacy;
        if (
          !account ||
          ('removed' in account && account.removed) ||
          typeof account.trackedSince === 'number'
        )
          return;
        return { ...account, trackedSince: now };
      });
    }),
  );
}

/** Revocation and the tombstone share a commit. Retrying resumes cache cleanup. */
export async function retireAccountConnection(id: string): Promise<void> {
  await withRegistrarCredentialChange(
    id,
    {},
    async (credentialsChange) => {
      if (
        await commitAccountChange(id, (account) =>
          account.removed
            ? [credentialsChange]
            : [
                credentialsChange,
                store.prepareSet(id, { ...account, removed: true }),
              ],
        )
      )
        return;
      const account: StoredAccount = store.get(id) ?? accountById(id);
      await credentialsChange.write();
      await store.set(id, { ...account, removed: true });
    },
    'durable',
  );
}

/** Validate account routing metadata before replacing any live store on import. */
export function validateAccountRecords(records: Record<string, unknown>): void {
  for (const [key, raw] of Object.entries(records)) {
    const a = raw as (Partial<RegistrarAccount> & { removed?: boolean }) | null;
    const legacyId = Object.hasOwn(registrars, key);
    if (
      !a ||
      typeof a !== 'object' ||
      a.id !== key ||
      typeof a.registrar !== 'string' ||
      !Object.hasOwn(registrars, a.registrar) ||
      (legacyId
        ? key !== a.registrar
        : !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            key,
          )) ||
      typeof a.label !== 'string' ||
      !a.label.trim() ||
      a.label.length > 100 ||
      (a.proxyId !== undefined &&
        (typeof a.proxyId !== 'string' ||
          !a.proxyId ||
          a.proxyId.length > 64)) ||
      (a.removed !== undefined && typeof a.removed !== 'boolean') ||
      (a.trackedSince !== undefined && typeof a.trackedSince !== 'number')
    ) {
      throw new Error(`Invalid account metadata for "${key}".`);
    }
  }
}
