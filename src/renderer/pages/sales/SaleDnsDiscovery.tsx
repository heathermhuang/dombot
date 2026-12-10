import { Link } from 'react-router-dom';
import {
  saleDnsProviderName,
  saleDnsStatusText,
  useForSaleDns,
} from '../../lib/for-sale-dns';
import { hostPath, webAuthMode } from '../../lib/platform';
import type { SalesListing } from '../../../shared/sales-api';
import {
  listingPriceIsCurrent,
  salePriceLabel,
} from '../../../shared/hosted-sales';
import {
  dnsPriceDisagrees,
  eligibleSaleDnsPublication,
} from '../../../shared/for-sale-dns';
import { ForSaleDnsRecord } from './ForSaleDnsRecord';

export function SaleDnsDiscovery({
  listingId,
  listing,
}: {
  listingId: string;
  listing?: SalesListing;
}) {
  const { status, checking, adding, error, reauth, add, refresh } =
    useForSaleDns(listingId);
  const plan = status?.plan;
  const manual =
    !plan &&
    (status?.state === 'missing' ||
      status?.state === 'review' ||
      (status?.state === 'ineligible' &&
        listing &&
        eligibleSaleDnsPublication(listing)));
  const prices = status?.evidence?.prices ?? [];
  const publishedPrice =
    listing?.published && listingPriceIsCurrent(listing.published)
      ? listing.published.publicPrice
      : null;
  const priceConflict = listing && dnsPriceDisagrees(prices, publishedPrice);
  const canRefresh =
    priceConflict ||
    status?.state === 'conflict' ||
    status?.state === 'multiple' ||
    error ||
    status?.state === 'unavailable' ||
    status?.state === 'pending' ||
    status?.state === 'review' ||
    (listing && status?.state === 'missing' && !plan);
  return (
    <section className="sales-section" aria-label="Listing discovery">
      <h2>Sale link in public DNS</h2>
      <p>
        Domain search tools can read this record to find your listing. Check
        where it sends a buyer.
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
      {error && (
        <p role="alert">
          {error}{' '}
          {reauth && (
            <a
              href={
                '/account/reauth?next=' +
                encodeURIComponent(
                  hostPath('/') +
                    '#/sales/listings/' +
                    listingId +
                    '/setup?view=for-sale',
                )
              }
            >
              Confirm identity
            </a>
          )}
        </p>
      )}
      {status?.observedLinks?.length && status.state === 'conflict' ? (
        <dl className="sales-dns-fields">
          <div>
            <dt>Advertised by DNS</dt>
            <dd>{status.observedLinks.join(', ')}</dd>
          </div>
          <div>
            <dt>Suggested listing address</dt>
            <dd>{status.record?.url}</dd>
          </div>
        </dl>
      ) : null}
      {priceConflict && status?.record && (
        <div>
          <p>
            The public listing says {salePriceLabel(publishedPrice)}. Public DNS
            says {prices.map((p) => p.currency + ' ' + p.amount).join(', ')}.
          </p>
          <p>
            Review the price TXT records at <code>{status.record.name}</code> in
            your DNS manager. To change the published terms,{' '}
            <Link to={'/sales/listings/' + listingId}>
              open the Sales editor
            </Link>
            .
          </p>
        </div>
      )}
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
