import type {
  MarketAccount,
  MarketAccountView,
  MarketId,
  MarketSyncState,
} from '../../../shared/markets';
import { parseVerificationId } from '../../../shared/market-verification';
import { MarketRequestInterruptedError } from '../../markets/request-transport';
import {
  MARKET_ACCOUNTS_NAMESPACE,
  MARKET_CREDENTIALS_NAMESPACE,
  MARKET_LAST_SYNC_NAMESPACE,
} from '../../storage/names';
import {
  captureNamespaceCondition,
  commitNamespaceChangesIf,
  readNamespaceFingerprint,
  matchPersistedDocuments,
  Namespace,
  type NamespaceChange,
} from '../../storage/namespace';
import type { DocWriteCheck } from '../../storage/doc-store';
import {
  accountById,
  isSavedAccount,
  listAccounts,
  registrarRouteSnapshot,
} from '../accounts';
import {
  getStoredCredentials,
  registrarConnectionWriteCheck,
} from '../credentials';
import { setMarketProxyUsers } from '../proxies';
import {
  prepareProxyReferenceRemoval,
  proxyRouteSnapshot,
  withProxyProfileChange,
} from '../proxy-profiles';
import { pinnedProxyFetch } from '../proxy-transport';
import {
  checkDispatchAuthority,
  withRequestAdmission,
  type DispatchClaim,
} from '../request-admission';
import { DEFAULT_PROXY_ID } from '../../../shared/proxy';
import { serialByKey } from '../serial-by-key';
import { sha256Hex } from '../../../shared/sha256';
import {
  buildAdapter,
  isMarketId,
  marketApiOrigin,
  marketInfo,
  type AdapterContext,
  type AnyMarketAdapter,
  type Credentials,
} from './registry';

// Market accounts (Settings → Markets, docs/markets.md): one record per
// connected account, its credentials in their own namespace, which hosts
// seal like registrar credentials, and what its last sync found. On a market
// that runs on a registrar's API (Dynadot, Spaceship) an account either names
// a registrar account and calls with that account's key and proxy, keeping no
// credentials, or has a key of its own like any other market's. Any account
// with its own key chooses its own proxy.

const accounts = new Namespace<MarketAccount>(MARKET_ACCOUNTS_NAMESPACE);
const credentials = new Namespace<Credentials>(MARKET_CREDENTIALS_NAMESPACE);
const lastSync = new Namespace<MarketSyncState>(MARKET_LAST_SYNC_NAMESPACE);
const saveInOrder = serialByKey();

// The fixed IP proxy page lists these, and removing the proxy turns it off
// for them (they go direct, as registrar accounts do).
setMarketProxyUsers({
  list: (proxyId) =>
    listMarketAccounts()
      .filter((a) => !a.registrarAccountId && a.proxyId === proxyId)
      .map((a) => ({ accountId: a.id, market: a.market, label: a.label })),
  prepareRemoval: (proxyId) =>
    prepareProxyReferenceRemoval(accounts, proxyId, (account) => ({
      ...account,
      proxyId: null,
    })),
});

/** Owned cache partitions supplied by the market services. */
const cleanup: ((accountId: string) => NamespaceChange[])[] = [];
export function registerMarketAccountCleanup(
  prepare: (accountId: string) => NamespaceChange[],
) {
  cleanup.push(prepare);
}

/** A market's name for sorting; one DomBot no longer supports by its id. */
const marketName = (market: MarketId) =>
  isMarketId(market) ? marketInfo(market).name : market;

/**
 * Every account, in the order DomBot shows markets everywhere: by market
 * name, then account name, then when it was added.
 */
export function listMarketAccounts(): MarketAccount[] {
  return Object.values(accounts.all()).sort(
    (a, b) =>
      marketName(a.market).localeCompare(marketName(b.market)) ||
      a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }) ||
      a.createdAt - b.createdAt,
  );
}

/** The credentials an account calls with: its own, or its registrar account's. */
function credentialsOf(account: MarketAccount): Credentials {
  return account.registrarAccountId
    ? getStoredCredentials(account.registrarAccountId)
    : (credentials.get(account.id) ?? {});
}

function hasCredentials(account: MarketAccount): boolean {
  return Object.keys(credentialsOf(account)).length > 0;
}

/**
 * The saved registrar account on the same key as this account's own. Its
 * registrar calls spend the same budget (docs/dynadot-marketplace-api.md,
 * "Credentials"), so the two have to share a limiter.
 */
