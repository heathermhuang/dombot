import { registrars } from '@aoxborrow/registrar-client';
import { z } from 'zod';
import type { SessionUser } from './accounts';
import { workspaceKey, workspaceService, workspaceFor } from './workspaces';
import { PROOF_HEADER, signGatewayRequest } from '../shared/gateway-proof';
import { livePortfolioInventory } from '../shared/portfolio-inventory';
import { ownedAndRenewing } from '../shared/ownership';
import { domainKey } from '../shared/account-key';
import { toAscii } from '../shared/domain-name';
import { qualifyRenewalDate } from '../shared/renewal-date';
import { renewalPriceAge } from '../shared/renewal-price-age';
import type { CachedSnapshot, RegistrarMeta, DomainEvent } from '../shared/ipc';
import type { ImportedDomain } from '../shared/imported-domains';
import type { MarketListing, MarketSale } from '../shared/markets';
import type { SalesInboxItem, SalesThread } from '../shared/sales-api';
import type { RenewalNoticeRow } from '../shared/notification-policy';

export type Owner = Pick<SessionUser, 'id' | 'workspace_id'>;
type Reminder = RenewalNoticeRow & {
  key: string;
  cycle: string;
  stage: string;
  decision: { value: string; revision: string } | null;
};
export class MobileReadError extends Error {
  constructor(readonly status: number) {
    super('Portfolio unavailable');
  }
}

export async function portfolioReader(env: HostedEnv, owner: Owner) {
  const id = owner.workspace_id;
  const workspace = await workspaceFor(env, id);
  if (!workspace) return null;
  const service = workspaceService(env, workspace.binding);
  const key = await workspaceKey(env, id);
  // Only fixed operations below are exposed to the device.
  async function read<T>(path: string, body?: unknown): Promise<T> {
    const request = new Request('https://workspace.internal' + path, {
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://workspace.internal',
      },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
      redirect: 'manual',
    });
    request.headers.set(
      PROOF_HEADER,
      await signGatewayRequest(
        key,
        id,
        owner.id,
        request,
        path.startsWith('/sales/')
          ? { purpose: 'sales-owner', recipientVerified: false }
          : undefined,
      ),
    );
    const response = await service.fetch(request);
    if (!response.ok) {
      await response.body?.cancel();
      throw new MobileReadError(response.status);
    }
    return response.json<T>();
  }
  async function rpc<T>(method: string, args: unknown[] = []) {
    const reply = await read<{ result: T }>('/api/' + method, { args });
    if (!Object.hasOwn(reply, 'result')) throw new MobileReadError(503);
    return reply.result;
  }
  async function reminders(zone: string) {
    const all: Reminder[] = [];
    for (let offset = 0; offset < 1000; offset += 20) {
      const page = await read<{ items: Reminder[]; count: number }>(
        '/notifications/decisions?timeZone=' +
          encodeURIComponent(zone) +
          '&offset=' +
          offset,
      );
      all.push(...page.items);
      if (all.length >= page.count) return { items: all, more: false };
      if (!page.items.length) throw new MobileReadError(503);
    }
    return { items: all, more: true };
  }
  async function inquiries() {
    const page = await read<{ items: SalesInboxItem[]; cursor: string | null }>(
      '/sales/inbox?verification=verified',
    );
    return {
      items: page.items
        .filter((i) => i.verification === 'verified' && i.status !== 'spam')
        .map((i) => ({
          id: i.id,
          domain: i.domain,
          updatedAt: i.updatedAt,
          status: i.status,
        })),
      more: !!page.cursor,
    };
  }
  async function holdings() {
    const snapshot = await rpc<CachedSnapshot>('hydrateFromCache');
    const imports =
      await rpc<Record<string, ImportedDomain>>('getImportedDomains');
    const accounts = await rpc<RegistrarMeta[]>('getRegistrarMetadata');
    const events = await rpc<DomainEvent[]>('getDomainEvents');
    const sales = await rpc<MarketSale[]>('getMarketSales');
    const listings = await rpc<MarketListing[]>('getMarketListings');
    return projectHoldings(
      snapshot,
      imports,
      accounts,
      events,
      sales,
      listings,
    );
  }
  return {
    holdings,
    reminders,
    inquiries,
    thread: (lead: string) =>
      read<SalesThread>('/sales/inbox/' + z.string().uuid().parse(lead)),
    decide: (body: unknown) => read('/notifications/decisions', body),
    async recheck(registrar: string, accountId: string) {
      const accounts = await rpc<RegistrarMeta[]>('getRegistrarMetadata');
      if (
        !accounts.some(
          (a) =>
            a.name === registrar &&
            (a.accountId ?? a.name) === accountId &&
            a.enabled,
        )
      )
        throw new MobileReadError(409);
      await rpc('syncRegistrar', [registrar, accountId]);
    },
  };
}

