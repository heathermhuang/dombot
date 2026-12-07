import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SalesListing } from '../../../shared/sales-api';
import { ForSaleDnsRecord } from './ForSaleDnsRecord';

const listing: Pick<
  SalesListing,
  'published' | 'availability' | 'controlExpiresAt'
> = {
  availability: 'available',
  controlExpiresAt: Date.now() + 60_000,
  published: {
    version: 2,
    id: '00000000-0000-4000-8000-000000000001',
    revision: '00000000-0000-4000-8000-000000000002',
    domain: 'working.io',
    displayName: 'working.io',
    mode: 'inquiry',
    description: '',
    categories: [],
    publicPrice: { amount: '1500', currency: 'USD' },
    publicMinimumOffer: null,
    destination: null,
    allowQuestions: true,
    sellerDisplayName: '',
    publishedAt: Date.now() - 60_000,
  },
};

function render(
  overrides: Partial<typeof listing> = {},
  publicOrigin = 'https://domains.domains/w/00000000-0000-4000-8000-000000000003/',
  hostedVerification = false,
) {
  return renderToStaticMarkup(
    createElement(ForSaleDnsRecord, {
      listing: { ...listing, ...overrides },
      publicOrigin,
      hostedVerification,
    }),
  );
}

describe('for-sale DNS record builder', () => {
  it('generates a single copyable TXT value using the public listing URL', () => {
    const html = render();
    expect(html).toContain('<code>_for-sale</code>');
    expect(html).toContain('<code>_for-sale.working.io</code>');
    expect(html).toContain('Copy short name');
    expect(html).toContain('Copy full name');
    const [main, help] = html.split('<details');
    expect(main).toContain('This step is optional.');
    expect(main).not.toContain('TTL');
    expect(help).toMatch(/^ class="sales-dns-help">/);
    expect(help).toContain('300 seconds');
    expect(html).toContain(
      '<code>v=FORSALE1;furi=https://domains.domains/working.io</code>',
    );
    expect(html).toContain('Copy TXT value');
    expect(html).toContain('add this as a separate value and keep their TTL.');
    expect(html).not.toContain('fval=');
    expect(html).not.toContain('/w/');
  });

  it('offers verification with the public domain only on the managed host', () => {
    const html = render({}, undefined, true);
    expect(html).toContain(
      'https://scan.domains.domains/verify?domain=working.io',
    );
    expect(html).toContain('check public DNS');
    expect(html).not.toContain('/w/');
    expect(render()).not.toContain('scan.domains.domains');
    expect(render({ availability: 'paused' }, undefined, true)).not.toContain(
      'check public DNS',
    );
  });

  it('uses the existing public route on an HTTPS self-hosted installation', () => {
    const html = render({}, 'https://portfolio.example.net/base/', true);
    expect(html).toContain(
      '<code>v=FORSALE1;furi=https://portfolio.example.net/base/d/working.io</code>',
    );
    expect(html).not.toContain('scan.domains.domains');
  });

  it.each([
    { published: null },
    { availability: 'paused' },
    { availability: 'source-stale' },
    { availability: 'sale-pending' },
    { controlExpiresAt: 0 },
    { published: { ...listing.published!, sourceValidUntil: 0 } },
    { published: { ...listing.published!, domain: '10.in-addr.arpa' } },
  ])('withholds the record for an ineligible listing (%o)', (overrides) => {
    expect(render(overrides)).not.toContain('Copy TXT value');
  });

  it('requires HTTPS and keeps the TXT value within 255 octets', () => {
    expect(render({}, 'http://localhost')).not.toContain('Copy TXT value');
    const base = 'https://portfolio.example.net/';
    const length =
      255 - 'v=FORSALE1;furi='.length - base.length - '/d/working.io'.length;
    expect(render({}, base + 'a'.repeat(length))).toContain('Copy TXT value');
    expect(render({}, base + 'a'.repeat(length + 1))).not.toContain(
      'Copy TXT value',
    );
  });
});