function registrarOnSameKey(market: MarketId, own: Credentials): string | null {
  const registrar = marketInfo(market).registrar;
  if (!registrar || !own.apiKey) return null;
  return (
    listAccounts().find(
      (a) =>
        a.registrar === registrar &&
        isSavedAccount(a.id) &&
        getStoredCredentials(a.id).apiKey === own.apiKey,
    )?.id ?? null
  );
}

function marketRouteSnapshot(account: MarketAccount) {
  if (account.registrarAccountId) {
    let registrar: ReturnType<typeof accountById>;
    try {
      registrar = accountById(account.registrarAccountId);
    } catch {
      throw new Error(
        `The ${marketInfo(account.market).name} registrar account this uses is gone. Remove this market account, add that registrar account again, or use a separate API key.`,
      );
    }
    return registrarRouteSnapshot(registrar);
  }
  return proxyRouteSnapshot({
    proxyId: account.proxyId,
    registrar: marketInfo(account.market).registrar,
  });
}

type MarketRouteSnapshot = ReturnType<typeof marketRouteSnapshot>;

function contextOf(
  account: MarketAccount,
  own: Credentials = credentialsOf(account),
  route: MarketRouteSnapshot = marketRouteSnapshot(account),
  admit?: () => Promise<boolean>,
): AdapterContext {
  const registrarAccountId = account.registrarAccountId ?? undefined;
  const limiterKey =
    registrarAccountId ?? registrarOnSameKey(account.market, own) ?? undefined;
  const proxied = Boolean(route.proxy);
  const fetcher = route.proxy
    ? pinnedProxyFetch(
        route.proxy,
        () => marketApiOrigin(account.market),
        marketInfo(account.market).name,
      )
    : undefined;
  let stopped = false;
  const scoped = admit
    ? withRequestAdmission(
        fetcher ?? ((input, init) => globalThis.fetch(input, init)),
        async () => {
          if (stopped || !(await admit())) {
            stopped = true;
            throw new MarketRequestInterruptedError();
          }
        },
      )
    : fetcher;
  return { registrarAccountId, limiterKey, proxied, fetch: scoped };
}

export function marketAccountViews(): MarketAccountView[] {
  return listMarketAccounts().map((a) => ({
    ...a,
    configured: hasCredentials(a),
    keyRegistrarAccountId:
      a.registrarAccountId ?? registrarOnSameKey(a.market, credentialsOf(a)),
    sync: lastSync.get(a.id) ?? null,
  }));
}

export function marketAccount(id: string): MarketAccount {
  const account = accounts.get(id);
  if (!account)
    throw new Error('No such market account. Check Settings → Markets.');
  return account;
}

/** Enabled accounts with credentials: the ones sync and MCP use. */
export function activeMarketAccounts(): MarketAccount[] {
  return listMarketAccounts().filter((a) => a.enabled && hasCredentials(a));
}

/** An account's own credentials, for its card; none for a registrar-backed one. */
export function getMarketCredentials(id: string): Credentials {
  const account = marketAccount(id);
  return account.registrarAccountId ? {} : (credentials.get(id) ?? {});
}

/** Every value saved for every market account, for scrubbing diagnostics
 *  (see stored-secrets.ts). Empty until storage is hydrated. */
export function marketCredentialValues(): string[] {
  if (!credentials.loaded) return [];
  return Object.values(credentials.all()).flatMap((creds) =>
    Object.values(creds).filter((v): v is string => typeof v === 'string'),
  );
}

export function getMarketSyncState(id: string): MarketSyncState | null {
  return lastSync.get(id) ?? null;
}

export function prepareMarketSyncState(id: string, state: MarketSyncState) {
  return lastSync.prepareSet(id, state);
}

export interface MarketObservation {
  adapter(claim?: DispatchClaim): AnyMarketAdapter;
  canDispatch(claim?: DispatchClaim): Promise<boolean>;
  isCurrent(): Promise<boolean>;
  connectionVersion(): Promise<string | null>;
  publish(
    changes: readonly NamespaceChange[],
    onFailure?: (error: unknown) => void,
  ): Promise<boolean>;
}

