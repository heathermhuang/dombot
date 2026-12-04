import { useState } from 'react';
import type { SalesListing } from '../../../shared/sales-api';
import { publicDomainUrl } from '../../../shared/public-publishing-links';
import { Field } from './shared';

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
    return { domain: published.domain, host, name, value };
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
  return (
    <details>
      <summary>Build a for-sale DNS record</summary>
      {record ? (
        <>
          <p>
            Add this TXT record at your DNS provider when you want to tell
            buyers and AI agents that this domain is for sale.
          </p>
          <p>
            Use <code>{record.host}</code> as the host if your provider adds the
            domain automatically. If TXT records already exist at this name, add
            a separate value and use their TTL. Otherwise, choose 300 seconds
            when available.
          </p>
          <Field label="Full record name">
            <input value={record.name} readOnly />
          </Field>
          <Field label="TXT value">
            <input value={record.value} readOnly />
          </Field>
          <button
            type="button"
            onClick={async () => {
              if (!saleDnsRecord(listing, publicOrigin)) {
                setCopyStatus('Refresh the listing before copying.');
                return;
              }
              try {
                await navigator.clipboard.writeText(record.value);
                setCopyStatus('TXT value copied.');
              } catch {
                setCopyStatus('Select and copy the TXT value above.');
              }
            }}
          >
            Copy TXT value
          </button>
          {hostedVerification && (
            <a
              className="link"
              href={`https://scan.domains.domains/verify?domain=${encodeURIComponent(record.domain)}`}
              target="_blank"
              rel="noreferrer"
            >
              Check public DNS
            </a>
          )}
          {copyStatus && <p role="status">{copyStatus}</p>}
          <p className="small">
            Remove this TXT value at your DNS provider when you stop offering
            the domain for sale.
          </p>
        </>
      ) : (
        <p>
          The record needs an active, published HTTPS sales page for a public
          domain.
        </p>
      )}
      <p className="small">
        <a
          className="link"
          href="https://www.rfc-editor.org/rfc/rfc10023.html"
          target="_blank"
          rel="noreferrer"
        >
          About RFC 10023
        </a>
      </p>
    </details>
  );
}
