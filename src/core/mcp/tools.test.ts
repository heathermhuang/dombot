import { marketId as apiMarketId } from '../api/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { localDay, type DomainEvent } from '../../shared/domain-events';
import type { ImportedDomain, RegistrationLookup } from '../../shared/ipc';
import type { ParkioCacheStatus } from '../../shared/parkio';

// ── Mock every service the tool handlers reach ───────────────────────────────
// registrarNames must be a real non-empty array: tools.ts builds z.enum() from
// it at module load. Everything else is a vi.fn scripted per test.

const findRegistrarsForDomain = vi.fn<(d: string) => string[]>();
const getConfiguredRegistrars = vi.fn(() => ['dynadot']);
const getActiveRegistrars = vi.fn(() => ['dynadot']);
const replaceDomainDnsRecords = vi.fn();
const updateDomainContacts = vi.fn();
const getDomain = vi.fn();
const listDomains = vi.fn();
const registerDomainCached = vi.fn();
const getDomainDetail = vi.fn();
const getMergedPortfolio = vi.fn();
const getPortfolio = vi.fn();
const parkioSourceStatus = vi.fn((): ParkioCacheStatus[] => []);
vi.mock('../services/parkio-projection', () => ({
  parkioSourceStatus: () => parkioSourceStatus(),
}));
const getPortfolioPricing = vi.fn(() => ({}));
const setRegistrarEnabledCached = vi.fn();
const getRegistrarMetadata = vi.fn<() => unknown[]>(() => []);

const getImportedDomains = vi.fn<() => Record<string, ImportedDomain>>(
  () => ({}),
);
vi.mock('../services/imported-domains', () => ({
  getImportedDomains: () => getImportedDomains(),
}));
const getPurchases = vi.fn<() => Record<string, unknown>>(() => ({}));
const setNotes = vi.fn();
const setPurchase = vi.fn();
const setSale = vi.fn();
const holdings = vi.fn(() => new Map<string, { sale?: DomainEvent }>());
vi.mock('../services/purchases', () => ({
  getPurchases: () => getPurchases(),
  setNotes: (...a: unknown[]) => setNotes(...a),
  setPurchase: (...a: unknown[]) => setPurchase(...a),
  setSale: (...a: unknown[]) => setSale(...a),
  holdings: () => holdings(),
}));
const getListPrices = vi.fn<() => Record<string, unknown>>(() => ({}));
const setListPrices = vi.fn();
vi.mock('../services/list-prices', () => ({
  getListPrices: () => getListPrices(),
  setListPrices: (...a: unknown[]) => setListPrices(...a),
}));
const spellings = new Map<string, string>();
const setDomainSpellings = vi.fn(
  (inputs: { domainName: string; spelling: string | null }[]) => {
    const changed: string[] = [];
    for (const { domainName, spelling } of inputs) {
      if (spelling && spelling !== domainName)
        spellings.set(domainName, spelling);
      else spellings.delete(domainName);
      changed.push(domainName);
    }
    return changed;
  },
);
vi.mock('../services/domain-spellings', () => ({
  domainSpelling: (name: string) => spellings.get(name) ?? null,
  setDomainSpellings: (...a: Parameters<typeof setDomainSpellings>) =>
    setDomainSpellings(...a),
}));
const pushSpellings = vi.fn<(names: string[]) => Promise<unknown[]>>(
  async () => [],
);
vi.mock('../services/markets/writes', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  pushSpellings: (names: string[]) => pushSpellings(names),
}));
const getManualPrices = vi.fn<() => Record<string, unknown>>(() => ({}));
const setManualPrice = vi.fn();
vi.mock('../services/pricing', () => ({
  getManualPrices: () => getManualPrices(),
  setManualPrice: (...a: unknown[]) => setManualPrice(...a),
}));
const setAlertsDismissed = vi.fn();
const setDeparturesDropped = vi.fn();
const setSaleTransferred = vi.fn();
vi.mock('../services/domain-history', () => ({
  setAlertsDismissed: (...a: unknown[]) => setAlertsDismissed(...a),
  setDeparturesDropped: (...a: unknown[]) => setDeparturesDropped(...a),
  setSaleTransferred: (...a: unknown[]) => setSaleTransferred(...a),
  // Market sync hands over its names under sale when it loads.
  provideSellingNames: () => {},
}));
const cachedLookup = vi.fn<(name: string) => RegistrationLookup | undefined>();
vi.mock('../services/registration-lookup', () => ({
  cachedRegistrationLookup: (name: string) => cachedLookup(name),
}));

vi.mock('../services/registrars', () => ({
  resolveAccount: (registrar: string, id?: string) => ({
    registrar,
    id: id ?? registrar,
    label: 'Default',
  }),
  resolveDomainAccount: (registrar: string, _domain: string, id?: string) => ({
    registrar,
    id: id ?? registrar,
    label: 'Default',
  }),
  registrarNames: ['dynadot', 'porkbun', 'godaddy'] as const,
  findRegistrarsForDomain: (d: string) => findRegistrarsForDomain(d),
  getConfiguredRegistrars: () => getConfiguredRegistrars(),
  getActiveRegistrars: () => getActiveRegistrars(),
  testRegistrarAccount: vi.fn(),
  listRegistrarDomains: (...args: unknown[]) => listDomains(...args),
  getRegistrarDomainFallback: (...args: unknown[]) => getDomain(...args),
  registerDomainCached: (...a: unknown[]) => registerDomainCached(...a),
  getDomainDetail: (...a: unknown[]) => getDomainDetail(...a),
  getMergedPortfolio: () => getMergedPortfolio(),
  getPortfolio: () => getPortfolio(),
  getPortfolioPricing: () => getPortfolioPricing(),
  setRegistrarEnabledCached: (...a: unknown[]) =>
    setRegistrarEnabledCached(...a),
  getRegistrarMetadata: () => getRegistrarMetadata(),
  getRenewalPriceLive: vi.fn(),
  syncRegistrar: vi.fn(),
}));

// Market storage isn't hydrated here: only the accounts the alerts read,
// and the sales under way that ownership reads (none).
const marketAccountViews = vi.fn((): unknown[] => []);
vi.mock('../services/markets/accounts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/markets/accounts')>()),
  marketAccountViews: () => marketAccountViews(),
}));
vi.mock('../services/exchange-rates', () => ({
  exchangeRates: () => undefined,
}));
const marketListings = vi.fn((): unknown[] => []);
vi.mock('../services/markets/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/markets/sync')>()),
  marketSales: () => [],
  marketListings: () => marketListings(),
}));

const applyDomainOp = vi.fn();
const getTransferOut = vi.fn();
vi.mock('../services/domain-ops', () => ({
  applyDomainOp: (...a: unknown[]) => applyDomainOp(...a),
  replaceDomainDnsRecords: (...a: unknown[]) => replaceDomainDnsRecords(...a),
  updateDomainContacts: (...a: unknown[]) => updateDomainContacts(...a),
  getTransferOut: (...a: unknown[]) => getTransferOut(...a),
}));

type FolderStub = {
  id: string;
  name: string;
  description: string;
  color: string;
};
const getFolders = vi.fn<
  () => { folders: FolderStub[]; assignments: Record<string, string> }
