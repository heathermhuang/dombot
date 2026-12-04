import { useState } from 'react';
import type { SalesListing } from '../../../shared/sales-api';
import { publicDomainUrl } from '../../../shared/public-publishing-links';

type RecordListing = Pick<
  SalesListing,
  'published' | 'availability' | 'controlExpiresAt'
>;

function saleDnsRecord(listing: RecordListing, publicOrigin: string) {
  const { published, availability, controlExpiresAt } = listing;
  const now = Date.now();
  if (
    !published ||
    availability !== 'available' ||
    controlExpiresAt <= now ||
    (published.sourceValidUntil != null && published.sourceValidUntil <= now)
  ) {
    return null;
  }
  const host = '_for-sale';
  const name = `${host}.${published.domain}`;
  if (name.length > 253 || /\.(arpa|onion|alt)$/.test(published.domain)) {
    return null;
  }
  try {
    const url = publicDomainUrl(publicOrigin, published.domain);
    const value = `v=FORSALE1;furi=${url}`;
    if (new TextEncoder().encode(value).length > 255) return null;
    const verificationUrl =
      url === `https://domains.domains/${published.domain}`
        ? `https://scan.domains.domains/verify?domain=${encodeURIComponent(published.domain)}`
        : null;
    return { host, name, value, verificationUrl };
  } catch {
    return null;
  }
}

export function ForSaleDnsRecord({
  listing,
  publicOrigin,
  hostedVerification = false,
}: {
  listing: RecordListing;
  publicOrigin: string;
  hostedVerification?: boolean;
}) {
  const [copyStatus, setCopyStatus] = useState('');
  const record = saleDnsRecord(listing, publicOrigin);
  const copy = async (field: 'host' | 'name' | 'value') => {
    const current = saleDnsRecord(listing, publicOrigin);
    if (!current) {
      setCopyStatus('Reload this page before copying the record.');
      return;
    }
    const label = { host: 'Short name', name: 'Full name', value: 'TXT value' }[
      field
    ];
    try {
      await navigator.clipboard.writeText(current[field]);
      setCopyStatus(`${label} copied.`);
    } catch {
      setCopyStatus(`Select and copy the ${label.toLowerCase()} manually.`);
    }
  };
  return (
    <section className="sales-dns-record" aria-labelledby="for-sale-dns-title">
      <h2 id="for-sale-dns-title">Help buyers find your listing</h2>
      {record ? (
        <>
          <p>
            This step is optional. To help buyers and AI agents find your
            listing, add one record at your DNS provider.
          </p>
          <dl className="sales-dns-fields">
            <div>
              <dt>Type</dt>
              <dd>
                <code>TXT</code>
              </dd>
            </div>
            <div>
              <dt>Name / Host</dt>
              <dd>
                <code>{record.host}</code>
              </dd>
            </div>
            <div className="sales-dns-value">
              <dt>Value</dt>
              <dd>
                <code>{record.value}</code>
                <button
                  className="primary"
                  type="button"
                  onClick={() => void copy('value')}
                >
                  Copy TXT value
                </button>
              </dd>
            </div>
          </dl>
          <p className="sales-dns-status" role="status">
            {copyStatus}
          </p>
          {hostedVerification && record.verificationUrl && (
            <p>
              After saving the record,{' '}
              <a
                className="link"
                href={record.verificationUrl}
                target="_blank"
                rel="noreferrer"
              >
                check public DNS
              </a>
              .
            </p>
          )}
          <details className="sales-dns-help">
            <summary>Full name, TTL and removal</summary>
            <p>
              Some providers ask for the full name. Use{' '}
              <code>{record.name}</code>.
            </p>
            <div className="sales-dns-copy-actions">
              <button type="button" onClick={() => void copy('host')}>
                Copy short name
              </button>
              <button type="button" onClick={() => void copy('name')}>
                Copy full name
              </button>
            </div>
            <p>
              For TTL, use 300 seconds if available. If this name already has
              TXT records, add this as a separate value and keep their TTL.
            </p>
            <p>Remove this value when you stop offering the domain for sale.</p>
          </details>
        </>
      ) : (
        <p>
          {listing.published
            ? 'This listing is currently ineligible for a for-sale record. The sales page must be active and available over HTTPS.'
            : 'Publish the sales page first. Then return here to copy its DNS record.'}
        </p>
      )}
    </section>
  );
}
