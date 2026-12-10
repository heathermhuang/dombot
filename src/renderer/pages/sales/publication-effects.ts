import {
  listingPriceIsCurrent,
  salePriceLabel,
  type PublishedSale,
} from '../../../shared/hosted-sales';
import type { SalesReview } from '../../../shared/sales-review';

type ReviewItem = SalesReview['items'][number];

export function publicBuyerSummary(page: PublishedSale, at: number) {
  const provider =
    page.mode === 'external' || page.mode === 'buy-now'
      ? page.destination
      : null;
  const expiredPrice = !!page.publicPrice && !listingPriceIsCurrent(page, at);
  const intent =
    expiredPrice &&
    (page.providerIntent === 'buy' ||
      (!page.providerIntent && page.mode === 'buy-now'))
      ? 'view'
      : page.providerIntent;
  const action = provider
    ? {
        buy: 'Buy through',
        offer: 'Make an offer at',
        view: 'View listing at',
      }[intent ?? (page.mode === 'buy-now' ? 'buy' : 'view')] +
      ' ' +
      provider.provider
    : page.mode === 'offer'
      ? 'Make an offer'
      : 'Send an inquiry';
  const price = expiredPrice
    ? 'Confirm current price'
    : !page.publicPrice && page.mode !== 'inquiry'
      ? 'No public price'
      : salePriceLabel(page.publicPrice);
  return { price, action, provider, expiredPrice };
}
function buyerTerms(page: PublishedSale, shop: boolean, at: number) {
  const { price, action, provider, expiredPrice } = publicBuyerSummary(
    page,
    at,
  );
  return {
    'Asking price': price,
    'Buyer action': action,
    'Provider link': provider?.url ?? null,
    'Provider verification':
      provider?.check === 'manual'
        ? 'Seller-provided link'
        : provider?.check === 'verified'
          ? 'Verified link'
          : null,
    'Minimum offer':
      page.mode === 'offer' && page.publicMinimumOffer
        ? salePriceLabel(page.publicMinimumOffer)
        : null,
    'Buyer questions':
      page.mode === 'inquiry' || page.allowQuestions
        ? 'Accepted'
        : 'Unavailable',
    'Page title': page.displayName,
    Description: page.description || null,
    'Seller name': page.sellerDisplayName || null,
    Categories: page.categories.join(', ') || null,
    'Sales shop': shop ? 'Included' : 'Outside shop',
    'Marketplace price valid until':
      page.publicPrice && !expiredPrice && page.sourceValidUntil != null
        ? new Date(page.sourceValidUntil).toISOString()
        : null,
  };
}
type Label = keyof ReturnType<typeof buyerTerms>;
export function publicationEffects(item: ReviewItem) {
  const after = buyerTerms(
    item.after,
    item.includeInShop,
    item.after.publishedAt,
  );
  const before = item.before
    ? buyerTerms(item.before, item.beforeIncludeInShop, item.after.publishedAt)
    : null;
  const fields = (Object.keys(after) as Label[])
    .filter((label) => {
      if (before) return before[label] !== after[label];
      if (label === 'Page title' && after[label] === item.after.domain)
        return false;
      if (label === 'Buyer questions' && item.after.mode === 'inquiry')
        return false;
      if (label === 'Sales shop' && !item.includeInShop) return false;
      return after[label] !== null;
    })
    .map((label) => ({
      label,
      before: before?.[label] ?? null,
      after: after[label],
    }));
  const kind = !before
    ? 'New'
    : fields.length || item.profileImpacts?.length
      ? 'Changed'
      : 'Same terms';
  return {
    item,
    kind,
    fields,
    action: after['Buyer action'],
    price: after['Asking price'],
  };
}