>(() => ({ folders: [], assignments: {} }));
const createFolder = vi.fn((input: Omit<FolderStub, 'id'>) => ({
  id: 'new-id',
  ...input,
}));
const updateFolder = vi.fn();
const deleteFolder = vi.fn();
const reorderFolders = vi.fn();
const assignFolder = vi.fn();
vi.mock('../services/folders', () => ({
  getFolders: () => getFolders(),
  createFolder: (i: Omit<FolderStub, 'id'>) => createFolder(i),
  updateFolder: (...a: unknown[]) => updateFolder(...a),
  deleteFolder: (...a: unknown[]) => deleteFolder(...a),
  reorderFolders: (...a: unknown[]) => reorderFolders(...a),
  assignFolder: (...a: unknown[]) => assignFolder(...a),
}));

const listEvents = vi.fn<() => DomainEvent[]>(() => []);
const nameNote = vi.fn<(d: string) => { text: string } | undefined>();
vi.mock('../services/domain-events', () => ({
  listEvents: () => listEvents(),
  eventsFor: (d: string) => listEvents().filter((e) => e.domain === d),
  nameNote: (d: string) => nameNote(d),
  newEvent: (fields: object, now: number) => ({
    ...fields,
    id: `e${now}`,
    createdAt: now,
    updatedAt: null,
  }),
}));

const broadcastPortfolioChanged = vi.fn();
vi.mock('../events', () => ({
  broadcastPortfolioChanged: () => broadcastPortfolioChanged(),
}));

import { registerTools } from './tools';
import { HOSTED_SCOPES } from './scopes';

// A fake MCP server that just records what registerTools wires up, so each
// handler can be invoked directly with parsed args.
type Tool = {
  config: {
    inputSchema: z.ZodRawShape;
    annotations?: { readOnlyHint?: boolean };
  };
  handler: (args: unknown) => Promise<{ content: { text: string }[] }>;
};
const tools = new Map<string, Tool>();
const fakeServer = {
  registerTool: (
    name: string,
    config: Tool['config'],
    handler: Tool['handler'],
  ) => {
    tools.set(name, { config, handler });
  },
} as unknown as McpServer;

registerTools(fakeServer);

describe('hosted tool scopes', () => {
  function registered(scopes: readonly string[]) {
    const names: string[] = [];
    registerTools(
      {
        registerTool: (name: string) => names.push(name),
      } as unknown as McpServer,
      scopes,
    );
    return names;
  }

  it('keeps live reads and forced refresh out of read-only and write-only grants', () => {
    for (const name of [
      'portfolio_sync',
      'registrar_sync',
      'registrar_domains',
      'domain_get',
      'domain_nameservers_get',
      'domain_dns_get',
      'market_settings_get',
      'domain_stats_get',
      'registrar_pricing',
    ]) {
      expect(registered(['portfolio:read', 'domains:write'])).not.toContain(
        name,
      );
      expect(registered(['portfolio:sync'])).toContain(name);
    }
    expect(registered(['domains:write'])).not.toContain('market_sync');
    expect(registered(['portfolio:sync'])).not.toContain('market_sync');
    expect(registered(['domains:write', 'portfolio:sync'])).toContain(
      'market_sync',
    );
    expect(registered(['portfolio:sync'])).not.toContain('folder_create');
  });
  it('exposes every upstream tool when all hosted scopes are granted', () => {
    expect(registered(HOSTED_SCOPES).sort()).toEqual([...tools.keys()].sort());
    expect(registered([])).toEqual([]);
  });

  it('keeps read-only clients from seeing local writes, registrar writes or spending tools', () => {
    const reads = registered(['portfolio:read']);
    expect(reads).toEqual(
      expect.arrayContaining([
        'folder_list',
        'portfolio_alerts',
        'domain_history',
        'portfolio_query',
      ]),
    );
    for (const name of reads) {
      expect(tools.get(name)!.config.annotations?.readOnlyHint).toBe(true);
    }
    expect(reads).not.toContain('domain_auth_code_get');
    expect(reads).not.toContain('registrar_set_enabled');
    expect(reads).not.toContain('domain_note_set');
  });

  it('requires write scope for the new local mutations and separate consent for spending', () => {
    const writes = registered(['domains:write']);
    expect(writes).not.toContain('registrar_set_enabled');
    expect(registered(['domains:write', 'portfolio:sync'])).toContain(
      'registrar_set_enabled',
    );
    expect(writes).toEqual(
      expect.arrayContaining([
        'folder_create',
        'folder_rename',
        'folder_order_set',
        'domain_nameservers_reset',
        'folder_delete',
        'portfolio_alert_dismiss',
        'domain_set_folder',
        'domain_note_set',
        'domain_asking_price_set',
        'domain_renewal_price_set',
        'domain_sale_transferred_set',
        'domain_purchase_set',
        'domain_sale_set',
      ]),
    );
    expect(writes).not.toContain('domain_renew');
    expect(writes).not.toContain('registrar_register_domain');
    expect(writes).not.toContain('registrar_transfer_domain');
    expect(registered(['domains:spend']).sort()).toEqual([
      'domain_renew',
      'registrar_register_domain',
      'registrar_transfer_domain',
    ]);
  });
});

// Invoke a tool's handler and parse its single JSON text block back to a value.
async function call(name: string, args: unknown = {}) {
  const tool = tools.get(name);
  if (!tool) throw new Error(`tool ${name} not registered`);
  const res = await tool.handler(args);
  return JSON.parse(res.content[0].text) as Record<string, unknown>;
}

const schema = (name: string) => z.object(tools.get(name)!.config.inputSchema);

beforeEach(() => {
  vi.clearAllMocks();
  parkioSourceStatus.mockReturnValue([]);
  getConfiguredRegistrars.mockReturnValue(['dynadot']);
  getActiveRegistrars.mockReturnValue(['dynadot']);
  getFolders.mockReturnValue({ folders: [], assignments: {} });
  listEvents.mockReturnValue([]);
  getImportedDomains.mockReturnValue({});
  getPurchases.mockReturnValue({});
  getListPrices.mockReturnValue({});
  getManualPrices.mockReturnValue({});
  getPortfolioPricing.mockReturnValue({});
  getRegistrarMetadata.mockReturnValue([]);
  holdings.mockReturnValue(new Map());
  nameNote.mockReturnValue(undefined);
  cachedLookup.mockReturnValue(undefined);
  getMergedPortfolio.mockReturnValue({
    domains: [],
    fetchedAt: 0,
    registrars: [],
    errors: [],
  });
});

/** A sync or user event for one name. */
let eventSeq = 0;
const event = (patch: Partial<DomainEvent>): DomainEvent => ({
  id: `E${String(++eventSeq).padStart(4, '0')}`,
  domain: 'a.com',
  type: 'added',
  source: 'sync',
  date: '2026-09-25',
  createdAt: eventSeq,
  updatedAt: null,
  accountId: 'dynadot',
  ...patch,
});

it('uses the API marketplace IDs in listings and portfolio tool filters', () => {
  const listings = schema('market_listings');
  const portfolio = schema('portfolio_query');
  for (const market of apiMarketId.options) {
    expect(listings.safeParse({ market }).success).toBe(true);
    expect(
      portfolio.safeParse({ listedOn: market, notListedOn: market }).success,
    ).toBe(true);
  }
  expect(listings.safeParse({ market: 'constructor' }).success).toBe(false);
  expect(portfolio.safeParse({ notListedOn: 'constructor' }).success).toBe(
    false,
  );
});

