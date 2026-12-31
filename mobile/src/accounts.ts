import type { Holding, Portfolio } from './portfolio';

export type Account = Portfolio['accounts'][number];

export function belongsTo(row: Holding, account: Account) {
  return (
    !row.imported &&
    row.accountId === account.id &&
    row.registrar === account.registrar
  );
}

export function accountRows(portfolio: Portfolio) {
  const providers = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const row of portfolio.rows) {
    if (row.imported) continue;
    providers.set(row.registrar, row.label);
    counts.set(row.accountId, (counts.get(row.accountId) ?? 0) + 1);
  }
  const labels = new Map<string, number>();
  return portfolio.accounts
    .map((account) => {
      const provider =
        account.provider ||
        providers.get(account.registrar) ||
        account.registrar;
      const alias = account.label?.trim();
      const nickname =
        alias && alias.toLowerCase() !== 'default' && alias !== provider
          ? alias
          : '';
      const base = nickname ? provider + ' · ' + nickname : provider;
      const index = (labels.get(base) ?? 0) + 1;
      labels.set(base, index);
      return {
        ...account,
        title: index > 1 ? base + ' (' + index + ')' : base,
        count: counts.get(account.id) ?? 0,
      };
    })
    .sort((a, b) => a.title.localeCompare(b.title));
}

export function checkedLabel(
  checked: number | null,
  failed: boolean,
  now = Date.now(),
) {
  if (!checked)
    return failed ? 'Sync failed · Retry needed' : 'Waiting for first sync';
  const date = new Date(checked);
  const elapsed = Math.max(0, now - checked);
  const when =
    elapsed < 60000
      ? 'just now'
      : elapsed < 3600000
        ? Math.floor(elapsed / 60000) + ' min ago'
        : elapsed < 86400000
          ? Math.floor(elapsed / 3600000) + ' hr ago'
          : date.toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
              ...(date.getFullYear() === new Date(now).getFullYear()
                ? {}
                : { year: 'numeric' }),
            });
  return failed ? 'Sync failed · Last synced ' + when : 'Synced ' + when;
}
