export type Holding = {
  key: string;
  name: string;
  registrar: string;
  accountId: string;
  label: string;
  account: string;
  imported: boolean;
  created?: string | null;
  expires: string | null;
  renewal: string | null;
  auto: boolean | null;
  checked: number | null;
  failed: boolean;
  canSync: boolean;
  provider: string | null;
  renewing: boolean;
  markets: string[];
  publicSale?:
    'live' | 'paused' | 'draft' | 'none' | 'needs-review' | 'unknown';
  listingId?: string | null;
  registered?: boolean | null;
  archive?: string | null;
  price: {
    amount: number;
    currency: string;
    age: string;
    source: string;
    observed: number | null;
  } | null;
};
export type Reminder = {
  key: string;
  cycle: string;
  stage: string;
  domain: string;
  date: string;
  autoRenew: boolean | null;
  stale: boolean;
  decision: { revision: string; value: string } | null;
};
export type Preferences = {
  renewals: boolean;
  buyers: boolean;
  quiet: boolean;
  zone: string;
};
export type Inquiry = {
  id: string;
  domain: string;
  status: string;
  updatedAt: number;
};
export type Portfolio = {
  workspace: string;
  rows: Holding[];
  archive?: Holding[];
  activity?: {
    id: string;
    domain: string;
    type: string;
    setting?: string;
    date: string | null;
    createdAt: number;
    accountId?: string | null;
  }[];
  publicSalesIncomplete?: boolean;
  managementAccess?: boolean;
  salesEnabled?: boolean;
  accounts: {
    id: string;
    registrar: string;
    provider?: string;
    label: string;
    failed: boolean;
    checked: number | null;
  }[];
  reminders: Reminder[];
  inquiries: Inquiry[];
  inboxAccess?: boolean;
  setupAccess?: boolean;
  pushReady?: boolean;
  pushPlatforms?: { ios: boolean; android: boolean };
  pushEnrolled?: boolean;
  sessionExpires?: number;
  inboxCursor?: string | null;
  incomplete?: boolean;
  reviewIncomplete?: boolean;
  inboxIncomplete?: boolean;
  preferences: Preferences | null;
  pending?: boolean;
};
export type Criteria = Record<string, string | boolean | number>;
export type Answer = {
  criteria: Criteria;
  tool: string;
  filters: Record<string, string | boolean | number>;
  total: number;
  incomplete: boolean;
  rows: {
    domainName: string;
    accountId: string | null;
    expirationDate: string | null;
    autoRenew: boolean | null;
    renewalPrice: {
      amount: number;
      currency: string;
      priceAge?: string;
    } | null;
  }[];
};
export const today = (date = new Date()) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
export const dateOf = (row: Holding) => row.renewal || row.expires;
export function daysLeft(row: Holding, now = today()) {
  const date = dateOf(row);
  return date
    ? Math.round((Date.parse(date) - Date.parse(now)) / 86400000)
    : Infinity;
}
export function renewalRows(rows: Holding[], window: number, now = today()) {
  // Each source supplies ISO days. Parse once per holding and sort the
  // matching dates lexically rather than parsing again in every comparison.
  return rows
    .filter((row) => {
      if (!row.renewing) return false;
      const days = daysLeft(row, now);
      return days >= 0 && days <= window;
    })
    .sort((a, b) => {
      const x = dateOf(a)!,
        y = dateOf(b)!;
      return x < y ? -1 : x > y ? 1 : 0;
    });
}
export const isListed = (row: Holding) =>
  row.publicSale === 'live' || row.markets.length > 0;
export const listedNames = (rows: Holding[]) =>
  new Set(rows.filter(isListed).map((row) => row.name.toLowerCase())).size;
export const publicSaleLabel = (state: Holding['publicSale']) =>
  ({
    live: 'Live',
    paused: 'Paused',
    draft: 'Private draft',
    none: 'No sale page',
    'needs-review': 'Needs review',
    unknown: 'Status unavailable',
  })[state ?? 'unknown'];