/** Fence cache observations with the account and the credentials that fetched them. */
export async function captureMarketObservation(
  account: MarketAccount,
): Promise<MarketObservation | null> {
  const { id, registrarAccountId } = account;
  const route = marketRouteSnapshot(account);
  const currentSecret = () =>
    registrarAccountId
      ? getStoredCredentials(registrarAccountId)
      : credentials.get(id);
  const originalSecret = currentSecret();
  const originalValue = JSON.stringify(originalSecret ?? null);
  const credentialCheck = registrarAccountId
    ? registrarConnectionWriteCheck(registrarAccountId)
    : credentials.writeCheck(
        id,
        (current) => JSON.stringify(current) === originalValue,
      );
  const pending = captureNamespaceCondition(credentialCheck);
  const condition = pending && (await pending);
  if (condition === null) return null;

  const selectionMatches = (value: unknown) => {
    if (!value || typeof value !== 'object') return false;
    const row = value as MarketAccount;
    return (
      row.id === id &&
      row.market === account.market &&
      row.enabled === account.enabled &&
      row.createdAt === account.createdAt &&
      (row.registrarAccountId ?? null) === (registrarAccountId ?? null) &&
      (Boolean(registrarAccountId) ||
        (row.proxyId ?? null) === (account.proxyId ?? null))
    );
  };
  const projected = [
    accounts.writeCheck(id, selectionMatches),
    ...route.checks,
  ];
  const localCurrent = () =>
    selectionMatches(accounts.get(id)) &&
    currentSecret() === originalSecret &&
    route.isHostCurrent();
  const isCurrent = async (checks: readonly DocWriteCheck[] = []) =>
    localCurrent() &&
    (condition
      ? await condition.isCurrent([...projected, ...checks])
      : await matchPersistedDocuments([
          ...projected,
          ...checks,
          ...(originalSecret ? [credentialCheck] : []),
        ])) &&
    localCurrent();
  const canDispatch = (claim?: DispatchClaim) =>
    checkDispatchAuthority(isCurrent, claim);
  // An observation can refresh the saved verification ID. Replacing that
  // metadata row must preserve a concurrent rename or a manual edit.
  const writesMetadata = (changes: readonly NamespaceChange[]) =>
    changes.some(
      ({ document }) =>
        document.ns === MARKET_ACCOUNTS_NAMESPACE && document.key === id,
    );
  const metadata = marketAccountWriteCheck(id, account);
  return {
    isCurrent,
    canDispatch,
    adapter(claim) {
      return buildAdapter(
        account.market,
        id,
        originalSecret ?? {},
        contextOf(account, originalSecret ?? {}, route, () =>
          canDispatch(claim),
        ),
      );
    },
    async connectionVersion() {
      const credentialVersion = await readNamespaceFingerprint(
        credentialCheck,
        condition,
      );
      return credentialVersion
        ? sha256Hex(
            JSON.stringify([
              'market-route-v1',
              id,
              account.market,
              account.createdAt,
              registrarAccountId ?? null,
              credentialVersion,
              route.identity,
            ]),
          )
        : null;
    },
    async publish(changes, onFailure) {
      const reportFailure = !onFailure;
      try {
        if (!changes.length) return await isCurrent();
        if (!condition) {
          if (!(await isCurrent())) return false;
          if (
            writesMetadata(changes) &&
            !(await matchPersistedDocuments([metadata]))
          )
            return false;
          await Promise.all(
            changes.map((change) => change.write(reportFailure)),
          );
          return true;
        }
        // A large portfolio publishes bounded batches. Every batch rechecks the connection.
        for (let offset = 0; offset < changes.length; offset += 50) {
          const batch = changes.slice(offset, offset + 50);
          if (
            !localCurrent() ||
            !(await commitNamespaceChangesIf(
              batch,
              (documents) =>
                condition.commit(
                  documents,
                  undefined,
                  writesMetadata(batch) ? [...projected, metadata] : projected,
                ),
              reportFailure,
            ))
          )
            return false;
        }
        return true;
      } catch (error) {
        if (!onFailure) throw error;
        onFailure(error);
        return false;
      }
    },
  };
}

/** Capture the effective credential version before a market job is queued. */
export async function getMarketConnectionVersion(
  accountId: string,
): Promise<string> {
  const observation = await captureMarketObservation(marketAccount(accountId));
  const version = await observation?.connectionVersion();
  if (!version || !observation || !(await observation.isCurrent()))
    throw new Error(
      'Could not verify the market connection. Check or re-save its credentials before queuing this job.',
    );
  return version;
}

function cleanCredentials(market: MarketId, raw: Credentials): Credentials {
  const out: Credentials = {};
  for (const field of marketInfo(market).configFields) {
    const value = raw[field.name]?.trim();
    if (value) out[field.name] = value;
  }
  return out;
}

