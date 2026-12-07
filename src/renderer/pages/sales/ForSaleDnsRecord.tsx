import { useState } from 'react';
import {
  saleDnsRecord,
  eligibleSaleDnsPublication,
  type RecordListing,
  type ForSaleDnsRecordData,
} from '../../../shared/for-sale-dns';

export function ForSaleDnsRecord({
  listing,
  publicOrigin,
  hostedVerification = false,
  generatedRecord,
  onCheck,
}: {
  listing: RecordListing;
  publicOrigin: string;
  hostedVerification?: boolean;
  generatedRecord?: ForSaleDnsRecordData | null;
  onCheck?: () => void;
}) {
  const [copyStatus, setCopyStatus] = useState('');
  const [copyFallback, setCopyFallback] = useState('');
  const currentRecord = () =>
    generatedRecord === undefined
      ? saleDnsRecord(listing, publicOrigin)
      : eligibleSaleDnsPublication(listing) && generatedRecord;
  const record = currentRecord();
  const copy = async (field: 'host' | 'name' | 'value' | 'instructions') => {
    const current = currentRecord();
    if (!current) {
      setCopyStatus('Reload this page before copying the record.');
      return;
    }
    if (hostedVerification && (field === 'value' || field === 'instructions'))
      void fetch(
        '/account/readiness/' +
          encodeURIComponent(current.domain) +
          '/dns-start',
        { method: 'POST', credentials: 'same-origin' },
      ).catch(() => {});
    const label = {
      host: 'Short name',
      name: 'Full name',
      value: 'TXT value',
      instructions: 'DNS instructions',
    }[field];
    const text =
      field === 'instructions'
        ? [
            `Please add one TXT record for ${current.domain}.`,
            `Name: ${current.host} (full name: ${current.name})`,
            `Value: ${current.value}`,
            'Keep existing TXT values and their TTL. For a new name, use 300 seconds if available.',
            'If another sale link is already there, check with me before changing it.',
            'Let me know once the record is saved so I can check public DNS.',
          ].join('\n')
        : current[field];
    setCopyFallback('');
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus(`${label} copied.`);
    } catch {
      if (field === 'instructions') setCopyFallback(text);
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
          <div className="sales-dns-copy-actions">
            <button type="button" onClick={() => void copy('instructions')}>
              Copy instructions for my DNS manager
            </button>
            {onCheck && (
              <button type="button" onClick={onCheck}>
                I’ve added it · Check now
              </button>
            )}
          </div>
          {copyFallback && (
            <textarea
              aria-label="DNS instructions to copy"
              value={copyFallback}
              onFocus={(event) => event.currentTarget.select()}
              readOnly
            />
          )}
          {!onCheck && hostedVerification && record.verificationUrl && (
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
