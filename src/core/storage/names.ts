// Namespace names that modules below the services layer need (diagnostics
// sanitizing, migrations). A leaf module, so importing a name never pulls in
// a service and its `new Namespace(...)` before namespace.ts has loaded.

export const MCP_NAMESPACE = 'mcp';
export const SETTINGS_NAMESPACE = 'settings';
export const FOLDERS_NAMESPACE = 'folders';
export const RENEWAL_DECISIONS_NAMESPACE = 'renewal-decisions';
export const SYNC_MONITOR_NAMESPACE = 'sync-monitor';
export const SYNC_DIAGNOSTICS_KEY = 'diagnostics';
export const CREDENTIALS_NAMESPACE = 'registrar-credentials';
export const REGISTRAR_ACCOUNTS_NAMESPACE = 'registrar-accounts';
export const RENEWAL_PRICES_NAMESPACE = 'domain-prices';
export const REGISTRAR_PORTFOLIO_NAMESPACE = 'registrar-domains';
export const REGISTRAR_DETAIL_NAMESPACE = 'registrar-details';
export const RENEWAL_PRICING_JOBS_NAMESPACE = 'renewal-pricing-jobs';

export const registrarAccountKeyPrefix = (accountId: string): string =>
  `${accountId}:`;

export const registrarDetailKey = (accountId: string, domain: string): string =>
  `${registrarAccountKeyPrefix(accountId)}${domain}`;

export function registrarDetailAccountId(key: string): string | undefined {
  const delimiter = key.lastIndexOf(':');
  return delimiter > 0 ? key.slice(0, delimiter) : undefined;
}

// Markets (docs/markets.md).
export const MARKET_ACCOUNTS_NAMESPACE = 'market-accounts';
export const MARKET_CREDENTIALS_NAMESPACE = 'market-credentials';
export const MARKET_LISTINGS_NAMESPACE = 'market-listings';
export const MARKET_LAST_SYNC_NAMESPACE = 'market-last-sync';
export const MARKET_SALES_NAMESPACE = 'market-sales';
export const MARKET_STATS_NAMESPACE = 'market-stats';
export const MARKET_DOMAIN_STATS_NAMESPACE = 'market-domain-stats';
export const MARKET_SEARCH_SNAPSHOTS_NAMESPACE = 'market-search-snapshots';

/** Private reminder choices may use domain keys; diagnostics never print those keys. */
export function storageLogKey(namespace: string, key: string): string {
  if (namespace === MCP_NAMESPACE) return 'mcp/[private]';
  return (
    namespace +
    '/' +
    (namespace === RENEWAL_DECISIONS_NAMESPACE ||
    namespace.startsWith('renewal-')
      ? '[private-choice]'
      : key)
  );
}