function cleanLabel(label: string | undefined, market: MarketId): string {
  const value = label?.trim() || marketInfo(market).name;
  if (value.length > 100) {
    throw new Error('Account name must contain at most 100 characters.');
  }
  return value;
}

export const MARKET_CONNECTION_CHANGED =
  'The market account or its connection changed.';

export class MarketConnectionChangedError extends Error {
  constructor() {
    super(MARKET_CONNECTION_CHANGED);
  }
}

/** Accept a live market read only while the original connection stays current. */
export async function readOnMarketConnection<T>(
  accountId: string,
  read: (adapter: AnyMarketAdapter) => Promise<T>,
): Promise<T> {
  const observation = await captureMarketObservation(marketAccount(accountId));
  if (!observation || !(await observation.isCurrent()))
    throw new MarketConnectionChangedError();
  let result: T;
  try {
    result = await read(observation.adapter());
  } catch (error) {
    if (!(await observation.isCurrent()))
      throw new MarketConnectionChangedError();
    throw error;
  }
  if (!(await observation.isCurrent()))
    throw new MarketConnectionChangedError();
  return result;
}

export function getMarketListingDefaults(accountId: string) {
  return readOnMarketConnection(accountId, async (adapter) => {
    if (!adapter.getListingDefaults)
      throw new Error(
        `Listing defaults are not supported for ${adapter.market}.`,
      );
    return adapter.getListingDefaults();
  });
}

/** A registrar account this market account may use: the right kind, and free. */
function assertLinkable(
  account: MarketAccount,
  registrarAccountId: string,
): void {
  const info = marketInfo(account.market);
  if (accountById(registrarAccountId).registrar !== info.registrar) {
    throw new Error(`That isn’t a ${info.name} registrar account.`);
  }
  // Two would read the same listings twice.
  if (
    anotherMarketUsesRegistrar(
      listMarketAccounts(),
      account.id,
      registrarAccountId,
    )
  ) {
    throw marketLinkConflict(account.market);
  }
}

function anotherMarketUsesRegistrar(
  rows: MarketAccount[],
  id: string,
  registrarId: string,
): boolean {
  return rows.some(
    (account) =>
      account.id !== id && account.registrarAccountId === registrarId,
  );
}

function marketLinkConflict(market: MarketId): Error {
  return new Error(
    `A ${marketInfo(market).name} market account already uses that registrar account.`,
  );
}

function marketAccountWriteCheck(
  id: string,
  previous: MarketAccount | undefined,
) {
  const expected = JSON.stringify(previous ?? null);
  return accounts.writeCheck(id, (value) => JSON.stringify(value) === expected);
}

/** Check the account and connection used for provider validation at publication. */
async function prepareMarketAccountPublication(
  next: MarketAccount,
  route: MarketRouteSnapshot,
  previous?: MarketAccount,
) {
  const id = next.id;
  const registrarId = next.registrarAccountId;
  const registrarCredentials = registrarId
    ? getStoredCredentials(registrarId)
    : undefined;
  const expected = JSON.stringify(previous ?? null);
  const stale = () =>
    new Error(
      'The market account or registrar connection changed during validation. Try again.',
    );
  const checks = [
    marketAccountWriteCheck(id, previous),
    ...(registrarId ? [registrarConnectionWriteCheck(registrarId)] : []),
  ];
  const pending = captureNamespaceCondition(...checks);
  const condition = pending && (await pending);
  if (condition === null) throw stale();
  const isCurrent = async () =>
    route.isHostCurrent() &&
    (condition
      ? await condition.isCurrent(route.checks)
      : (await matchPersistedDocuments([...checks, ...route.checks])) &&
        JSON.stringify(accounts.get(id) ?? null) === expected &&
        (!registrarId ||
          getStoredCredentials(registrarId) === registrarCredentials)) &&
    route.isHostCurrent();
  const test = async (key: Credentials) => {
    if (!(await isCurrent())) throw stale();
    try {
      const result = await buildAdapter(
        next.market,
        id,
        key,
        contextOf(next, key, route, isCurrent),
      ).test();
      if (!(await isCurrent())) throw stale();
      return result;
    } catch (error) {
      if (error instanceof MarketRequestInterruptedError) throw stale();
      throw error;
    }
  };
  const publish = async (
    changes: NamespaceChange[],
    local: () => Promise<void>,
  ) => {
    await saveInOrder(id, () =>
      withProxyProfileChange(next.proxyId, async () => {
        if (!route.isHostCurrent()) throw stale();
        if (condition) {
          if (!registrarId) {
            if (
              !(await commitNamespaceChangesIf(changes, (documents) =>
                condition.commit(documents, undefined, route.checks),
              ))
            )
              throw stale();
            return;
          }
          // Refresh the collection after a competing publication. The validated
          // credential and target account versions stay fixed across retries.
          for (let attempt = 0; attempt < 3; attempt++) {
            let rejected: Error | undefined;
            const collection = accounts.collectionCheck((values) => {
              const rows = Object.values(values);
              if (
                rows.some(
                  (value) =>
                    !value || typeof value !== 'object' || !('id' in value),
                )
              )
                rejected = new Error(
                  'Could not verify the existing market links.',
                );
              else if (
                anotherMarketUsesRegistrar(
                  rows as MarketAccount[],
                  id,
                  registrarId,
                )
              )
                rejected = marketLinkConflict(next.market);
              return !rejected;
            });
            if (
              await commitNamespaceChangesIf(changes, (documents) =>
                condition.commit(documents, collection, route.checks),
              )
            )
              return;
            if (rejected) throw rejected;
            if (
              !(await condition.isCurrent(route.checks)) ||
              !route.isHostCurrent()
            )
              throw stale();
          }
          throw stale();
        }
        if (!(await isCurrent())) throw stale();
        if (registrarId) assertLinkable(next, registrarId);
        await local();
      }),
    );
  };
  return { test, publish };
}

