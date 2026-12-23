import { describe, expect, it } from 'vitest';
import { requiresOwnerTransaction } from './owner-transaction';

describe('hosted owner transactions', () => {
  it.each([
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
    'market_sync',
    'domain_verification_apply',
    'market_sale_auth_code_set',
    'registrar_register_domain',
    'domain_renew',
    'registrar_transfer_domain',
    'domain_capitalization_set',
    'domain_listing_discount_set',
    'domain_listing_verify',
  ])(
    'requires owner confirmation for %s even with OAuth permission',
    (name) => {
      expect(requiresOwnerTransaction(name, {})).toBe(true);
    },
  );
  it('allows locking but never unlocking by inference', () => {
    for (const args of [undefined, {}, { locked: false }, { locked: 'true' }])
      expect(requiresOwnerTransaction('domain_set_lock', args)).toBe(true);
    expect(requiresOwnerTransaction('domain_set_lock', { locked: true })).toBe(
      false,
    );
    expect(requiresOwnerTransaction('domain_get', undefined)).toBe(false);
  });
});
