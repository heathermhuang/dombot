import { registrars } from '@aoxborrow/registrar-client';
import { z } from 'zod';
import { recipientStatus } from './verified-recipient';
import { salesMailReady } from './sales-notifications';
import { messageSchema } from '../shared/hosted-sales';
import type { SessionUser } from './accounts';
import {
  CONNECTION_RESULT_CONTRACT,
  CONNECTION_RESULT_HEADER,
} from '../shared/connection-contract';
import { workspaceConnection } from './workspaces';
import { PROOF_HEADER, signGatewayRequest } from '../shared/gateway-proof';
import { livePortfolioInventory } from '../shared/portfolio-inventory';
import {
  archiveRows,
  ownedAndRenewing,
  ownershipByDomain,
  standingOf,
} from '../shared/ownership';
import { Accounts } from './accounts';
import { hasSqliteTable } from '../shared/sqlite-schema';
import { isFreshRegistrationObservation } from '../shared/registration-observation';
import { domainKey } from '../shared/account-key';
import { toAscii } from '../shared/domain-name';
import { qualifyRenewalDate } from '../shared/renewal-date';
import { renewalPriceAge } from '../shared/renewal-price-age';
import type {
  ConnectRegistrarResult,
  ImportPlan,
  CachedSnapshot,
  RegistrarMeta,
  RegistrationLookup,
  DomainEvent,
} from '../shared/ipc';
import type { ImportedDomain } from '../shared/imported-domains';
import type { MarketListing, MarketSale } from '../shared/markets';
import type {
  SalesInboxItem,
  SalesListing,
  SalesPage,
  SalesThread,
} from '../shared/sales-api';
import type { RenewalNoticeRow } from '../shared/notification-policy';

export type Owner = Pick<SessionUser, 'id' | 'workspace_id'>;
type Reminder = RenewalNoticeRow & {
  key: string;
  cycle: string;
  stage: string;
  decision: { value: string; revision: string } | null;
};
export class MobileReadError extends Error {
  constructor(
    readonly status: number,
    message = 'Portfolio unavailable',
  ) {
    super(message);
  }
}

