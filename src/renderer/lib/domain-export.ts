import { toAscii } from '../../shared/domain-name';
import { domainsCsvFilename, domainsToCsv } from '../../shared/domain-csv';
import type { Domain } from '../../shared/ipc';
import { buildPortfolioInventory } from '../../shared/portfolio-inventory';
import { ownershipByDomain, standingOf } from '../../shared/ownership';
import { useAppStore } from '../store/app';
import {
  confirmedInventoryRows,
  projectInventoryRows,
} from '../store/portfolio-snapshot';
import { accountName } from './domain-history';
import { projectArchivedRegistration } from './archive-registration';

// "Export all domains" from outside the Domains page (Settings → Import/Export): the
// same rows the page lists, Owned and Archive, in the DomBot CSV.

/** Every name DomBot lists: synced (with any loaded detail), imported, and Archive. */
export function allDomainRows(s = useAppStore.getState()): Domain[] {
  const synced = projectInventoryRows(s.portfolio, s.enriched);
  const ownership = ownershipByDomain(s.domainEvents, s.marketSales);
  const inventory = buildPortfolioInventory(
    s.portfolio,
    s.importedDomains,
    ownership,
    s.registrars,
  );
  return [
    ...synced,
    ...inventory.imported,
    ...inventory.archived.map((row) =>
      projectArchivedRegistration(row, s.registrationLookups),
    ),
  ].sort((a, b) => toAscii(a.domainName).localeCompare(toAscii(b.domainName)));
}

async function renderInventoryCsv(
  s: ReturnType<typeof useAppStore.getState>,
  rows: Domain[],
  standingAt?: number,
): Promise<string> {
  const ownership = ownershipByDomain(s.domainEvents, s.marketSales);
  return domainsToCsv(rows, {
    registrarLabels: s.portfolioRegistrarLabels,
    folders: s.folders,
    assignments: s.folderAssignments,
    purchases: s.purchases,
    listPrices: s.listPrices,
    pricing: s.pricing,
    manualPrices: await window.api.getManualPrices(),
    spellings: s.domainSpellings,
    statusOf: (d) => {
      const key = toAscii(d.domainName);
      const st = standingOf(
        d,
        ownership.get(key),
        s.registrationLookups[key]?.registered,
        standingAt,
      );
      return st.label ?? (st.salePending ? 'sold' : null);
    },
    accountName: (d) =>
      accountName(s.registrars, d.accountId ?? d.registrar) ??
      s.portfolioRegistrarLabels[d.registrar] ??
      d.registrar,
  });
}

/** Export a visible scope with confirmed active registrar values. */
export function inventoryCsv(
  rows: Domain[],
  standingAt?: number,
): Promise<string> {
  const state = useAppStore.getState();
  const readConfirmed = confirmedInventoryRows(state.portfolio, state.enriched);
  const confirmed = rows.map((row) => {
    if (row.departed)
      return projectArchivedRegistration(row, state.registrationLookups);
    return row.source === 'registrar' && !row.marketObservation
      ? readConfirmed(row).row
      : row;
  });
  return renderInventoryCsv(state, confirmed, standingAt);
}

/** Saves every name as a DomBot CSV. Returns the number of names, or null if cancelled. */
export async function exportAllDomains(): Promise<number | null> {
  const state = useAppStore.getState();
  const rows = allDomainRows(state);
  const csv = await renderInventoryCsv(state, rows);
  const result = await window.api.saveTextFile(csv, domainsCsvFilename());
  return result.saved
    ? new Set(rows.map((d) => toAscii(d.domainName))).size
    : null;
}