/**
 * Connect a market account: test the credentials first, so a typo never
 * leaves an account behind, then save. Sync is the caller's next step. A
 * market on a registrar's API can take a registrar account to use instead.
 */
export async function connectMarketAccount(
  market: MarketId,
  raw: Credentials,
  label?: string,
  /** A fixed id, for seeded data and tests. */
  id: string = crypto.randomUUID(),
  registrarAccountId?: string | null,
  useProxy = false,
): Promise<MarketAccountView> {
  if (!isMarketId(market)) throw new Error('Unknown market.');
  const info = marketInfo(market);
  const name = cleanLabel(label, market);
  const account: MarketAccount = {
    id,
    market,
    label: name,
    enabled: true,
    createdAt: Date.now(),
  };
  const linked = Boolean(info.registrar && registrarAccountId);
  if (linked && registrarAccountId) {
    assertLinkable(account, registrarAccountId);
    account.registrarAccountId = registrarAccountId;
  } else if (useProxy) {
    account.proxyId = DEFAULT_PROXY_ID;
  }
  const key = linked ? credentialsOf(account) : cleanCredentials(market, raw);
  if (!linked && info.registrar && !Object.keys(key).length) {
    throw new Error(
      `Choose the ${info.name} registrar account whose API key to use, or enter a separate key.`,
    );
  }
  const route = marketRouteSnapshot(account);
  const { test, publish } = await prepareMarketAccountPublication(
    account,
    route,
  );
  const tested = await test(key);
  const sync = lastSync.prepareSet(id, {
    at: Date.now(),
    lastError: null,
    listings: tested.listings ?? 0,
    sales: 0,
    incomplete: false,
    notes: tested.notes,
    status: tested.status ?? [],
  });
  const publication = [accounts.prepareSet(id, account), sync];
  const secret = linked ? undefined : credentials.prepareSet(id, key);
  await publish(secret ? [secret, ...publication] : publication, async () => {
    // Desktop keeps its existing secrets-first path for standalone accounts.
    if (secret) await secret.write();
    await Promise.all(publication.map((change) => change.write()));
  });
  return marketAccountViews().find((a) => a.id === id)!;
}

/**
 * Replace an account's own credentials after testing them, and its proxy
 * choice when `useProxy` is given. An account on a registrar's key moves to
 * this one.
 */
export async function saveMarketCredentials(
  id: string,
  raw: Credentials,
  useProxy?: boolean,
): Promise<void> {
  const current = marketAccount(id);
  const clean = cleanCredentials(current.market, raw);
  const { registrarAccountId, ...next } = current;
  if (useProxy !== undefined) {
    next.proxyId = useProxy ? DEFAULT_PROXY_ID : null;
  }
  const route = marketRouteSnapshot(next);
  const { test, publish } = await prepareMarketAccountPublication(
    next,
    route,
    current,
  );
  await test(clean);
  const secret = credentials.prepareSet(id, clean);
  const metadata =
    registrarAccountId || next.proxyId !== current.proxyId
      ? accounts.prepareSet(id, next)
      : undefined;
  await publish(metadata ? [secret, metadata] : [secret], async () => {
    await secret.write();
    await metadata?.write();
  });
}