export async function portfolioReader(env: HostedEnv, owner: Owner) {
  const id = owner.workspace_id;
  const connection = await workspaceConnection(env, id);
  if (!connection) return null;
  const { service, key } = connection;
  // Only fixed operations below are exposed to the device.
  async function read<T>(
    path: string,
    body?: unknown,
    method = body ? 'POST' : 'GET',
    recipientVerified = false,
    dnsWriteApproved = false,
  ): Promise<T> {
    const request = new Request('https://workspace.internal' + path, {
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://workspace.internal',
        ...(path === '/api/owner-transaction'
          ? { 'x-dombot-owner-transaction': '1' }
          : {}),
        ...(path === '/api/connectRegistrarAccount'
          ? { [CONNECTION_RESULT_HEADER]: CONNECTION_RESULT_CONTRACT }
          : {}),
      },
      method,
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
          ? {
              purpose: 'sales-owner',
              recipientVerified,
              ...(dnsWriteApproved ? { dnsWriteApproved: true } : {}),
            }
          : undefined,
      ),
    );
    const response = await service.fetch(request);
    if (!response.ok) {
      const error =
        response.status < 500
          ? await response.json<{ error?: string }>().catch(() => null)
          : null;
      if (!error && !response.bodyUsed) await response.body?.cancel();
      throw new MobileReadError(response.status, error?.error?.slice(0, 350));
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
    // Older tenants ignore the limit and still return twenty rows.
    // Advance by the actual page length without repeating the first page.
    const limit = 1000;
    for (
      let pageNumber = 0;
      pageNumber < 50 && all.length < limit;
      pageNumber++
    ) {
      const page = await read<{ items: Reminder[]; count: number }>(
        '/notifications/decisions?timeZone=' +
          encodeURIComponent(zone) +
          '&offset=' +
          all.length +
          '&limit=' +
          (limit - all.length),
      );
      if (
        !Array.isArray(page.items) ||
        !Number.isSafeInteger(page.count) ||
        page.count < 0 ||
        page.items.length > limit - all.length
      )
        throw new MobileReadError(503);
      all.push(...page.items);
      if (all.length >= page.count) return { items: all, more: false };
      if (!page.items.length) throw new MobileReadError(503);
    }
    return { items: all, more: true };
  }
  async function inquiries(cursor?: string) {
    const page = await read<{ items: SalesInboxItem[]; cursor: string | null }>(
      '/sales/inbox?verification=verified' +
        (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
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
      cursor: page.cursor,
    };
  }
  async function salePages() {
    const items: SalesListing[] = [];
    let cursor: string | null = null;
    try {
      for (let page = 0; page < 10; page++) {
        const result: SalesPage<SalesListing> = await read(
          '/sales/listings' +
            (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''),
        );
        items.push(...result.items);
        cursor = result.cursor;
        if (!cursor) return { items, incomplete: false };
      }
      return { items, incomplete: true };
    } catch {
      return { items, incomplete: true };
    }
  }
  type Inventory = {
    salesEnabled?: boolean;
    snapshot: CachedSnapshot;
    imports: Record<string, ImportedDomain>;
    accounts: RegistrarMeta[];
    events: DomainEvent[];
    sales: MarketSale[];
    listings: MarketListing[];
  };
  async function inventory(): Promise<Inventory> {
    try {
      const data = await read<Inventory>('/api/mobile-portfolio', {});
      if (
        !data?.snapshot?.pricing ||
        !Object.hasOwn(data.snapshot, 'portfolio') ||
        !data.imports ||
        !Array.isArray(data.accounts) ||
        !Array.isArray(data.events) ||
        !Array.isArray(data.sales) ||
        !Array.isArray(data.listings)
      )
        throw new MobileReadError(503);
      return data;
    } catch (error) {
      // Only the previous engine's explicit unsupported-method response
      // permits the legacy sequence during a rolling deployment.
      if (!(
        error instanceof MobileReadError &&
        error.status === 404 &&
        error.message === 'Unknown method'
      ))
        throw error;
    }
    const snapshot = await rpc<CachedSnapshot>('hydrateFromCache');
    const imports =
      await rpc<Record<string, ImportedDomain>>('getImportedDomains');
    const accounts = await rpc<RegistrarMeta[]>('getRegistrarMetadata');
    const events = await rpc<DomainEvent[]>('getDomainEvents');
    const sales = await rpc<MarketSale[]>('getMarketSales');
    const listings = await rpc<MarketListing[]>('getMarketListings');
    return { snapshot, imports, accounts, events, sales, listings };
  }
  async function holdings() {
    const {
      snapshot,
      imports,
      accounts,
      events,
      sales,
      listings,
      salesEnabled,
    } = await inventory();
    const publicPages = await salePages();
    let routes: Record<string, string> | undefined;
    const listingIds = publicPages.items
      .filter((item) => item.published)
      .map((item) => item.draft.id);
    // With no published pages there is no public route to reconcile.
    if (
      listingIds.length &&
      (await hasSqliteTable(env.CONTROL_DB, 'public_domain_routes'))
    ) {
      const located = await env.CONTROL_DB.prepare(
        "SELECT listing_id,revision FROM public_domain_routes WHERE workspace_id=? AND state='active' AND listing_id IN (SELECT value FROM json_each(?))",
      )
        .bind(id, JSON.stringify(listingIds))
        .all<{ listing_id: string; revision: string }>();
      routes = Object.fromEntries(
        located.results.map((route) => [route.listing_id, route.revision]),
      );
    }
    const synced = new Set(
      (snapshot.portfolio?.domains ?? []).map((d) => toAscii(d.domainName)),
    );
    const names = [
      ...new Set([
        ...Object.keys(imports).filter((name) => !synced.has(name)),
        ...Array.from(ownershipByDomain(events, sales))
          .filter(
            ([name, state]) =>
              !synced.has(name) && (state.removal || state.sale),
          )
          .map(([name]) => name),
      ]),
    ];
    const registration: Record<string, RegistrationLookup> = {};
    const pageSize = 2000;
    let refreshNames: string[] = [];
    if (names.length) {
      const refreshPage =
        Math.floor(Date.now() / 600_000) % Math.ceil(names.length / pageSize);
      for (let offset = 0; offset < names.length; offset += pageSize) {
        const page = names.slice(offset, offset + pageSize);
        const batch = await rpc<Record<string, RegistrationLookup>>(
          'lookupRegistrations',
          [page, { maxQueries: 0 }],
        ).catch(() => null);
        if (!batch) break;
        Object.assign(registration, batch);
        if (offset / pageSize === refreshPage)
          refreshNames = page.filter((name) => !Object.hasOwn(batch, name));
      }
    }
    async function refreshRegistration() {
      const limiter = new Accounts(env.CONTROL_DB, env.AUTH_PEPPER);
      if (!(await limiter.rateLimit('mobile-registration:' + id, 1))) return;
      if (!(await limiter.rateLimit('provider:' + id, 20))) return;
      await rpc('lookupRegistrations', [refreshNames, { maxQueries: 8 }]);
    }
    return {
      portfolio: {
        ...(salesEnabled !== undefined ? { salesEnabled } : {}),
        ...projectHoldings(
          snapshot,
          imports,
          accounts,
          events,
          sales,
          listings,
          registration,
          { ...publicPages, routes },
        ),
      },
      refreshRegistration: refreshNames.length
        ? refreshRegistration
        : undefined,
    };
  }
  const leadPath = (lead: string) =>
    '/sales/inbox/' + z.string().uuid().parse(lead);
  async function thread(lead: string, cursor?: string) {
    const result = await read<SalesThread>(
      leadPath(lead) + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''),
    );
    if (result.verification !== 'verified' || result.status === 'spam')
      throw new MobileReadError(404);
    return result;
  }
  async function canReply(email: string) {
    return (
      salesMailReady(env) && (await recipientStatus(env, id, email)).verified
    );
  }
  async function conversation(lead: string, email: string, cursor?: string) {
    const data = await thread(lead, cursor);
    const delivery = new Map(
      data.deliveries
        .filter((d) => d.kind === 'buyer-reply')
        .map((d) => [d.message_id, d.state]),
    );
    return {
      id: data.id,
      revision: data.revision,
      domain: data.original.snapshot.domain,
      name: data.original.name,
      offer: data.original.offer,
      receivedAt: data.receivedAt,
      original: data.original.message,
      canReply: await canReply(email),
      messages: data.messages
        .filter((m) => m.direction === 'buyer' || m.direction === 'reply')
        .map((m) => ({
          id: m.id,
          body: m.body,
          direction: m.direction,
          createdAt: m.createdAt,
          delivery: m.direction === 'reply' ? delivery.get(m.id) : undefined,
        })),
      cursor: data.cursor,
    };
  }
  async function reply(
    lead: string,
    email: string,
    message: z.infer<typeof messageSchema>,
  ) {
    if (!(await canReply(email))) throw new MobileReadError(403);
    // The tenant owns revision checks, recipient selection, suppression and idempotency.
    return read<{ id: string }>(
      leadPath(lead) + '/messages',
      messageSchema.parse({ ...message, direction: 'reply' }),
      'POST',
      true,
    );
  }
  async function block(lead: string, revision: string) {
    const current = await thread(lead);
    if (current.revision !== revision) throw new MobileReadError(409);
    return read<{ ok: boolean }>(
      leadPath(lead),
      { revision, status: 'spam', followUpAt: current.followUpAt },
      'PATCH',
    );
  }
  return {
    holdings,
    rpc,
    read,
    canReply,
    previewImport: (rows: unknown[]) =>
      rpc<ImportPlan>('previewDomainImport', [rows]),
    addDomains: (rows: unknown[], importId: string) =>
      rpc<ImportPlan>('importDomains', [rows, { importId }]),
    connectRegistrar: (
      name: string,
      creds: Record<string, string>,
      label: string,
    ) =>
      rpc<ConnectRegistrarResult>('connectRegistrarAccount', [
        name,
        creds,
        label,
      ]),
    async firstSync(registrar: string, accountId: string) {
      await rpc('syncRegistrar', [registrar, accountId]);
      const accounts = await rpc<RegistrarMeta[]>('getRegistrarMetadata');
      const sync = accounts.find(
        (a) =>
          a.name === registrar &&
          (a.accountId ?? a.name) === accountId &&
          a.enabled,
      )?.sync;
      return sync?.lastSyncedAt &&
        sync.lastError === null &&
        Number.isSafeInteger(sync.domainCount) &&
        sync.domainCount >= 0
        ? sync.domainCount
        : null;
    },
    reminders,
    inquiries,
    thread,
    conversation,
    reply,
    block,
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
  evidence: Record<string, RegistrationLookup> = {},
  publicPages?: {
    items: SalesListing[];
    incomplete: boolean;
    routes?: Record<string, string>;
  },
  now = Date.now(),
) {
  const synced = (snapshot.portfolio?.domains ?? []).map((d) => ({
    ...d,
    expirationDate: d.expirationDate ? new Date(d.expirationDate) : null,
    createdDate: d.createdDate ? new Date(d.createdDate) : null,
  }));
  const { live } = livePortfolioInventory(synced, imports);
  const registration = Object.fromEntries(
    Object.entries(evidence).filter(([, observation]) =>
      isFreshRegistrationObservation(observation.checkedAt, now),
    ),
  );
  const ownership = ownershipByDomain(events, sales);
  const { owned, renewing } = ownedAndRenewing(
    live,
    events,
    registration,
    now,
    sales,
  );
  const publicByDomain = new Map(
    publicPages?.items.map((item) => [item.draft.domain, item]),
  );
  const saleState = (name: string) => {
    const item = publicByDomain.get(name);
    if (!item) return publicPages?.incomplete === false ? 'none' : 'unknown';
    if (!item.published) return 'draft';
    if (item.availability === 'paused') return 'paused';
    if (
      item.availability !== 'available' ||
      item.controlExpiresAt <= now ||
      (item.published.sourceValidUntil ?? Infinity) <= now ||
      (publicPages?.routes &&
        publicPages.routes[item.draft.id] !== item.published.revision)
    )
      return 'needs-review';
    return 'live';
  };
  const due = new Set(renewing.map(domainKey));
  const sources = new Map(accounts.map((a) => [a.accountId ?? a.name, a]));
  const markets = new Map<string, Set<string>>();
  for (const listing of listings) {
    if (!listing.forSale) continue;
    const name = toAscii(listing.name);
    const existing = markets.get(name) ?? new Set<string>();
    existing.add(listing.market);
    markets.set(name, existing);
  }
  const projectRow = (raw: (typeof live)[number]) => {
    const d = qualifyRenewalDate(raw);
    const name = toAscii(d.domainName);
    const key = domainKey(d),
      accountId = d.accountId ?? d.registrar;
    const source = d.source === 'imported' ? undefined : sources.get(accountId);
    const price = snapshot.pricing[key];
    const age = renewalPriceAge(price);
    const provider = Object.entries(registrars).find(
      ([id]) => id === d.registrar,
    )?.[1];
    return {
      key,
      name,
      registrar: d.registrar,
      accountId,
      label:
        source?.displayName ||
        d.importedRegistrarLabel ||
        provider?.displayName ||
        'Imported',
      account: source?.accountLabel || d.accountLabel || '',
      imported: d.source === 'imported',
      created: day(d.createdDate),
      expires: day(d.expirationDate),
      renewal: day(d.renewalDate),
      auto: d.autoRenewUnknown ? null : d.autoRenew,
      checked:
        d.parkio?.lastSuccessfulCheckAt ?? source?.sync.lastSyncedAt ?? null,
      failed: !!(source?.sync.lastError || d.parkio?.error),
      canSync: !!source?.enabled && !d.parkio && d.source !== 'imported',
      provider: provider ? 'https://' + provider.website + '/' : null,
      renewing: due.has(key) && d.parkio?.missingSince == null,
      markets: [...(markets.get(name) ?? [])],
      publicSale: saleState(name),
      listingId: publicByDomain.get(name)?.draft.id ?? null,
      registered: registration[name]?.registered ?? null,
      archive: standingOf(
        d,
        ownership.get(name),
        registration[name]?.registered,
        now,
      ).label,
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
  };
  const rows = owned.map(projectRow);
  const ownedKeys = new Set(rows.map((row) => row.key));
  const archive = [
    ...live.filter((row) => !ownedKeys.has(domainKey(row))),
    ...archiveRows(ownership, live, accounts),
  ].map(projectRow);
  return {
    rows,
    archive,
    activity: [...events]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 100)
      .map(({ id, domain, type, setting, date, createdAt, accountId }) => ({
        id,
        domain: toAscii(domain),
        type,
        setting,
        date,
        createdAt,
        accountId,
      })),
    publicSalesIncomplete: publicPages?.incomplete ?? true,
    accounts: accounts
      .filter((a) => a.enabled && a.configured)
      .map((a) => ({
        id: a.accountId ?? a.name,
        registrar: a.name,
        label: a.accountLabel || a.displayName,
        provider: a.displayName || a.name,
        checked: a.sync.lastSyncedAt,
        failed: !!a.sync.lastError,
      })),
    incomplete:
      !!snapshot.portfolio?.errors?.length ||
      (!snapshot.portfolio && accounts.some((a) => a.enabled && a.configured)),
  };
}
