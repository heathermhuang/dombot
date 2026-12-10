import type { ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import type { SalesListing } from '../../../shared/sales-api';
import './sales.css';
import { useSalesData } from '../../lib/sales-client';
import { webAuthMode } from '../../lib/platform';

export { salePriceLabel, saleModeLabel } from '../../../shared/hosted-sales';
export function SalesShell({ children }: { children: ReactNode }) {
  const recipient = useSalesData<{ verified?: boolean; address?: string }>(
    webAuthMode() === 'gateway' ? '/recipient' : '/capabilities',
  );
  const { pathname } = useLocation();
  const nested = /^\/sales\/(listings|inbox|review|bulk-review)\/.+/.test(
    pathname,
  );
  return (
    <div className="sales">
      {!nested && (
        <nav aria-label="Sales navigation" className="sales-nav">
          {[
            ['/public-listings', 'Sales pages'],
            ['/sales/inbox', 'Inbox'],
            ['/sales/shop', 'Sales shop'],
            ['/sales/channels', 'Channels'],
          ].map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/public-listings'}>
              {label}
            </NavLink>
          ))}
        </nav>
      )}
      {recipient.data?.verified === false && (
        <p className="sales-error">
          Verify {recipient.data.address} before receiving sales notifications.{' '}
          <a className="link" href="/login">
            Confirm your account email
          </a>
        </p>
      )}
      {children}
    </div>
  );
}
export function SalesFeedback({
  error,
  notice,
  loading,
  retry,
}: {
  error?: string;
  notice?: string;
  loading?: boolean;
  retry?: () => void;
}) {
  return (
    <>
      {error && (
        <p role="alert" className="sales-error">
          {error} {retry && <button onClick={retry}>Retry</button>}
        </p>
      )}
      {(loading || notice) && (
        <p role="status" className="sales-notice">
          {loading ? 'Loading…' : notice}
        </p>
      )}
    </>
  );
}
export function hasAvailableSalesPage(item: SalesListing): boolean {
  return (
    !!item.published &&
    item.availability === 'available' &&
    item.controlExpiresAt > Date.now()
  );
}
export function listingState(item: SalesListing): string {
  if (item.availability === 'paused' && item.published) return 'Paused';
  if (
    ['sold', 'ownership-uncertain', 'control-lost'].includes(item.availability)
  )
    return item.availability.replaceAll('-', ' ');
  if (!item.published) return 'Draft';
  if (item.controlExpiresAt <= Date.now()) return 'Ownership uncertain';
  if (item.priceChanged) return 'Portfolio price changed';
  if (item.revision !== item.publishedDraftRevision) return 'Changes pending';
  return 'Published';
}
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="sales-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function conversationStatusLabel(status: string): string {
  return (
    (
      {
        new: 'New',
        negotiating: 'Negotiating',
        'awaiting-buyer': 'Awaiting buyer',
        agreed: 'Agreed',
        closed: 'Closed',
        spam: 'Spam',
      } as Record<string, string>
    )[status] ?? status
  );
}