type QuoteRow = {
  name: string;
  accountId: string | null;
  price: { currency: string; amount: number; age: string } | null;
};
export function ambiguousNames(rows: QuoteRow[]) {
  const byName = new Map<
    string,
    { count: number; accounts: Set<string | null> }
  >();
  for (const { name, accountId } of rows) {
    const group = byName.get(name) ?? { count: 0, accounts: new Set() };
    group.count++;
    group.accounts.add(accountId);
    byName.set(name, group);
  }
  return new Set(
    [...byName]
      .filter(
        ([, group]) =>
          group.count > 1 &&
          (group.accounts.has(null) || group.accounts.size !== group.count),
      )
      .map(([name]) => name),
  );
}

export function priceExclusion(row: QuoteRow, duplicates?: Set<string>) {
  if (duplicates?.has(row.name)) return 'Duplicate';
  if (!row.price || !Number.isFinite(row.price.amount)) return 'No quote';
  return row.price.age === 'stale' ? 'Outdated' : null;
}
export function forecast(rows: QuoteRow[]) {
  const totals = new Map<string, number>();
  const duplicates = ambiguousNames(rows);
  let unpriced = 0;
  for (const row of rows) {
    const { price } = row;
    if (!price || priceExclusion(row, duplicates)) {
      unpriced++;
      continue;
    }
    totals.set(
      price.currency,
      (totals.get(price.currency) || 0) + price.amount,
    );
  }
  return { totals: [...totals], unpriced, duplicates: duplicates.size };
}
export function attention(p: Portfolio) {
  return p.reminders.filter(
    (r) =>
      !r.decision &&
      (r.autoRenew !== true || ['failure', 'past-expiry'].includes(r.stage)),
  );
}
export const formatMoney = (currency: string, amount: number) =>
  new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency,
    currencyDisplay: 'code',
    maximumFractionDigits: 2,
  }).format(amount);
export const formatDate = (value: string | null) =>
  value
    ? new Date(value.slice(0, 10) + 'T12:00:00').toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : 'Date unknown';
export const prompts = [
  'What expires in the next 30 days?',
  'Which domains have auto-renew off?',
  'Which renewal estimates are missing?',
  'Which domains are past their reported expiry?',
];
export function sample(): Portfolio {
  const day = (offset: number) =>
    new Date(Date.parse(today()) + offset * 86400000)
      .toISOString()
      .slice(0, 10);
  const rows = [
    'fern-demo.app',
    'post-demo.app',
    'tools-demo.io',
    'studio-demo.io',
    'atlas-demo.domains',
    'paper.app',
    'atlas.co',
    'woodland.org',
    'design.tools',
    'learn.dev',
    'studio.page',
    'harbor.io',
  ].map((name, i) => {
    const registrar = ['GoDaddy', 'Porkbun', 'Dynadot'][i % 3];
    const expires = day([2, 6, 13, 22, 29, 37, 58, 81, 97, 125, 149, 243][i]);
    return {
      key: registrar + ':' + name,
      name,
      accountId: registrar,
      registrar,
      label: registrar,
      account: '',
      imported: false,
      expires,
      renewal: null,
      auto: i > 1,
      checked: Date.now() - 480000,
      failed: false,
      canSync: false,
      provider: null,
      renewing: true,
      markets: i === 2 ? ['Afternic'] : [],
      price:
        i === 3
          ? null
          : {
              currency: 'USD',
              amount: [18.99, 14.25, 62, 32, 24][i % 5],
              age: 'current',
              source: 'api',
              observed: Date.now() - 480000,
            },
    };
  });
  return {
    workspace: 'sample',
    rows,
    preferences: null,
    accounts: rows.slice(0, 3).map((r) => ({
      id: r.accountId,
      registrar: r.registrar,
      provider: r.label,
      label: 'Default',
      failed: false,
      checked: r.checked,
    })),
    reminders: rows.slice(0, 5).map((r) => ({
      key: r.key,
      cycle: r.name + '|' + r.expires,
      domain: r.name,
      date: r.expires,
      autoRenew: r.auto,
      stage: 'review',
      stale: false,
      decision: null,
    })),
    inboxAccess: true,
    inquiries: [
      {
        id: 'demo',
        domain: rows[2].name,
        status: 'new',
        updatedAt: Date.now() - 3600000,
      },
    ],
  };
}

