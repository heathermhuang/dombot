import { Link } from 'react-router-dom';
import {
  saleDnsProviderName,
  saleDnsStatusText,
  useForSaleDns,
} from '../../lib/for-sale-dns';
import { DropdownMenuItem } from '../ui/dropdown-menu';

export function SaleDnsMenuItems({ listingId }: { listingId: string }) {
  const { status, checking, adding, error, add, refresh } =
    useForSaleDns(listingId);
  const plan = status?.plan;
  if (checking || adding)
    return (
      <DropdownMenuItem disabled>
        {adding ? 'Adding for-sale DNS record…' : 'Checking for-sale DNS…'}
      </DropdownMenuItem>
    );
  if (plan)
    return (
      <DropdownMenuItem
        onSelect={(event) => {
          event.preventDefault();
          void add();
        }}
      >
        Add for-sale DNS record via {saleDnsProviderName[plan.provider]}
      </DropdownMenuItem>
    );
  if (error || status?.state === 'pending' || status?.state === 'unavailable')
    return (
      <DropdownMenuItem
        onSelect={(event) => {
          event.preventDefault();
          void refresh();
        }}
      >
        {status?.state === 'pending'
          ? 'Waiting for DNS · Check again'
          : 'Check for-sale DNS again'}
      </DropdownMenuItem>
    );
  if (status?.state === 'verified')
    return (
      <DropdownMenuItem disabled>{saleDnsStatusText.verified}</DropdownMenuItem>
    );
  return (
    <DropdownMenuItem asChild>
      <Link to={`/sales/listings/${listingId}/setup?view=for-sale`}>
        {status?.state === 'conflict'
          ? 'Review existing for-sale DNS record'
          : 'For-sale DNS instructions'}
      </Link>
    </DropdownMenuItem>
  );
}
