export interface CloudflareZoneCredentials {
  zoneId: string;
  token: string;
}

type PortfolioZoneEnv = Pick<
  HostedEnv,
  'PORTFOLIO_CF_ZONE_ID' | 'PORTFOLIO_CF_API_TOKEN'
>;
type SalesZoneEnv = PortfolioZoneEnv &
  Pick<HostedEnv, 'SALES_CF_ZONE_ID' | 'SALES_CF_API_TOKEN'>;

function zoneCredentials(
  zoneId?: string,
  token?: string,
): CloudflareZoneCredentials | null {
  return zoneId && /^[a-f0-9]{32}$/.test(zoneId) && token
    ? { zoneId, token }
    : null;
}

export function portfolioZoneCredentials(env: PortfolioZoneEnv) {
  return zoneCredentials(env.PORTFOLIO_CF_ZONE_ID, env.PORTFOLIO_CF_API_TOKEN);
}

export function salesZoneCredentials(env: SalesZoneEnv) {
  const explicit = Boolean(env.SALES_CF_ZONE_ID || env.SALES_CF_API_TOKEN);
  const credentials = explicit
    ? zoneCredentials(env.SALES_CF_ZONE_ID, env.SALES_CF_API_TOKEN)
    : portfolioZoneCredentials(env);
  return { explicit, credentials };
}
