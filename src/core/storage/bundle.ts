import {
  EVIDENCE_NAMESPACE,
  validHistoryKey,
} from '../services/renewal-evidence';
import { evidenceSchema } from '../../shared/renewal-evidence';
import '../services/renewal-decisions';
import {
  notificationPreferencesSchema,
  NOTIFICATION_PREFERENCE_DRAFTS_NAMESPACE,
  NOTIFICATION_PREFERENCE_DRAFT_KEY,
  renewalDecisionSchema,
} from '../../shared/notification-policy';
import { validateAccountRecords } from '../services/accounts';
import {
  broadcastApprovalsChanged,
  broadcastPortfolioChanged,
} from '../events';
import { restartAutoSync } from '../services/auto-sync';
import { resetRegistrarClients } from '../services/registrars';
import { getSettings, notifySettingsChanged } from '../services/settings';
import { upgradeClientRecord } from '../mcp/storage-contract';
import { exportNamespaces, importNamespaces } from './namespace';
import { parseNamecheapProxy } from '../../shared/namecheap-proxy';
import { PROXIES_NAMESPACE, parseProxy } from '../../shared/proxy';
import { migrateLegacyProxies } from '../services/proxies';
import { sanitizeBundleDiagnostics } from './sanitize-diagnostics';
import {
  LEGACY_IMPORTED_NAMESPACE,
  withoutBuiltInFolders,
  isLegacyBuiltInFolder,
  LEGACY_EVENT_TYPES,
  withoutLegacyEvents,
  upgradeLegacyNamespaces,
} from './migrations';
import {
  EVENTS_NAMESPACE,
  NOTES_NAMESPACE,
  cleanEntries,
  cleanEvent,
  cleanNote,
} from '../services/domain-events';
import {
  CREDENTIALS_NAMESPACE,
  MCP_NAMESPACE,
  RENEWAL_DECISIONS_NAMESPACE,
  RENEWAL_PRICES_NAMESPACE,
} from './names';
import { LIST_PRICES_NAMESPACE, cleanListPrice } from '../services/list-prices';
import {
  SPELLINGS_NAMESPACE,
  cleanDomainSpelling,
} from '../services/domain-spellings';
import { cleanRenewalPrice } from '../services/pricing';
import {
  IMPORTED_DOMAINS_NAMESPACE,
  cleanImportedDomain,
} from '../services/imported-domains';

// A portable copy of everything DomBot stores — registrar keys, portfolio
// cache, folders, manual prices, TLD rates, settings, MCP pairings, bulk-job
// history — as one JSON document. It's the backup story for a self-hosted instance
// (whose data is unreadable without its root secret), the way to move from
// the desktop app to a web instance without re-entering keys, and what the
// secret-rotation script round-trips through.
//
// The bundle holds API keys in the clear. Sealing it with a passphrase is
// the client's job (src/shared/bundle-seal.mjs): the renderer seals what it
// downloads and opens what it uploads, so the key stretching never runs on
// a Worker's CPU budget. This module only ever sees plain bundles.

export const BUNDLE_FORMAT = 'dombot-data';
// v3 adds the `proxies` namespace and `proxyId` on accounts. Older builds would
// silently drop both and then connect directly, so they must refuse the file.
// v4 renames namespaces and keys folders and prices by domain name
// (docs/storage-model.md); v1–v3 files are upgraded on import. Namespaces
// flagged `local` (meta, …) never travel.
// v5 adds the domain history (`domain-events`, `domain-notes`,
// `registrar-last-sync`). A v4 build would skip those namespaces and silently
// drop the history, so it must refuse the file. Rule: any release that adds a non-cache namespace bumps
// this version.
// v6 adds `domain-list-prices` (docs/domain-import-export.md).
// v7 stores manual renewal prices with a currency (`domain-prices` values
// become `{ amount, currency }`); an older build would read them as no price.
// v8 adds `imported-domains` (`manual-domains` in builds from main before
// the rename, which import maps across).
// v9 introduces the explicit host sales backup extension. Older runtimes must
// reject it rather than silently losing conversations and sales settings.
// v10 retains upstream schema-5 history and marketplaces alongside hosted extensions.
// Older hosted builds must reject it instead of dropping unknown namespaces.
// v11 adds exact decimal public-offer money and marketplace source bindings.
// v12 retains hosted source bindings, explicit sale evidence references and journey counts.
// v13 retains read-only Park.io observations; session cookies never travel.
// v14 preserves explicit renewal-notification decisions and preference drafts.
// v15 retains independent marketplace keys and proxy routing; older builds must not ignore that routing.
// v16 retains inquiry identity details and private submission metadata.
// v17 retains private DNS recovery snapshots; imported jobs never resume.
// v18 retains Dynadot provider recovery; older readers must not discard it.
// v19 retains private unlisted-domain inquiries without sale drafts.
// v20 retains domain capitalization, including spelling from upstream v10.
// v21 retains owner-confirmed renewal records. Inbox addresses and external consent never travel.
// v22 contains confidential OAuth client verifiers. A pre-verifier
// reader must reject the export before replacing any current state.
export const BUNDLE_VERSION = 22;