/** Move an account onto a registrar account's key, after testing that key. */
export async function linkMarketAccount(
  id: string,
  registrarAccountId: string,
): Promise<void> {
  const current = marketAccount(id);
  if (!marketInfo(current.market).registrar) {
    throw new Error(
      `${marketInfo(current.market).name} doesn’t run on a registrar’s key.`,
    );
  }
  assertLinkable(current, registrarAccountId);
  const next: MarketAccount = { ...current, registrarAccountId, proxyId: null };
  const key = credentialsOf(next);
  const route = marketRouteSnapshot(next);
  const { test, publish } = await prepareMarketAccountPublication(
    next,
    route,
    current,
  );
  await test(key);
  const changes = [
    accounts.prepareSet(id, next),
    credentials.prepareDelete(id, 'durable'),
  ];
  await publish(changes, async () => {
    await Promise.all(changes.map((change) => change.write()));
  });
}

export async function renameMarketAccount(
  id: string,
  label: string,
): Promise<void> {
  await updateMarketAccount(id, (account) => ({
    ...account,
    label: cleanLabel(label, account.market),
  }));
}

/**
 * Save an account's Ownership Verification ID, read out of the value pasted
 * (blank clears it). Throws, saying what to copy, when the value isn't the
 * market's.
 */
export async function setMarketVerification(
  id: string,
  pasted: string,
): Promise<void> {
  const account = marketAccount(id);
  const verificationId = marketVerificationId(account, pasted);
  await updateMarketAccount(id, (current) => ({
    ...current,
    verificationId,
  }));
}

function marketVerificationId(account: MarketAccount, pasted: string) {
  return parseVerificationId(
    account.market,
    pasted,
    marketInfo(account.market).name,
  );
}

export function prepareMarketVerification(
  account: MarketAccount,
  pasted: string,
) {
  return accounts.prepareSet(account.id, {
    ...account,
    verificationId: marketVerificationId(account, pasted),
  });
}

export async function setMarketAccountEnabled(
  id: string,
  enabled: boolean,
): Promise<void> {
  await updateMarketAccount(id, (account) =>
    account.enabled === enabled ? undefined : { ...account, enabled },
  );
}

async function updateMarketAccount(
  id: string,
  update: (current: MarketAccount) => MarketAccount | undefined,
) {
  await accounts.update(id, (current) => {
    if (!current)
      throw new Error('No such market account. Check Settings → Markets.');
    return update(current);
  });
}

/**
 * Remove the market accounts that use a registrar account's key, when that
 * registrar account is removed.
 */
export async function removeMarketAccountsOf(
  registrarAccountId: string,
): Promise<void> {
  // The registrar credential has been revoked. Read after revocation to see
  // links another Worker committed before it.
  for (const account of Object.values(await accounts.readPersisted())) {
    if (account.registrarAccountId === registrarAccountId) {
      await removeMarketAccountData(
        account.id,
        (current) => current.registrarAccountId === registrarAccountId,
      );
    }
  }
}

/**
 * Remove an account, its credentials and its synced listings. Its sales and
 * the `sold` events they wrote stay: they're history, not the account's.
 */
export async function removeMarketAccount(id: string): Promise<void> {
  marketAccount(id);
  await removeMarketAccountData(id, () => true);
}

async function removeMarketAccountData(
  id: string,
  stillLinked: (account: MarketAccount) => boolean,
): Promise<void> {
  await saveInOrder(id, async () => {
    const changes = [
      credentials.prepareDelete(id, 'durable'),
      lastSync.prepareDelete(id, 'durable'),
      ...cleanup.flatMap((prepare) => prepare(id)),
      accounts.prepareDelete(id, 'durable'),
    ];
    for (let attempt = 0; attempt < 3; attempt++) {
      const pending = accounts.captureWriteCondition(
        id,
        (value) =>
          value != null &&
          typeof value === 'object' &&
          stillLinked(value as MarketAccount),
      );
      if (!pending) {
        const current = accounts.get(id);
        if (!current || !stillLinked(current)) return;
        for (const change of changes) await change.write();
        return;
      }
      const condition = await pending;
      if (
        !condition ||
        (await commitNamespaceChangesIf(changes, condition.commit))
      )
        return;
    }
    throw new Error('The market account changed during removal. Try again.');
  });
}