describe('json() payload shape', () => {
  it('wraps a result in a single pretty-printed text block', async () => {
    const tool = tools.get('registrar_list')!;
    const res = await tool.handler({});
    expect(res).toEqual({
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              all: ['dynadot', 'porkbun', 'godaddy'],
              accounts: [],
              configured: ['dynadot'],
              active: ['dynadot'],
            },
            null,
            2,
          ),
        },
      ],
    });
  });
});

describe('resolveRegistrar (via domain_set_autorenew)', () => {
  beforeEach(() =>
    applyDomainOp.mockResolvedValue({ status: 'ok', message: 'done' }),
  );

  it('says a name in Archive has no registrar to act on, not to sync', async () => {
    findRegistrarsForDomain.mockReturnValue([]);
    listEvents.mockReturnValue([
      event({ domain: 'gone.com' }),
      event({ domain: 'gone.com', type: 'removed' }),
    ]);
    await expect(
      call('domain_set_autorenew', { domain: 'gone.com', enabled: true }),
    ).rejects.toThrow(/is in Archive \(removed\)/);
    // The lookup's answer makes it Deleted.
    cachedLookup.mockImplementation((key) =>
      key === 'gone.com'
        ? {
            registered: false,
            registrar: null,
            created: null,
            expires: null,
            checkedAt: '2026-11-27',
          }
        : undefined,
    );
    await expect(
      call('domain_set_autorenew', { domain: 'gone.com', enabled: true }),
    ).rejects.toThrow(/is in Archive \(deleted\)/);
    expect(applyDomainOp).not.toHaveBeenCalled();
  });

  it('says an imported name has no registrar to act on', async () => {
    findRegistrarsForDomain.mockReturnValue([]);
    getImportedDomains.mockReturnValue({
      'mine.com': { registrar: null, addedAt: 1, updatedAt: null },
    });
    await expect(
      call('domain_set_autorenew', { domain: 'Mine.com', enabled: true }),
    ).rejects.toThrow(/is an imported domain/);
    expect(applyDomainOp).not.toHaveBeenCalled();
  });

  it('uses an explicit registrar without a cache lookup', async () => {
    await call('domain_set_autorenew', {
      registrar: 'dynadot',
      domain: 'example.com',
      enabled: true,
    });
    expect(findRegistrarsForDomain).not.toHaveBeenCalled();
    expect(applyDomainOp).toHaveBeenCalledWith(
      { registrar: 'dynadot', accountId: 'dynadot', domainName: 'example.com' },
      { kind: 'autoRenew', enabled: true },
      // Recorded in the name's history as the agent's.
      { source: 'agent' },
    );
  });

  it('resolves the registrar from the cache when omitted', async () => {
    findRegistrarsForDomain.mockReturnValue(['porkbun']);
    await call('domain_set_autorenew', {
      domain: 'example.com',
      enabled: false,
    });
    expect(applyDomainOp).toHaveBeenCalledWith(
      { registrar: 'porkbun', accountId: 'porkbun', domainName: 'example.com' },
      { kind: 'autoRenew', enabled: false },
      { source: 'agent' },
    );
  });

  it('throws a guiding error when the domain is not in the cache', async () => {
    findRegistrarsForDomain.mockReturnValue([]);
    await expect(
      call('domain_set_autorenew', { domain: 'ghost.com', enabled: true }),
    ).rejects.toThrow(/isn.t in the cached portfolio/i);
    expect(applyDomainOp).not.toHaveBeenCalled();
  });

  it('throws a disambiguation error when the cache lists it twice', async () => {
    findRegistrarsForDomain.mockReturnValue(['dynadot', 'porkbun']);
    await expect(
      call('domain_set_autorenew', { domain: 'dup.com', enabled: true }),
    ).rejects.toThrow(/multiple registrars.*dynadot, porkbun/i);
  });
});

describe('domainOp() result mapping', () => {
  beforeEach(() => findRegistrarsForDomain.mockReturnValue(['dynadot']));

  it('maps status ok to success:true and preserves status + message', async () => {
    applyDomainOp.mockResolvedValue({
      status: 'ok',
      message: 'Auto-renew enabled',
    });
    const out = await call('domain_set_autorenew', {
      domain: 'a.com',
      enabled: true,
    });
    expect(out).toEqual({
      registrar: 'dynadot',
      accountId: 'dynadot',
      success: true,
      status: 'ok',
      message: 'Auto-renew enabled',
    });
  });

  it('maps a non-ok status to success:false', async () => {
    applyDomainOp.mockResolvedValue({ status: 'failed', message: 'rejected' });
    const out = await call('domain_set_autorenew', {
      domain: 'a.com',
      enabled: true,
    });
    expect(out).toEqual({
      registrar: 'dynadot',
      accountId: 'dynadot',
      success: false,
      status: 'failed',
      message: 'rejected',
    });
  });

  it('unsupported maps to success:false too', async () => {
    applyDomainOp.mockResolvedValue({
      status: 'unsupported',
      message: 'no api',
    });
    const out = await call('domain_set_autorenew', {
      domain: 'a.com',
      enabled: true,
    });
    expect(out.success).toBe(false);
    expect(out.status).toBe('unsupported');
  });
});

describe('DNS and contact writes', () => {
  beforeEach(() => findRegistrarsForDomain.mockReturnValue(['dynadot']));

  it('delegates an empty DNS replacement and returns the raw registrar result', async () => {
    const result = { success: true, message: 'Records written' };
    replaceDomainDnsRecords.mockResolvedValue(result);
    expect(
      await call('domain_dns_set', { domain: 'a.com', records: [] }),
    ).toEqual(result);
    expect(replaceDomainDnsRecords).toHaveBeenCalledWith(
      expect.objectContaining({ registrar: 'dynadot', domainName: 'a.com' }),
      [],
      'agent',
    );
  });

  it('delegates only the supplied contact roles and returns the raw result', async () => {
    const result = { success: false, message: 'Denied' };
    updateDomainContacts.mockResolvedValue(result);
    const contacts = { registrant: fullContact(), tech: fullContact() };
    expect(
      await call('domain_contacts_set', { domain: 'a.com', contacts }),
    ).toEqual(result);
    expect(updateDomainContacts).toHaveBeenCalledWith(
      expect.objectContaining({ registrar: 'dynadot', domainName: 'a.com' }),
      contacts,
      'agent',
    );
  });
});

describe('input schemas', () => {
  it('registerInput requires a registrant contact', () => {
    const s = schema('registrar_register_domain');
    const contacts = { admin: fullContact() }; // no registrant
    expect(
      s.safeParse({
        registrar: 'dynadot',
        domain: 'a.com',
        input: { contacts },
      }).success,
    ).toBe(false);
    expect(
      s.safeParse({
        registrar: 'dynadot',
        domain: 'a.com',
        input: { contacts: { registrant: fullContact() } },
      }).success,
    ).toBe(true);
  });

  it('transferInput requires an authCode', () => {
    const s = schema('registrar_transfer_domain');
    expect(
      s.safeParse({ registrar: 'dynadot', domain: 'a.com', input: {} }).success,
    ).toBe(false);
    expect(
      s.safeParse({
        registrar: 'dynadot',
        domain: 'a.com',
        input: { authCode: 'EPP-1' },
      }).success,
    ).toBe(true);
  });

  it('domainForward rejects the read-only "masked" type', () => {
    const s = schema('domain_url_forwarding_set');
    const base = { domain: 'a.com' };
    expect(
      s.safeParse({
        ...base,
        forwards: [{ host: '@', url: 'https://x', type: 'masked' }],
      }).success,
    ).toBe(false);
    expect(
      s.safeParse({
        ...base,
        forwards: [{ host: '@', url: 'https://x', type: 'permanent' }],
      }).success,
    ).toBe(true);
  });

  it('domainForward accepts an optional https mode and rejects unknown ones', () => {
    const s = schema('domain_url_forwarding_set');
    const rule = { host: '@', url: 'https://x', type: 'permanent' };
    for (const https of ['off', 'on', 'only']) {
      expect(
        s.safeParse({ domain: 'a.com', forwards: [{ ...rule, https }] })
          .success,
      ).toBe(true);
    }
    expect(
      s.safeParse({ domain: 'a.com', forwards: [{ ...rule, https: 'yes' }] })
        .success,
    ).toBe(false);
  });

  it('registrar enum rejects an unknown registrar', () => {
    const s = schema('domain_set_autorenew');
    expect(
      s.safeParse({ registrar: 'wat', domain: 'a.com', enabled: true }).success,
    ).toBe(false);
    // optional — omitting it is fine (resolved from cache at run time).
    expect(s.safeParse({ domain: 'a.com', enabled: true }).success).toBe(true);
  });
});