function day(value: Date | string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toISOString().slice(0, 10)
    : null;
}
export function projectHoldings(
  snapshot: CachedSnapshot,
  imports: Record<string, ImportedDomain>,
  accounts: RegistrarMeta[],
  events: DomainEvent[],
  sales: MarketSale[],
  listings: MarketListing[],
) {
  const synced = (snapshot.portfolio?.domains ?? []).map((d) => ({
    ...d,
    expirationDate: d.expirationDate ? new Date(d.expirationDate) : null,
    createdDate: d.createdDate ? new Date(d.createdDate) : null,
  }));
  const { live } = livePortfolioInventory(synced, imports);
  const { owned, renewing } = ownedAndRenewing(
    live,
    events,
    {},
    Date.now(),
    sales,
  );
  const due = new Set(renewing.map(domainKey));
  const sources = new Map(accounts.map((a) => [a.accountId ?? a.name, a]));
  const markets = new Map<string, string[]>();
  for (const listing of listings)
    if (listing.forSale)
      markets.set(listing.name, [
        ...(markets.get(listing.name) ?? []),
        listing.market,
      ]);
  const rows = owned.map((raw) => {
    const d = qualifyRenewalDate(raw);
    const key = domainKey(d),
      accountId = d.accountId ?? d.registrar;
    const source = sources.get(accountId);
    const price = snapshot.pricing[key];
    const age = renewalPriceAge(price);
    const provider = Object.entries(registrars).find(
      ([id]) => id === d.registrar,
    )?.[1];
    return {
      key,
      name: toAscii(d.domainName),
      registrar: d.registrar,
      accountId,
      label:
        source?.displayName ||
        d.importedRegistrarLabel ||
        provider?.displayName ||
        'Imported',
      account: source?.accountLabel || d.accountLabel || '',
      imported: d.source === 'imported',
      expires: day(d.expirationDate),
      renewal: day(d.renewalDate),
      auto: d.autoRenewUnknown ? null : d.autoRenew,
      checked:
        d.parkio?.lastSuccessfulCheckAt ?? source?.sync.lastSyncedAt ?? null,
      failed: !!(source?.sync.lastError || d.parkio?.error),
      canSync: !!source?.enabled && !d.parkio && d.source !== 'imported',
      provider: provider ? 'https://' + provider.website + '/' : null,
      renewing: due.has(key) && d.parkio?.missingSince == null,
      markets: markets.get(toAscii(d.domainName)) ?? [],
      price:
        age === 'unavailable'
          ? null
          : {
              amount: price.renewal,
              currency: price.currency,
              age,
              source: price.source,
              observed: price.observedAt ?? null,
            },
    };
  });
  return {
    rows,
    accounts: accounts
      .filter((a) => a.enabled)
      .map((a) => ({
        id: a.accountId ?? a.name,
        registrar: a.name,
        label: a.accountLabel || a.displayName,
        checked: a.sync.lastSyncedAt,
        failed: !!a.sync.lastError,
      })),
    incomplete:
      !!snapshot.portfolio?.errors?.length ||
      (!snapshot.portfolio && accounts.some((a) => a.enabled)),
  };
}
