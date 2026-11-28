import { create } from 'zustand';
import { usePreferences, workspaceSort } from '../lib/preferences';
import type {
  OwnershipFilter,
  PortfolioScope,
} from '../../shared/portfolio-management';
export type DomainScope = PortfolioScope | 'registered';
export interface DomainListFilters {
  scope: DomainScope;
  ownership: OwnershipFilter;
  query: string;
  collection: string;
  sort: string;
  account: string;
  tld: string;
  expiry: string;
  folder: string;
  nameserver: string;
}
interface DomainListState extends DomainListFilters {
  initialized: boolean;
  initializeScope: (hasInventory: boolean, hasPrivateDomains: boolean) => void;
  mode: 'manage' | 'publish';
  page: number;
  picked: Set<string>;
  startTask: (scope: DomainScope, ownership?: OwnershipFilter) => void;
  setMode: (mode: 'manage' | 'publish') => void;
  setFilters: (patch: Partial<DomainListFilters>) => void;
  setPage: (page: number) => void;
  setPicked: (selection: Set<string>) => void;
}
function initialFilters(
  scope: DomainScope = 'registered',
  ownership: OwnershipFilter = 'all',
): DomainListFilters {
  return {
    scope,
    ownership,
    query: '',
    collection: '',
    sort: workspaceSort(usePreferences.getState()),
    account: '',
    tld: '',
    expiry: '',
    folder: '',
    nameserver: '',
  };
}

function resetSelection() {
  return { page: 1, picked: new Set<string>() };
}

/** One catalog selection/search survives mode changes and Public page visits. */
export const useDomainList = create<DomainListState>((set) => ({
  initialized: false,
  initializeScope: (hasInventory, hasPrivateDomains) =>
    set((state) =>
      state.initialized
        ? state
        : {
            initialized: true,
            ...(!hasInventory && hasPrivateDomains
              ? { scope: 'private' as const, mode: 'publish' as const }
              : {}),
          },
    ),
  mode: 'manage',
  ...initialFilters(),
  ...resetSelection(),
  startTask: (scope, ownership = 'all') =>
    set({
      initialized: true,
      mode: scope === 'registered' ? 'manage' : 'publish',
      ...initialFilters(scope, ownership),
      ...resetSelection(),
    }),
  setMode: (mode) => set({ mode }),
  setFilters: (patch) =>
    set({
      ...patch,
      ...(patch.scope ? { initialized: true } : {}),
      ...resetSelection(),
    }),
  setPage: (page) => set({ page }),
  setPicked: (picked) => set({ picked }),
}));

// Preferences change the next inventory view while ordinary navigation keeps
// the user's current filters, sort and selection intact.
const unsubscribePreferences = usePreferences.subscribe((next, previous) => {
  const sortChanged =
    next.sortKey !== previous.sortKey || next.sortDir !== previous.sortDir;
  if (sortChanged || next.pageSize !== previous.pageSize) {
    useDomainList
      .getState()
      .setFilters(sortChanged ? { sort: workspaceSort(next) } : {});
  }
});
if (import.meta.hot) import.meta.hot.dispose(unsubscribePreferences);