describe('end-to-end handlers', () => {
  it('identifies a Park.io reconnect in query and sync results without flagging a registrar', async () => {
    const portfolio = {
      domains: [],
      fetchedAt: Date.now(),
      registrars: [],
      errors: [],
    };
    getMergedPortfolio.mockReturnValue(portfolio);
    getPortfolio.mockResolvedValue(portfolio);
    parkioSourceStatus.mockReturnValue([
      {
        sourceId: 'parkio-test',
        label: 'Park.io',
        lastSuccessfulCheckAt: Date.now() - 2 * 3600_000,
        connection: 'reconnect_required',
        paused: false,
        error: 'sign_in_required',
        nextCheckAt: null,
        count: 0,
        sync: 'blocked',
      },
    ]);

    const expected = {
      stale: true,
      staleAccounts: [],
      errors: [],
      parkioSources: [{ sourceId: 'parkio-test', nextAction: 'reconnect' }],
    };
    expect(await call('portfolio_query')).toMatchObject(expected);
    expect(getPortfolio).not.toHaveBeenCalled();
    expect(await call('portfolio_sync')).toMatchObject(expected);
    expect(getPortfolio).toHaveBeenCalledOnce();
  });

  it('portfolio_query runs the query over the merged portfolio + folders', async () => {
    getMergedPortfolio.mockReturnValue({
      domains: [
        {
          registrar: 'dynadot',
          domainName: 'a.com',
          status: 'active',
          createdDate: null,
          expirationDate: null,
          renewalDate: null,
          autoRenew: false,
          locked: false,
          privacy: false,
          nameservers: [],
          syncedAt: new Date(0),
          deleted: false,
        },
      ],
      fetchedAt: 1000,
      registrars: ['dynadot'],
      errors: [],
    });
    getFolders.mockReturnValue({ folders: [], assignments: {} });

    const out = await call('portfolio_query', {});
    expect(out.total).toBe(1);
    expect((out.rows as { domainName: string }[])[0].domainName).toBe('a.com');
    expect(out.registrars).toEqual(['dynadot']);
  });

  it('portfolio_query adds imported names no account reports', async () => {
    getMergedPortfolio.mockReturnValue({
      domains: [
        {
          registrar: 'dynadot',
          domainName: 'a.com',
          status: 'active',
          createdDate: null,
          expirationDate: null,
          renewalDate: null,
          autoRenew: false,
          locked: false,
          privacy: false,
          nameservers: [],
          syncedAt: new Date(0),
          deleted: false,
          source: 'registrar',
        },
      ],
      fetchedAt: 1000,
      registrars: ['dynadot'],
      errors: [],
    });
    getImportedDomains.mockReturnValue({
      // Synced since: the registrar's row wins.
      'a.com': { registrar: null, addedAt: 1, updatedAt: null },
      'b.com': { registrar: null, addedAt: 1, updatedAt: null },
    });
    getPurchases.mockReturnValue({
      'b.com': {
        purchaseDate: null,
        amount: null,
        currency: null,
        notes: 'hi',
      },
    });

    const out = await call('portfolio_query', { sort: 'domainName' });
    expect(
      (out.rows as { domainName: string; source: string; notes: string }[]).map(
        (r) => [r.domainName, r.source, r.notes],
      ),
    ).toEqual([
      ['a.com', 'registrar', null],
      ['b.com', 'imported', 'hi'],
    ]);
  });

  it('adds cached Archive observations while retaining historical registrar and dates', async () => {
    const checkedAt = '2026-11-27T01:00:00Z';
    const known = 'observed.test',
      free = 'free.test',
      unknown = 'unknown.test';
    getRegistrarMetadata.mockReturnValue([
      { name: 'dynadot', accountId: 'dynadot', accountLabel: 'Last account' },
    ]);
    listEvents.mockReturnValue(
      [known, free, unknown].map((domain) =>
        event({
          domain,
          type: 'removed',
          accountId: 'dynadot',
          expires: '2026-10-01',
        }),
      ),
    );
    cachedLookup.mockImplementation((domain) =>
      domain === known
        ? {
            registered: true,
            registrar: 'Current registrar, Inc.',
            registrarLabel: 'Current registrar',
            created: '2020-01-03T00:00:00Z',
            expires: '2029-01-03T00:00:00Z',
            checkedAt,
          }
        : domain === free
          ? {
              registered: false,
              registrar: null,
              created: null,
              expires: null,
              checkedAt,
            }
          : undefined,
    );
    const { rows } = await call('portfolio_query', { ownership: 'archive' });
    const byName = Object.fromEntries(
      (rows as Record<string, unknown>[]).map((row) => [row.domainName, row]),
    );
    expect(byName[known]).toMatchObject({
      accountId: 'dynadot',
      registrar: 'dynadot',
      accountLabel: 'Last account',
      createdDate: null,
      expirationDate: '2026-10-01T00:00:00.000Z',
      registrationObservation: {
        registered: true,
        registrar: 'Current registrar',
        createdDate: '2020-01-03T00:00:00.000Z',
        expirationDate: '2029-01-03T00:00:00.000Z',
        checkedAt,
      },
    });
    expect(byName[free]).toMatchObject({
      archiveLabel: 'deleted',
      expirationDate: '2026-10-01T00:00:00.000Z',
      registrationObservation: {
        registered: false,
        registrar: null,
        createdDate: null,
        expirationDate: null,
        checkedAt,
      },
    });
    expect(byName[unknown]).not.toHaveProperty('registrationObservation');
  });

  it('portfolio_query keeps held names Owned and reads Archive from the event log', async () => {
    const live = (domainName: string) => ({
      registrar: 'dynadot',
      domainName,
      status: 'active',
      createdDate: null,
      expirationDate: null,
      renewalDate: null,
      autoRenew: true,
      locked: false,
      privacy: false,
      nameservers: [],
      syncedAt: new Date(0),
      deleted: false,
    });
    getMergedPortfolio.mockReturnValue({
      domains: [live('kept.com'), live('escrow.com')],
      fetchedAt: 1000,
      registrars: ['dynadot'],
      errors: [],
    });
    listEvents.mockReturnValue([
      event({ domain: 'escrow.com' }),
      event({ domain: 'escrow.com', type: 'sold', source: 'user' }),
      event({ domain: 'gone.com' }),
      event({ domain: 'gone.com', type: 'removed' }),
    ]);
    type Row = Record<string, unknown>;
    const rows = async (args: object) =>
      ((await call('portfolio_query', args)).rows as Row[]).map((r) => ({
        domainName: r.domainName,
        ownership: r.ownership,
        archiveLabel: r.archiveLabel,
        inAccount: r.inAccount,
      }));

    // Sold but still held: Owned, awaiting transfer.
    expect(await rows({ sort: 'domainName' })).toEqual([
      {
        domainName: 'escrow.com',
        ownership: 'owned',
        archiveLabel: null,
        inAccount: true,
      },
      {
        domainName: 'kept.com',
        ownership: 'owned',
        archiveLabel: null,
        inAccount: true,
      },
    ]);
    expect(await rows({ ownership: 'archive', sort: 'domainName' })).toEqual([
      {
        domainName: 'gone.com',
        ownership: 'archive',
        archiveLabel: 'removed',
        inAccount: false,
      },
    ]);
    expect(await rows({ ownership: 'all' })).toHaveLength(3);
  });

  it('delegates live registrar inventory with the selected account', async () => {
    const row = {
      domainName: 'two-year.example',
      registrar: 'namecheap',
      accountId: 'sibling',
    };
    listDomains.mockResolvedValue([row]);
    expect(
      await call('registrar_domains', {
        registrar: 'namecheap',
        accountId: 'sibling',
      }),
    ).toEqual([row]);
    expect(listDomains).toHaveBeenCalledExactlyOnceWith('namecheap', 'sibling');
  });

  it('domain_get qualifies the direct provider fallback too', async () => {
    findRegistrarsForDomain.mockReturnValue(['namecheap']);
    getDomainDetail.mockResolvedValue(null);
    getDomain.mockResolvedValue({
      domainName: 'two-year.example',
      createdDate: new Date('2099-12-28'),
      expirationDate: new Date('2100-12-28'),
    });
    const out = await call('domain_get', {
      domain: 'two-year.example',
      refresh: true,
    });
    expect(out).toMatchObject({
      createdDate: null,
      createdDateIssue: 'future',
      expirationDate: '2100-12-28T00:00:00.000Z',
    });
  });

  it('domain_get returns cached detail when present', async () => {
    findRegistrarsForDomain.mockReturnValue(['dynadot']);
    getDomainDetail.mockResolvedValue({
      domainName: 'a.com',
      nameservers: ['ns.x'],
    });
    const out = await call('domain_get', { domain: 'a.com' });
    expect(out).toMatchObject({ domainName: 'a.com', nameservers: ['ns.x'] });
    expect(getDomain).not.toHaveBeenCalled();
  });

  it('domain_get lays detail over the synced row, which keeps what detail can’t read', async () => {
    findRegistrarsForDomain.mockReturnValue(['namecheap']);
    getMergedPortfolio.mockReturnValue({
      domains: [
        {
          domainName: 'a.com',
          registrar: 'namecheap',
          accountId: 'namecheap',
          autoRenew: true,
          locked: false,
        },
      ],
      fetchedAt: 0,
      registrars: ['namecheap'],
      errors: [],
    });
    getDomainDetail.mockResolvedValue({
      domainName: 'a.com',
      locked: true,
      nameservers: ['ns.x'],
    });
    const out = await call('domain_get', { domain: 'A.com' });
    expect(out).toMatchObject({
      domainName: 'a.com',
      autoRenew: true,
      locked: true,
      nameservers: ['ns.x'],
    });
  });

  it('domain_get falls back to a live getDomain when detail is null', async () => {
    findRegistrarsForDomain.mockReturnValue(['dynadot']);
    getDomainDetail.mockResolvedValue(null);
    getDomain.mockResolvedValue({ domainName: 'a.com', status: 'active' });
    const out = await call('domain_get', { domain: 'a.com', refresh: true });
    expect(out).toMatchObject({ domainName: 'a.com', status: 'active' });
    expect(getDomain).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'dynadot', registrar: 'dynadot' }),
      'a.com',
    );
  });

  it('domain_renew dispatches a renew op with the given years', async () => {
    findRegistrarsForDomain.mockReturnValue(['dynadot']);
    applyDomainOp.mockResolvedValue({ status: 'ok', message: 'Renewed' });
    const out = await call('domain_renew', { domain: 'a.com', years: 3 });
    expect(applyDomainOp).toHaveBeenCalledWith(
      { registrar: 'dynadot', accountId: 'dynadot', domainName: 'a.com' },
      { kind: 'renew', years: 3 },
      { source: 'agent' },
    );
    expect(out).toMatchObject({ success: true, status: 'ok' });
  });

  it('domain_renew defaults to 1 year', async () => {
    findRegistrarsForDomain.mockReturnValue(['dynadot']);
    applyDomainOp.mockResolvedValue({ status: 'ok', message: 'Renewed' });
    await call('domain_renew', { domain: 'a.com' });
    expect(applyDomainOp).toHaveBeenCalledWith(
      expect.anything(),
      { kind: 'renew', years: 1 },
      { source: 'agent' },
    );
  });

  it('domain_auth_code_get returns the code on ok', async () => {
    findRegistrarsForDomain.mockReturnValue(['dynadot']);
    applyDomainOp.mockResolvedValue({
      status: 'ok',
      message: '',
      data: { authCode: 'EPP-9' },
    });
    const out = await call('domain_auth_code_get', { domain: 'a.com' });
    expect(out).toEqual({ domain: 'a.com', authCode: 'EPP-9' });
  });

  it('domain_auth_code_get throws a non-ok outcome as the tool error', async () => {
    findRegistrarsForDomain.mockReturnValue(['dynadot']);
    applyDomainOp.mockResolvedValue({
      status: 'unsupported',
      message: 'no api',
    });
    await expect(
      call('domain_auth_code_get', { domain: 'a.com' }),
    ).rejects.toThrow('no api');
  });

  it('domain_transfer_out_get reads the transfer-out from the holding account', async () => {
    findRegistrarsForDomain.mockReturnValue(['dynadot']);
    const transferOut = {
      status: 'pending',
      rawStatus: 'Waiting For Approval',
      requestedAt: '2026-10-29T00:00:00.000Z',
      expiresAt: '2026-11-03T00:00:00.000Z',
      completedAt: null,
    };
    getTransferOut.mockResolvedValue(transferOut);
    const out = await call('domain_transfer_out_get', { domain: 'a.com' });
    expect(out).toEqual({ domain: 'a.com', transferOut });
    expect(getTransferOut).toHaveBeenCalledWith(
      expect.objectContaining({ registrar: 'dynadot', domainName: 'a.com' }),
    );
  });

  it('domain_transfer_out_get returns null when there is none', async () => {
    findRegistrarsForDomain.mockReturnValue(['dynadot']);
    getTransferOut.mockResolvedValue(null);
    const out = await call('domain_transfer_out_get', { domain: 'a.com' });
    expect(out).toEqual({ domain: 'a.com', transferOut: null });
  });

  it('domain_transfer_out_approve runs the approveTransfer op as the agent', async () => {
    findRegistrarsForDomain.mockReturnValue(['dynadot']);
    applyDomainOp.mockResolvedValue({
      status: 'ok',
      message: 'Transfer of a.com approved',
    });
    const out = await call('domain_transfer_out_approve', { domain: 'a.com' });
    expect(applyDomainOp).toHaveBeenCalledWith(
      expect.anything(),
      { kind: 'approveTransfer' },
      { source: 'agent' },
    );
    expect(out).toMatchObject({
      success: true,
      status: 'ok',
      message: 'Transfer of a.com approved',
    });
  });
});

