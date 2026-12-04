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
}: {
  listing: RecordListing;
  publicOrigin: string;
}) {
  const [copyStatus, setCopyStatus] = useState('');
  const record = saleDnsRecord(listing, publicOrigin);
  const copy = async (field: 'host' | 'name' | 'value') => {
    const current = saleDnsRecord(listing, publicOrigin);
    if (!current) {
      setCopyStatus('Reload this page before copying the record.');
      return;
    }
    const label = { host: 'Host', name: 'Full name', value: 'TXT value' }[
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
      <h2 id="for-sale-dns-title">For-sale DNS record</h2>
      {record ? (
        <>
          <p>
            Add a TXT record at your DNS provider so buyers and AI agents can
            find your sales page.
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
                <button type="button" onClick={() => void copy('host')}>
                  Copy host
                </button>
              </dd>
              <dd className="sales-dns-full-name">
                <span>
                  If your provider asks for the full name, use{' '}
                  <code>{record.name}</code>.
                </span>
                <button type="button" onClick={() => void copy('name')}>
                  Copy full name
                </button>
              </dd>
            </div>
            <div>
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
            <div>
              <dt>TTL</dt>
              <dd>300 seconds, if available</dd>
            </div>
          </dl>
          <p className="sales-dns-status" role="status">
            {copyStatus}
          </p>
          <p className="small">
            If this name already has TXT records, add this as a separate value
            and keep their TTL. Remove this value when you stop offering the
            domain for sale.
          </p>
          {record.verificationUrl && (
            <p>
              After you save it at your DNS provider,{' '}
              <a
                className="link"
                href={record.verificationUrl}
                target="_blank"
                rel="noreferrer"
              >
                verify the record in public DNS
              </a>
              .
            </p>
          )}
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
