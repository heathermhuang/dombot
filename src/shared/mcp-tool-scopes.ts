export function mcpGrantLifetimeSeconds(scopes: readonly string[]) {
  return (
    (scopes.includes('domains:write') || scopes.includes('domains:spend')
      ? 7
      : 30) * 86400
  );
}

export const MCP_CONSENT_VERSION = 1;

// Legacy read grants can continue to read cached data. Elevated authority
// must originate in a grant created under the current consent policy.
export function hasCurrentConsent(scopes: readonly string[], version?: number) {
  return (
    Array.isArray(scopes) &&
    (scopes.every((s) => s === 'portfolio:read' || s === 'portfolio') ||
      version === MCP_CONSENT_VERSION)
  );
}

export const MANAGED_SCOPES = [
  'portfolio:read',
  'portfolio:sync',
  'domains:write',
] as const;
export const HOSTED_SCOPES = [...MANAGED_SCOPES, 'domains:spend'] as const;
const tools: Record<string, (typeof HOSTED_SCOPES)[number]> = {
  domain_sale_transferred_set: 'domains:write',
  domain_transfer_out_get: 'portfolio:sync',
  domain_transfer_out_approve: 'domains:write',
  market_list: 'portfolio:read',
  market_public_page_propose: 'portfolio:read',
  market_sync: 'domains:write',
  portfolio_asking_prices_import: 'domains:write',
  market_listings: 'portfolio:read',
  domain_listing_get: 'portfolio:read',
  market_sales: 'portfolio:read',
  market_stats_get: 'portfolio:read',
  domain_stats_get: 'portfolio:sync',
  market_settings_get: 'portfolio:sync',
  market_categories_get: 'portfolio:sync',
  market_payments_get: 'portfolio:sync',
  market_traffic: 'portfolio:read',
  market_report_get: 'portfolio:read',
  domain_listing_set: 'domains:write',
  domain_listing_delete: 'domains:write',
  market_listings_set: 'domains:write',
  market_listings_delete: 'domains:write',
  market_job_get: 'domains:write',
  domain_listing_discount_set: 'domains:write',
  domain_listing_verify: 'domains:write',
  domain_verification_apply: 'domains:write',
  market_verification_set: 'domains:write',
  market_grading_submit: 'domains:write',
  market_grading_get: 'portfolio:sync',
  domain_appraisal_get: 'portfolio:sync',
  market_listings_relist: 'domains:write',
  market_sale_auth_code_set: 'domains:write',
  market_sale_message_send: 'domains:write',
  market_settings_set: 'domains:write',
  folder_list: 'portfolio:read',
  portfolio_alerts: 'portfolio:read',
  domain_history: 'portfolio:read',
  folder_create: 'domains:write',
  folder_rename: 'domains:write',
  folder_order_set: 'domains:write',
  folder_delete: 'domains:write',
  portfolio_alert_dismiss: 'domains:write',
  registrar_set_enabled: 'domains:write',
  domain_set_folder: 'domains:write',
  domain_note_set: 'domains:write',
  domain_capitalization_set: 'domains:write',
  domain_asking_price_set: 'domains:write',
  domain_renewal_price_set: 'domains:write',
  domain_ownership_set: 'domains:write',
  domain_purchase_set: 'domains:write',
  domain_sale_set: 'domains:write',
  registrar_list: 'portfolio:read',
  portfolio_query: 'portfolio:read',
  portfolio_sync: 'portfolio:sync',
  registrar_test: 'portfolio:sync',
  registrar_domains: 'portfolio:sync',
  registrar_sync: 'portfolio:sync',
  registrar_check_availability: 'portfolio:sync',
  registrar_pricing: 'portfolio:sync',
  domain_get: 'portfolio:sync',
  domain_contacts_get: 'portfolio:sync',
  domain_nameservers_get: 'portfolio:sync',
  domain_dns_get: 'portfolio:sync',
  domain_email_forwarding_get: 'portfolio:sync',
  domain_url_forwarding_get: 'portfolio:sync',
  domain_dnssec_get: 'portfolio:sync',
  domain_renewal_price: 'portfolio:sync',
  domain_nameservers_set: 'domains:write',
  domain_nameservers_reset: 'domains:write',
  domain_dns_set: 'domains:write',
  domain_contacts_set: 'domains:write',
  domain_set_privacy: 'domains:write',
  domain_set_autorenew: 'domains:write',
  domain_set_lock: 'domains:write',
  domain_email_forwarding_set: 'domains:write',
  domain_url_forwarding_set: 'domains:write',
  domain_auth_code_get: 'domains:write',
  registrar_register_domain: 'domains:spend',
  registrar_transfer_domain: 'domains:spend',
  domain_renew: 'domains:spend',
};
export function toolScope(name: string) {
  return Object.hasOwn(tools, name) ? tools[name] : undefined;
}
