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
import { workspaceKey, workspaceService, workspaceFor } from './workspaces';
import { PROOF_HEADER, signGatewayRequest } from '../shared/gateway-proof';
import { livePortfolioInventory } from '../shared/portfolio-inventory';
import { ownedAndRenewing } from '../shared/ownership';
import { domainKey } from '../shared/account-key';
import { toAscii } from '../shared/domain-name';
import { qualifyRenewalDate } from '../shared/renewal-date';
import { renewalPriceAge } from '../shared/renewal-price-age';
import type {
  ImportPlan,
  CachedSnapshot,
  RegistrarMeta,
  DomainEvent,
} from '../shared/ipc';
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
  async function read<T>(
    path: string,
    body?: unknown,
    method = body ? 'POST' : 'GET',
    recipientVerified = false,
  ): Promise<T> {
    const request = new Request('https://workspace.internal' + path, {
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://workspace.internal',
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
          ? { purpose: 'sales-owner', recipientVerified }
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
    previewImport: (rows: unknown[]) =>
      rpc<ImportPlan>('previewDomainImport', [rows]),
    addDomains: (rows: unknown[], importId: string) =>
      rpc<ImportPlan>('importDomains', [rows, { importId }]),
    connectRegistrar: (
      name: string,
      creds: Record<string, string>,
      label: string,
    ) =>
      rpc<{ success: boolean; status?: number }>('connectRegistrarAccount', [
        name,
        creds,
        label,
      ]),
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
    const source = d.source === 'imported' ? undefined : sources.get(accountId);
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
