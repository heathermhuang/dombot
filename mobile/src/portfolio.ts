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
  return rows
    .filter(
      (r) => r.renewing && daysLeft(r, now) >= 0 && daysLeft(r, now) <= window,
    )
    .sort((a, b) => daysLeft(a, now) - daysLeft(b, now));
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

export function forecast(
  rows: {
    name: string;
    accountId: string | null;
    price: { currency: string; amount: number; age: string } | null;
  }[],
) {
  const totals = new Map<string, number>();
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
  const duplicates = new Set(
    [...byName]
      .filter(
        ([, group]) =>
          group.count > 1 &&
          (group.accounts.has(null) || group.accounts.size !== group.count),
      )
      .map(([name]) => name),
  );
  let unpriced = 0;
  for (const { price, name } of rows) {
    if (
      duplicates.has(name) ||
      !price ||
      !Number.isFinite(price.amount) ||
      price.age === 'stale'
    ) {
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
    'data.app',
    'mail.app',
    'sdk.io',
    'working.io',
    'alternative.domains',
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
        domain: 'sdk.io',
        status: 'new',
        updatedAt: Date.now() - 3600000,
      },
    ],
  };
}
