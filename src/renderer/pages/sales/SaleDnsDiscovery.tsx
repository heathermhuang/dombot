import { Link } from 'react-router-dom';
import {
  saleDnsProviderName,
  saleDnsStatusText,
  useForSaleDns,
} from '../../lib/for-sale-dns';
import { hostPath, webAuthMode } from '../../lib/platform';
import type { SalesListing } from '../../../shared/sales-api';
import { eligibleSaleDnsPublication } from '../../../shared/for-sale-dns';
import { ForSaleDnsRecord } from './ForSaleDnsRecord';

export function SaleDnsDiscovery({
  listingId,
  listing,
}: {
  listingId: string;
  listing?: SalesListing;
}) {
  const { status, checking, adding, error, add, refresh } =
    useForSaleDns(listingId);
  const plan = status?.plan;
  const manual =
    !plan &&
    (status?.state === 'missing' ||
      status?.state === 'review' ||
      (status?.state === 'ineligible' &&
        listing &&
        eligibleSaleDnsPublication(listing)));
  const canRefresh =
    error ||
    status?.state === 'unavailable' ||
    status?.state === 'pending' ||
    status?.state === 'review' ||
    (listing && status?.state === 'missing' && !plan);
  return (
    <section className="sales-section" aria-label="Listing discovery">
      <h2>Where buyers can find your listing</h2>
      <p>
        Buyers can open your sales page on Domains.Domains. Public DNS helps
        other tools find the same listing from the domain name.
      </p>
      <p role="status">
        {adding
          ? 'Adding the listing link…'
          : checking
            ? 'Checking public DNS…'
            : status
              ? saleDnsStatusText[status.state]
              : null}
      </p>
      {error && <p role="alert">{error}</p>}
      {status?.observedLinks?.length && status.state === 'conflict' ? (
        <p>
          Expected {status.record?.url}. Observed{' '}
          {status.observedLinks.join(', ')}.
        </p>
      ) : null}
      {status?.state === 'conflict' && (
        <p>
          Keep the existing record unless you intend to change where buyers go.
        </p>
      )}
      {plan && status?.record && (
        <p>
          Append one TXT record at <code>{status.record.name}</code> with value{' '}
          <code>{status.record.value}</code>.
        </p>
      )}
      <div className="sales-toolbar">
        {plan && (
          <button
            type="button"
            className="primary"
            disabled={checking || adding}
            onClick={() => void add()}
          >
            Add for-sale DNS record via {saleDnsProviderName[plan.provider]}
          </button>
        )}
        {canRefresh && (
          <button
            type="button"
            disabled={checking || adding}
            onClick={() => void refresh()}
          >
            Check again
          </button>
        )}
        {manual && !listing && (
          <Link
            className="link"
            to={`/sales/listings/${listingId}/setup?view=for-sale`}
          >
            View DNS instructions
          </Link>
        )}
      </div>
      {manual && listing && (
        <ForSaleDnsRecord
          listing={listing}
          hostedVerification={webAuthMode() === 'gateway'}
          publicOrigin={window.location.origin + hostPath('/')}
          generatedRecord={status?.record ?? undefined}
          onCheck={() => void refresh()}
        />
      )}
    </section>
  );
}