function fullContact() {
  return {
    firstName: 'A',
    lastName: 'B',
    email: 'a@b.com',
    phone: '+1.4805551234',
    address1: '1 St',
    city: 'Town',
    postalCode: '00000',
    country: 'US',
  };
}

describe('folder tools', () => {
  const work: FolderStub = {
    id: 'f1',
    name: 'Work',
    description: 'Client names',
    color: 'green',
  };
  beforeEach(() => {
    getFolders.mockReturnValue({
      folders: [
        work,
        { id: 'f2', name: 'Ideas', description: '', color: 'blue' },
      ],
      assignments: { 'a.com': 'f1', 'b.com': 'f1' },
    });
    getMergedPortfolio.mockReturnValue({
      domains: [{ domainName: 'a.com' }, { domainName: 'd.com' }],
      fetchedAt: 0,
      registrars: [],
      errors: [],
    });
  });

  it('folder_list counts domains per folder', async () => {
    const out = (await call('folder_list')) as {
      folders: { id: string; domainCount: number }[];
    };
    expect(out.folders.map((f) => [f.id, f.domainCount])).toEqual([
      ['f1', 2],
      ['f2', 0],
    ]);
  });

  it('folder_create defaults the color and broadcasts', async () => {
    const out = await call('folder_create', { name: 'Sale' });
    expect(createFolder).toHaveBeenCalledWith({
      name: 'Sale',
      description: '',
      color: 'blue',
    });
    expect(out).toMatchObject({ id: 'new-id', name: 'Sale', domainCount: 0 });
    expect(broadcastPortfolioChanged).toHaveBeenCalled();
  });

  it('folder_create rejects a duplicate name', async () => {
    await expect(call('folder_create', { name: 'work' })).rejects.toThrow(
      /already exists/,
    );
    expect(createFolder).not.toHaveBeenCalled();
  });

  it('folder_rename resolves by name and keeps its own name free', async () => {
    const out = await call('folder_rename', { folder: 'work', name: 'Work' });
    expect(updateFolder).toHaveBeenCalledWith('f1', { name: 'Work' });
    expect(out).toEqual({ id: 'f1', name: 'Work', previousName: 'Work' });
    await expect(
      call('folder_rename', { folder: 'f1', name: 'Ideas' }),
    ).rejects.toThrow(/already exists/);
  });

  it('folder_rename / folder_delete refuse unknown folders', async () => {
    await expect(
      call('folder_rename', { folder: 'Hidden', name: 'X' }),
    ).rejects.toThrow(/folder_list/);
    await expect(call('folder_delete', { folder: 'Nope' })).rejects.toThrow(
      /folder_list/,
    );
    expect(deleteFolder).not.toHaveBeenCalled();
  });

  it('folder_order_set resolves names, dedupes, and broadcasts', async () => {
    await call('folder_order_set', { folders: ['Ideas', 'f2', 'work'] });
    expect(reorderFolders).toHaveBeenCalledWith(['f2', 'f1']);
    expect(broadcastPortfolioChanged).toHaveBeenCalled();
    await expect(
      call('folder_order_set', { folders: ['Nope'] }),
    ).rejects.toThrow(/folder_list/);
  });

  it('folder_delete reports how many domains went back to no folder', async () => {
    const out = await call('folder_delete', { folder: 'Work' });
    expect(deleteFolder).toHaveBeenCalledWith('f1');
    expect(out).toEqual({
      id: 'f1',
      name: 'Work',
      deleted: true,
      unassigned: 2,
    });
  });

  it('domain_set_folder assigns by name or null', async () => {
    expect(
      await call('domain_set_folder', { domain: 'D.com', folder: 'ideas' }),
    ).toEqual({
      domain: 'd.com',
      folder: { id: 'f2', name: 'Ideas' },
      previous: null,
    });
    expect(assignFolder).toHaveBeenLastCalledWith('d.com', 'f2');

    expect(
      await call('domain_set_folder', { domain: 'a.com', folder: null }),
    ).toMatchObject({ previous: { id: 'f1', name: 'Work' } });
    expect(assignFolder).toHaveBeenLastCalledWith('a.com', null);
    expect(broadcastPortfolioChanged).toHaveBeenCalledTimes(2);
  });

  it('domain_set_folder accepts an Archive name from the event log', async () => {
    listEvents.mockReturnValue([event({ domain: 'gone.com' })]);
    await call('domain_set_folder', { domain: 'gone.com', folder: 'f1' });
    expect(assignFolder).toHaveBeenCalledWith('gone.com', 'f1');
  });

  it('domain_set_folder rejects a name not in the portfolio or an unknown folder', async () => {
    await expect(
      call('domain_set_folder', { domain: 'x.com', folder: 'Work' }),
    ).rejects.toThrow(/isn't in your portfolio/);
    await expect(
      call('domain_set_folder', { domain: 'a.com', folder: 'Nope' }),
    ).rejects.toThrow(/No folder named/);
    expect(assignFolder).not.toHaveBeenCalled();
  });
});

describe('local write tools', () => {
  beforeEach(() => {
    getMergedPortfolio.mockReturnValue({
      domains: [{ domainName: 'a.com' }],
      fetchedAt: 0,
      registrars: [],
      errors: [],
    });
  });

  it('refuse a name DomBot doesn’t know', async () => {
    await expect(
      call('domain_note_set', { domain: 'x.com', notes: 'hi' }),
    ).rejects.toThrow(/isn't in your portfolio/);
    expect(setNotes).not.toHaveBeenCalled();
  });

  it('domain_note_set saves the note and reports what was kept', async () => {
    setNotes.mockReturnValue({ notes: 'Brandable' });
    expect(
      await call('domain_note_set', { domain: 'A.com', notes: 'Brandable' }),
    ).toEqual({ domain: 'a.com', notes: 'Brandable' });
    expect(setNotes).toHaveBeenCalledWith('a.com', 'Brandable');
    expect(broadcastPortfolioChanged).toHaveBeenCalled();
  });

  it('domain_capitalization_set saves it and sends it to the markets', async () => {
    pushSpellings.mockResolvedValueOnce([
      { name: 'a.com', market: 'Afternic', message: 'No.' },
    ]);
    expect(
      await call('domain_capitalization_set', {
        domain: 'a.com',
        capitalization: 'A.com',
      }),
    ).toEqual({
      domain: 'a.com',
      capitalization: 'A.com',
      marketErrors: [{ name: 'a.com', market: 'Afternic', message: 'No.' }],
    });
    expect(setDomainSpellings).toHaveBeenCalledWith([
      { domainName: 'a.com', spelling: 'A.com' },
    ]);
    expect(pushSpellings).toHaveBeenCalledWith(['a.com']);
    expect(broadcastPortfolioChanged).toHaveBeenCalled();
  });

  it('domain_asking_price_set clears what it leaves out', async () => {
    getListPrices.mockReturnValue({
      'a.com': { amount: '2500', currency: 'USD', updatedAt: 1 },
    });
    expect(
      await call('domain_asking_price_set', {
        domain: 'a.com',
        amount: '2500',
        currency: 'usd',
      }),
    ).toEqual({
      domain: 'a.com',
      askingPrice: {
        amount: '2500',
        minOffer: null,
        floor: null,
        currency: 'USD',
      },
    });
    expect(setListPrices).toHaveBeenCalledWith([
      {
        domainName: 'a.com',
        amount: '2500',
        minOffer: null,
        floor: null,
        currency: 'usd',
      },
    ]);
  });

  it('portfolio_asking_prices_import copies listed prices, filling gaps, keeping yours', async () => {
    const listing = (over: Record<string, unknown>) => ({
      market: 'afternic',
      accountId: 'x',
      status: 'active',
      price: '2500',
      minOffer: '1000',
      floor: null,
      currency: 'USD',
      ...over,
    });
    getMergedPortfolio.mockReturnValue({
      domains: [{ domainName: 'a.com' }, { domainName: 'b.com' }],
      fetchedAt: 0,
      registrars: [],
      errors: [],
    });
    marketListings.mockReturnValue([
      listing({ name: 'a.com' }),
      listing({ name: 'a.com', market: 'sedo', price: '3000', minOffer: null }),
      listing({ name: 'b.com', price: '900' }),
      // Listed, but no registrar holds it: not in the portfolio.
      listing({ name: 'elsewhere.com', price: '700' }),
    ]);
    getListPrices.mockReturnValue({
      'b.com': { amount: '500', currency: 'USD', updatedAt: 1 },
    });
    const result = (await call('portfolio_asking_prices_import', {})) as {
      imported: { domain: string; market: string }[];
      kept: string[];
      notInPortfolio: number;
    };
    expect(setListPrices).toHaveBeenCalledWith([
      {
        domainName: 'a.com',
        amount: '3000',
        minOffer: '1000',
        floor: null,
        currency: 'USD',
      },
    ]);
    expect(result.imported.map((r) => r.market)).toEqual(['sedo']);
    expect(result.kept).toEqual(['b.com']);
    expect(result.notInPortfolio).toBe(1);
    await expect(
      call('portfolio_asking_prices_import', { domains: ['elsewhere.com'] }),
    ).rejects.toThrow(/isn't in your portfolio/);

    setListPrices.mockClear();
    await call('portfolio_asking_prices_import', {
      source: 'afternic',
      replace: true,
    });
    expect(setListPrices.mock.calls[0][0]).toEqual([
      expect.objectContaining({
        domainName: 'a.com',
        amount: '2500',
        minOffer: '1000',
      }),
      expect.objectContaining({ domainName: 'b.com', amount: '900' }),
    ]);
  });

  it('returns GoDaddy quote provenance and billing context for the selected holding', async () => {
    const { getRenewalPriceLive } = await import('../services/registrars');
    const price = {
      domain: 'example.com',
      registrar: 'godaddy',
      accountId: 'selected',
      currency: 'JPY',
      renewal: 1159,
      source: 'api',
      observedAt: 100,
      inventoryAt: 80,
      quoteSource: 'saved',
    } as const;
    vi.mocked(getRenewalPriceLive).mockResolvedValueOnce(price);
    expect(
      await call('domain_renewal_price', {
        registrar: 'godaddy',
        accountId: 'selected',
        domain: 'example.com',
      }),
    ).toMatchObject({
      ...price,
      note: expect.stringContaining('active add-ons'),
    });
    expect(getRenewalPriceLive).toHaveBeenCalledExactlyOnceWith(
      'godaddy',
      'example.com',
      'selected',
    );
  });

  it('domain_renewal_price_set defaults to USD and clears with null', async () => {
    await call('domain_renewal_price_set', { domain: 'a.com', amount: '89' });
    expect(setManualPrice).toHaveBeenLastCalledWith('a.com', {
      amount: '89',
      currency: 'USD',
    });
    expect(
      await call('domain_renewal_price_set', { domain: 'a.com', amount: null }),
    ).toEqual({ domain: 'a.com', renewalPrice: null });
    expect(setManualPrice).toHaveBeenLastCalledWith('a.com', null);
  });

  it('registrar_set_enabled resolves the account and broadcasts', async () => {
    setRegistrarEnabledCached.mockResolvedValue({
      domains: [],
      fetchedAt: null,
      errors: [],
    });
    const out = await call('registrar_set_enabled', {
      registrar: 'dynadot',
      enabled: false,
    });
    expect(setRegistrarEnabledCached).toHaveBeenCalledWith(
      'dynadot',
      false,
      'dynadot',
    );
    expect(out).toMatchObject({
      accountId: 'dynadot',
      registrar: 'dynadot',
      enabled: false,
    });
    expect(broadcastPortfolioChanged).toHaveBeenCalled();
  });
});

describe('history, purchases, sales and alerts', () => {
  beforeEach(() => {
    getMergedPortfolio.mockReturnValue({
      domains: [{ domainName: 'a.com' }],
      fetchedAt: 0,
      registrars: [],
      errors: [],
    });
  });

  it('domain_purchase_set records as the agent and keeps the note', async () => {
    getPurchases.mockReturnValue({
      'a.com': {
        purchaseDate: '2025-01-02',
        amount: '1200.00',
        currency: 'USD',
        purchaseType: 'purchased',
        notes: 'keep me',
      },
    });
    const out = await call('domain_purchase_set', {
      domain: 'a.com',
      date: '2025-01-02',
      amount: '1200',
      currency: 'USD',
      resolves: 'E1',
    });
    expect(setPurchase).toHaveBeenCalledWith(
      {
        domainName: 'a.com',
        kind: undefined,
        resolves: 'E1',
        purchaseDate: '2025-01-02',
        amount: '1200',
        currency: 'USD',
        notes: 'keep me',
      },
      'agent',
    );
    expect(out).toMatchObject({
      paid: { amount: '1200.00', kind: 'purchased' },
      sold: null,
    });
  });

  it('domain_sale_transferred_set marks the latest sale handed over', async () => {
    const sale = event({ domain: 'a.com', type: 'sold', date: '2026-10-01' });
    listEvents.mockReturnValue([sale]);
    const out = await call('domain_sale_transferred_set', {
      domain: 'a.com',
      transferred: true,
    });
    expect(setSaleTransferred).toHaveBeenCalledWith(sale.id, true);
    expect(out).toMatchObject({ domain: 'a.com', transferred: true });
  });

  it('domain_sale_set marks a new sale, and edits one that already answers the alert', async () => {
    await call('domain_sale_set', {
      domain: 'a.com',
      amount: '5000',
      currency: 'USD',
      resolves: 'E1',
    });
    // A priced new sale is dated today too.
    expect(setSale).toHaveBeenLastCalledWith(
      expect.objectContaining({
        mark: true,
        resolves: 'E1',
        saleDate: localDay(),
      }),
      'agent',
    );

    const sale = event({
      domain: 'a.com',
      type: 'sold',
      date: '2026-10-01',
      resolves: 'E1',
    });
    holdings.mockReturnValue(new Map([['a.com', { sale }]]));
    listEvents.mockReturnValue([sale]);
    await call('domain_sale_set', {
      domain: 'a.com',
      amount: '5500',
      currency: 'USD',
      resolves: 'E1',
    });
    const [input] = setSale.mock.lastCall!;
    expect(input).toMatchObject({ saleDate: '2026-10-01', amount: '5500' });
    expect(input).not.toHaveProperty('mark');
  });

  it('domain_sale_set with only fees keeps the sale’s price', async () => {
    const sale = event({
      domain: 'a.com',
      type: 'sold',
      date: '2026-10-01',
      amount: '5000.00',
      currency: 'USD',
    });
    holdings.mockReturnValue(new Map([['a.com', { sale }]]));
    listEvents.mockReturnValue([sale]);
    await call('domain_sale_set', { domain: 'a.com', fees: '250' });
    expect(setSale.mock.lastCall![0]).toMatchObject({
      saleDate: '2026-10-01',
      amount: '5000.00',
      currency: 'USD',
      fees: '250',
    });
  });

  it('domain_sale_set with remove deletes the sale on record', async () => {
    const sale = event({ domain: 'a.com', type: 'sold', source: 'user' });
    holdings.mockReturnValue(new Map([['a.com', { sale }]]));
    listEvents.mockReturnValue([sale]);
    getPurchases.mockReturnValue({ 'a.com': { notes: 'keep me' } });
    const out = await call('domain_sale_set', {
      domain: 'a.com',
      remove: true,
    });
    expect(setSale).toHaveBeenLastCalledWith(
      {
        domainName: 'a.com',
        saleDate: null,
        amount: null,
        currency: null,
        notes: 'keep me',
      },
      'agent',
    );
    // A held name: Owned, and the mock still has its sale.
    expect(out).toMatchObject({ ownership: 'owned', salePending: true });

    listEvents.mockReturnValue([]);
    await expect(
      call('domain_sale_set', { domain: 'a.com', remove: true }),
    ).rejects.toThrow(/no sale on record/);
  });

  it('domain_sale_set records a new sale for a name that sold and came back', async () => {
    const sale = event({ domain: 'a.com', type: 'sold', date: '2025-05-01' });
    const back = event({ domain: 'a.com', type: 'added', date: '2026-02-01' });
    holdings.mockReturnValue(new Map([['a.com', { sale }]]));
    listEvents.mockReturnValue([sale, back]);
    await call('domain_sale_set', {
      domain: 'a.com',
      amount: '900',
      currency: 'USD',
    });
    expect(setSale).toHaveBeenLastCalledWith(
      expect.objectContaining({ mark: true, saleDate: localDay() }),
      'agent',
    );
  });

  it('domain_history lists events oldest first with their alert status', async () => {
    const added = event({ domain: 'a.com', date: '2026-01-01' });
    const left = event({
      domain: 'a.com',
      type: 'removed',
      date: '2026-03-01',
    });
    const sold = event({
      domain: 'a.com',
      type: 'sold',
      source: 'agent',
      date: '2026-03-02',
      resolves: left.id,
    });
    const quiet = event({
      domain: 'b.com',
      dismissed: true,
      date: '2026-02-01',
    });
    listEvents.mockReturnValue([sold, left, added, quiet]);
    nameNote.mockReturnValue({ text: 'Sold to a startup' });
    // No account holds it any more.
    getMergedPortfolio.mockReturnValue({
      domains: [],
      fetchedAt: 0,
      registrars: [],
      errors: [],
    });

    const out = (await call('domain_history', { domain: 'a.com' })) as {
      events: { id: string; alert: string | null; resolvedBy: string | null }[];
    };
    expect(out).toMatchObject({
      domain: 'a.com',
      ownership: 'archive',
      archiveLabel: 'sold',
      notes: 'Sold to a startup',
    });
    expect(out.events.map((e) => [e.id, e.alert, e.resolvedBy])).toEqual([
      [added.id, 'open', null],
      [left.id, 'resolved', sold.id],
      [sold.id, null, null],
    ]);
  });

  it('portfolio_alerts lists what the bell shows, by kind and paged', async () => {
    const arrival = event({ domain: 'new.com' });
    const departure = event({ domain: 'gone.com', type: 'removed' });
    listEvents.mockReturnValue([
      arrival,
      departure,
      event({ domain: 'old.com', dismissed: true }),
    ]);
    getRegistrarMetadata.mockReturnValue([
      {
        name: 'dynadot',
        accountId: 'dynadot',
        accountLabel: 'Main',
        configured: true,
        enabled: true,
        sync: { lastError: 'Bad key', lastErrorAt: 5 },
      },
    ]);
    // A market account's failure sits with the registrar ones; a disabled
    // account's doesn't count.
    marketAccountViews.mockReturnValueOnce([
      {
        id: 'mkt-1',
        market: 'sedo',
        label: 'Sedo',
        enabled: true,
        configured: true,
        sync: { at: 4, lastError: 'Sedo: Login failed' },
      },
      {
        id: 'mkt-2',
        market: 'afternic',
        label: 'Old',
        enabled: false,
        configured: true,
        sync: { at: 3, lastError: 'Old: Bad key' },
      },
    ]);
    const out = (await call('portfolio_alerts')) as {
      total: number;
      counts: Record<string, number>;
      alerts: {
        kind: string;
        eventId: string | null;
        accountId: string | null;
        message: string;
      }[];
    };
    expect(out.counts).toEqual({ 'sync-error': 2, departure: 1, arrival: 1 });
    expect(out.alerts.map((a) => [a.kind, a.eventId])).toEqual([
      ['sync-error', null],
      ['sync-error', null],
      ['departure', departure.id],
      ['arrival', arrival.id],
    ]);
    expect(out.alerts[0].message).toBe('Main: Bad key');
    // The market's error doesn't repeat the account's name.
    expect(out.alerts[1]).toMatchObject({
      accountId: 'mkt-1',
      message: 'Sedo: Login failed',
    });
    const page = (await call('portfolio_alerts', {
      kind: 'arrival',
      limit: 1,
    })) as { total: number; alerts: unknown[] };
    expect(page.total).toBe(1);
  });

  it('portfolio_alerts with needsReview lists dismissed ones too', async () => {
    const arrival = event({ domain: 'new.com' });
    const dismissed = event({
      domain: 'gone.com',
      type: 'removed',
      dismissed: true,
      updatedAt: 9,
    });
    listEvents.mockReturnValue([arrival, dismissed]);
    const out = (await call('portfolio_alerts', { needsReview: true })) as {
      counts: Record<string, number>;
      alerts: { kind: string; eventId: string; dismissed: boolean }[];
    };
    // No sync errors in this list.
    expect(out.counts).toEqual({ 'sync-error': 0, departure: 1, arrival: 1 });
    expect(out.alerts.map((a) => [a.kind, a.eventId, a.dismissed])).toEqual([
      ['departure', dismissed.id, true],
      ['arrival', arrival.id, false],
    ]);
  });

  it('portfolio_alert_dismiss marks departures dropped', async () => {
    const a = event({ domain: 'gone.com', type: 'removed' });
    listEvents.mockReturnValue([a]);
    const out = await call('portfolio_alert_dismiss', {
      alertIds: [a.id],
      dropped: true,
    });
    expect(setDeparturesDropped).toHaveBeenCalledWith([a.id], true);
    expect(setAlertsDismissed).not.toHaveBeenCalled();
    expect(out).toEqual({ dropped: true, stillOpen: [a.id] });
  });

  it('portfolio_alert_dismiss dismisses and reports what is still open', async () => {
    const a = event({ domain: 'new.com' });
    listEvents.mockReturnValue([a]);
    const out = await call('portfolio_alert_dismiss', { alertIds: [a.id] });
    expect(setAlertsDismissed).toHaveBeenCalledWith([a.id], true);
    // The mock didn't change the log, so it still reads as open.
    expect(out).toEqual({ dismissed: true, stillOpen: [a.id] });
    expect(broadcastPortfolioChanged).toHaveBeenCalled();
  });
});