export interface DataBundle {
  format: typeof BUNDLE_FORMAT;
  version:
    | 1
    | 2
    | 3
    | 4
    | 5
    | 6
    | 7
    | 8
    | 9
    | 10
    | 11
    | 12
    | 13
    | 14
    | 15
    | 16
    | 17
    | 18
    | 19
    | 20
    | 21
    | typeof BUNDLE_VERSION;
  exportedAt: string;
  /** Which DomBot wrote it (informational). */
  app: { version: string; platform: string };
  namespaces: Record<string, Record<string, unknown>>;
}

// ── export ───────────────────────────────────────────────────────────────────

/** Snapshot of the store as a bundle object. */
export function buildBundle(app: DataBundle['app']): DataBundle {
  return {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    exportedAt: new Date().toISOString(),
    app,
    namespaces: exportNamespaces(),
  };
}

/** The bundle as text — what the client downloads (sealing it first if the
 *  user gave a passphrase). */
export function exportBundle(app: DataBundle['app']): string {
  return JSON.stringify(buildBundle(app), null, 2);
}

// ── import ───────────────────────────────────────────────────────────────────

export class BundleError extends Error {}

/** Parses plain bundle text. Throws BundleError. */
export function parseBundle(
  text: string,
  hostOptions?: { sales: boolean; parkio?: boolean },
): DataBundle {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BundleError('Not a Domains.Domains data file (invalid JSON).');
  }
  const head = raw as (Partial<DataBundle> & { encrypted?: unknown }) | null;
  if (!head || head.format !== BUNDLE_FORMAT) {
    throw new BundleError('Not a Domains.Domains data file.');
  }
  if ('parkio' in head && head.parkio !== undefined && !hostOptions?.parkio)
    throw new BundleError(
      'This backup includes Park.io inventory. Restore it on a compatible hosted account.',
    );
  if ('sales' in head && head.sales !== undefined && !hostOptions?.sales) {
    throw new BundleError(
      'This backup includes hosted sales data. Restore it on a compatible hosted account so conversations are not lost.',
    );
  }
  if (
    ![
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      9,
      10,
      11,
      12,
      13,
      14,
      15,
      16,
      17,
      18,
      19,
      20,
      21,
      BUNDLE_VERSION,
    ].includes(head.version as number)
  ) {
    throw new BundleError(
      `This file was made by a newer Domains.Domains (format v${String(head.version)}). Update and try again.`,
    );
  }
  if (head.encrypted) {
    throw new BundleError(
      'This file is sealed with a passphrase; open it before importing.',
    );
  }
  if (!head.namespaces || typeof head.namespaces !== 'object') {
    throw new BundleError('This data file has no content.');
  }
  for (const [ns, entries] of Object.entries(head.namespaces)) {
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
      throw new BundleError(`Malformed namespace "${ns}" in this file.`);
    }
  }
  // Files before v4 use the old names and account-scoped keys; bring them up
  // to date first so every check below sees one layout. (v4 has the current
  // names and simply has no history yet.)
  if ((head.version as number) < 4) {
    head.namespaces = upgradeLegacyNamespaces(head.namespaces);
  }
  // The built-in Archive and Hidden folders, and the `dropped` and
  // `archived` events, are gone (storage migration 5): any file can hold them.
  const folderAssignments = head.namespaces['domain-folders'];
  if (folderAssignments) {
    head.namespaces['hosted-legacy-folders'] = {
      ...head.namespaces['hosted-legacy-folders'],
      ...Object.fromEntries(
        Object.entries(folderAssignments).filter(([, id]) =>
          isLegacyBuiltInFolder(id),
        ),
      ),
    };
    head.namespaces['domain-folders'] =
      withoutBuiltInFolders(folderAssignments);
  }
  const legacyEvents = head.namespaces[EVENTS_NAMESPACE];
  if (legacyEvents) {
    const removed = Object.fromEntries(
      Object.entries(legacyEvents).filter(
        ([, value]) =>
          value &&
          typeof value === 'object' &&
          LEGACY_EVENT_TYPES.has(String(Reflect.get(value, 'type'))),
      ),
    );
    if (Object.keys(removed).length)
      head.namespaces['hosted-legacy-events'] = {
        ...head.namespaces['hosted-legacy-events'],
        ...removed,
      };
    head.namespaces[EVENTS_NAMESPACE] = withoutLegacyEvents(legacyEvents);
  }
  // A v8 file from main before the rename has `manual-domains` (migration 4).
  const legacyImported = head.namespaces[LEGACY_IMPORTED_NAMESPACE];
  if (legacyImported) {
    delete head.namespaces[LEGACY_IMPORTED_NAMESPACE];
    head.namespaces[IMPORTED_DOMAINS_NAMESPACE] = {
      ...legacyImported,
      ...head.namespaces[IMPORTED_DOMAINS_NAMESPACE],
    };
  }
  for (const [key, value] of Object.entries(
    head.namespaces[RENEWAL_DECISIONS_NAMESPACE] ?? {},
  )) {
    if (key.length > 600 || !renewalDecisionSchema.safeParse(value).success)
      throw new BundleError(
        'Invalid renewal reminder decisions. Nothing was imported.',
      );
  }
  for (const [key, value] of Object.entries(
    head.namespaces[NOTIFICATION_PREFERENCE_DRAFTS_NAMESPACE] ?? {},
  )) {
    if (
      key !== NOTIFICATION_PREFERENCE_DRAFT_KEY ||
      !notificationPreferencesSchema.safeParse(value).success
    )
      throw new BundleError(
        'Invalid notification preference draft. Nothing was imported.',
      );
  }
  for (const [key, value] of Object.entries(
    head.namespaces[EVIDENCE_NAMESPACE] ?? {},
  )) {
    if (
      !validHistoryKey(key) ||
      !evidenceSchema.array().max(100).safeParse(value).success
    )
      throw new BundleError('Invalid renewal records. Nothing was imported.');
  }
  head.version = BUNDLE_VERSION;
  try {
    validateAccountRecords(head.namespaces['registrar-accounts'] ?? {});
  } catch (err) {
    throw new BundleError(err instanceof Error ? err.message : String(err));
  }
  // Events and notes are user data the screens read directly, so re-check
  // every record the way the services would have written it; a record that
  // doesn't hold is dropped (and logged) rather than failing the import.
  const events = head.namespaces[EVENTS_NAMESPACE];
  if (events)
    head.namespaces[EVENTS_NAMESPACE] = cleanEntries(
      EVENTS_NAMESPACE,
      events,
      cleanEvent,
    );
  const notes = head.namespaces[NOTES_NAMESPACE];
  if (notes)
    head.namespaces[NOTES_NAMESPACE] = cleanEntries(
      NOTES_NAMESPACE,
      notes,
      cleanNote,
    );
  // Manual renewal prices: a file before v7 has USD numbers, which become
  // USD amounts here (as migration 3 does for the store).
  const renewals = head.namespaces[RENEWAL_PRICES_NAMESPACE];
  if (renewals)
    head.namespaces[RENEWAL_PRICES_NAMESPACE] = cleanEntries(
      RENEWAL_PRICES_NAMESPACE,
      renewals,
      cleanRenewalPrice,
    );
  const imported = head.namespaces[IMPORTED_DOMAINS_NAMESPACE];
  if (imported)
    head.namespaces[IMPORTED_DOMAINS_NAMESPACE] = cleanEntries(
      IMPORTED_DOMAINS_NAMESPACE,
      imported,
      cleanImportedDomain,
    );
  const listPrices = head.namespaces[LIST_PRICES_NAMESPACE];
  if (listPrices)
    head.namespaces[LIST_PRICES_NAMESPACE] = cleanEntries(
      LIST_PRICES_NAMESPACE,
      listPrices,
      cleanListPrice,
    );
  const spellings = head.namespaces[SPELLINGS_NAMESPACE];
  if (spellings)
    head.namespaces[SPELLINGS_NAMESPACE] = cleanEntries(
      SPELLINGS_NAMESPACE,
      spellings,
      cleanDomainSpelling,
    );
  // Validate every proxy profile, and every account's pointer to one, so an
  // import can't smuggle in a private/reserved-IP or otherwise malformed proxy
  // or leave an account pointing at nothing.
  const profiles = (head.namespaces[PROXIES_NAMESPACE] ?? {}) as Record<
    string,
    { id?: unknown; url?: unknown; egressIp?: unknown } | null
  >;
  for (const [id, profile] of Object.entries(profiles)) {
    try {
      if (!profile || typeof profile !== 'object' || profile.id !== id)
        throw new Error('Malformed proxy settings.');
      if (!parseProxy(profile)) throw new Error('Incomplete proxy settings.');
    } catch (error) {
      throw new BundleError(
        error instanceof Error ? error.message : 'Invalid proxy settings.',
      );
    }
  }
  for (const record of Object.values(
    (head.namespaces['registrar-accounts'] ?? {}) as Record<
      string,
      { proxyId?: string; removed?: boolean } | null
    >,
  )) {
    if (record?.proxyId && !record.removed && !profiles[record.proxyId])
      throw new BundleError(
        'An account in this file uses a proxy the file does not contain.',
      );
  }
  // Older bundles kept a Namecheap account's proxy in its credentials — the
  // legacy default key plus any UUID-keyed accounts. Validate those too; they
  // are lifted into a profile after import.
  const accountRecords = (head.namespaces['registrar-accounts'] ??
    {}) as Record<string, { registrar?: unknown } | null>;
  const namecheapIds = new Set<string>(['namecheap']);
  for (const [id, record] of Object.entries(accountRecords))
    if (
      record &&
      typeof record === 'object' &&
      record.registrar === 'namecheap'
    )
      namecheapIds.add(id);
  const credentials = (head.namespaces[CREDENTIALS_NAMESPACE] ?? {}) as Record<
    string,
    unknown
  >;
  for (const id of namecheapIds) {
    const bag = credentials[id];
    if (bag && typeof bag === 'object') {
      try {
        parseNamecheapProxy(bag as Record<string, unknown>);
      } catch (error) {
        throw new BundleError(
          error instanceof Error
            ? error.message
            : 'Invalid Namecheap proxy settings.',
        );
      }
    }
  }
  return head as DataBundle;
}

/**
 * Replaces the store with a bundle's contents and tells everyone. Returns
 * what was written. The caller (an API method) awaits the flush.
 */
export async function importBundle(
  text: string,
): Promise<{ namespaces: number; entries: number }> {
  const bundle = parseBundle(text);
  sanitizeBundleDiagnostics(bundle.namespaces);
  const prevSettings = getSettings();
  const records = bundle.namespaces[MCP_NAMESPACE];
  for (const [key, raw] of Object.entries(records ?? {})) {
    const next = await upgradeClientRecord(key, raw);
    if (next) records[key] = next;
  }
  const result = importNamespaces(bundle.namespaces);
  await migrateLegacyProxies();
  // Everyone holding a derived view refreshes: the registrar clients built
  // from the old credentials, the UI (portfolio, pairings), the host's
  // settings listeners (the MCP server toggle), the sync timer.
  resetRegistrarClients();
  notifySettingsChanged(getSettings(), prevSettings);
  restartAutoSync();
  broadcastPortfolioChanged();
  broadcastApprovalsChanged();
  return result;
}
