import type { Domain, RegistrarMeta } from './ipc';
import { importedRows, type ImportedDomain } from './imported-domains';
import { archiveRows, type Ownership } from './ownership';

/** Synced rows and the manual names for which no account reports a row. */
export function livePortfolioInventory(
  synced: Domain[],
  imports: Record<string, ImportedDomain>,
) {
  const imported = importedRows(imports, synced);
  return { live: [...synced, ...imported], imported };
}

/** Inventory membership before display-specific detail, market or RDAP overlays. */
export function buildPortfolioInventory(
  synced: Domain[],
  imports: Record<string, ImportedDomain>,
  ownership: Map<string, Ownership>,
  registrars: RegistrarMeta[] | null,
) {
  const inventory = livePortfolioInventory(synced, imports);
  return {
    ...inventory,
    archived: archiveRows(ownership, inventory.live, registrars),
  };
}