export const gaps = (rows: Holding[]) => rows.filter((r) => !dateOf(r));
export function homeCounts(rows: Holding[], publicSalesIncomplete = false) {
  const now = today();
  let due = 0,
    undated = 0;
  for (const row of rows) {
    if (!dateOf(row)) undated++;
    else if (row.renewing) {
      const days = daysLeft(row, now);
      if (days >= 0 && days <= 30) due++;
    }
  }
  return {
    due,
    undated,
    ...(!publicSalesIncomplete && { listed: listedNames(rows) }),
  };
}

// Keep imported groups separate from registrar account IDs, even when
// a connected account and an imported row share the same provider.
function importLabel(row: Holding) {
  const label = row.label.trim();
  return /^imported$/i.test(label) ? '' : label;
}
function importId(row: Holding) {
  return 'import:' + importLabel(row).toLowerCase();
}
export function importedRegistrars(rows: Holding[]) {
  const groups = new Map<
    string,
    { id: string; title: string; count: number }
  >();
  for (const row of rows) {
    if (!row.imported) continue;
    const id = importId(row);
    const label = importLabel(row);
    const group = groups.get(id);
    if (group) group.count++;
    else
      groups.set(id, {
        id,
        count: 1,
        title: label ? label + ' · Imported' : 'Imported · Registrar unknown',
      });
  }
  return [...groups.values()].sort((a, b) => a.title.localeCompare(b.title));
}
export const emptyView = {
  when: 'Any',
  auto: 'Any',
  listing: 'Any',
  min: '',
  currency: 'USD',
  account: '',
};
export type ViewFilter = typeof emptyView;
// Quick filters replace other criteria, but keep the selected registrar
// until its visible Clear control is used.
export function quickView(view: ViewFilter) {
  return { ...emptyView, account: view.account };
}
export function scopedActivity(profile: Portfolio, source: string) {
  const events = profile.activity ?? [];
  if (!source) return events;
  if (!source.startsWith('import:'))
    return events.filter((e) => e.accountId === source);
  const imported = new Map(
    [...profile.rows, ...(profile.archive ?? [])]
      .filter((r) => r.imported && importId(r) === source)
      .map((r) => [r.name, r.accountId]),
  );
  return events.filter(
    (e) =>
      imported.has(e.domain) &&
      (!e.accountId || e.accountId === imported.get(e.domain)),
  );
}
export const choices = {
  when: ['Any', '30 days', '90 days', 'Undated'],
  auto: ['Any', 'On', 'Off', 'Unknown'],
  listing: ['Any', 'Listed', 'Unlisted'],
};
export function matchesView(r: Holding, v: ViewFilter) {
  if (v.account && v.account !== (r.imported ? importId(r) : r.accountId))
    return false;
  if (
    v.when === 'Undated'
      ? !!dateOf(r)
      : v.when !== 'Any' &&
        (!r.renewing || daysLeft(r) < 0 || daysLeft(r) > parseInt(v.when))
  )
    return false;
  if (
    v.auto !== 'Any' &&
    v.auto !== (r.auto === null ? 'Unknown' : r.auto ? 'On' : 'Off')
  )
    return false;
  if (
    v.listing !== 'Any' &&
    (v.listing === 'Listed'
      ? !isListed(r)
      : isListed(r) || r.publicSale === 'unknown')
  )
    return false;
  return (
    !v.min ||
    (!!r.price &&
      !priceExclusion(r) &&
      r.price.currency === v.currency &&
      r.price.amount >= Number(v.min))
  );
}
export const validView = (v: ViewFilter) =>
  !!v &&
  choices.when.includes(v.when) &&
  choices.auto.includes(v.auto) &&
  choices.listing.includes(v.listing) &&
  typeof v.account === 'string' &&
  typeof v.min === 'string' &&
  (!v.min || /^\d{1,10}(\.\d{1,4})?$/.test(v.min)) &&
  typeof v.currency === 'string' &&
  /^[A-Z]{3}$/.test(v.currency);
export function restoreViews(value: string | null): ViewFilter[] {
  try {
    const data = JSON.parse(value ?? '[]');
    return Array.isArray(data) ? data.filter(validView).slice(0, 5) : [];
  } catch {
    return [];
  }
}
