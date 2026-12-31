// These tools have no interactive, transaction-bound approval transport. A
// scope (including one granted by an older deployment) cannot replace it.
const ownerOnly = new Set([
  'domain_nameservers_set',
  'domain_nameservers_reset',
  'domain_dns_set',
  'domain_email_forwarding_set',
  'domain_url_forwarding_set',
  'domain_auth_code_get',
  'domain_transfer_out_approve',
  'domain_listing_set',
  'market_listings_set',
  'market_listings_delete',
  'domain_listing_delete',
  'market_listings_relist',
  'market_job_get',
  // A marketplace refresh can submit a pending Dynadot listing.
  'market_sync',
  'domain_verification_apply',
  'market_sale_auth_code_set',
  'registrar_register_domain',
  'domain_renew',
  'registrar_transfer_domain',
  'domain_capitalization_set',
  'domain_listing_discount_set',
  'domain_listing_verify',
]);

export function requiresOwnerTransaction(
  name: string,
  args?: unknown,
): boolean {
  if (name === 'domain_set_lock')
    return !(
      typeof args === 'object' &&
      args !== null &&
      Object.hasOwn(args, 'locked') &&
      Reflect.get(args, 'locked') === true
    );
  return ownerOnly.has(name);
}
