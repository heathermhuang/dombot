import { describe, expect, it } from 'vitest';
import type { PublishedSale } from '../../../shared/hosted-sales';
import type { SalesReview } from '../../../shared/sales-review';
import { publicationEffects } from './publication-effects';

const time = Date.UTC(2026, 11, 10);
const sale: PublishedSale = {
  version: 2,
  id: 'id',
  domain: 'canopy.example',
  displayName: 'canopy.example',
  mode: 'inquiry',
  description: '',
  categories: [],
  publicPrice: null,
  publicMinimumOffer: null,
  destination: null,
  allowQuestions: true,
  sellerDisplayName: '',
  revision: 'initial',
  publishedAt: time,
};
const item: SalesReview['items'][number] = {
  id: 'id',
  revision: 'draft',
  priceFingerprint: 'price',
  ownershipFingerprint: 'owner',
  destinationRevision: null,
  operationalRevision: 'op',
  includeInShop: false,
  beforeIncludeInShop: false,
  profileImpacts: [],
  controlObservedAt: time,
  before: null,
  after: sale,
};
describe('publication review buyer effects', () => {
  it('shows first-time inquiry terms without irrelevant provider or empty fields', () => {
    expect(publicationEffects(item).fields.map((f) => f.label)).toEqual([
      'Asking price',
      'Buyer action',
    ]);
  });
  it('shows both ends of a change and removal without exposing private fields', () => {
    const effect = publicationEffects({
      ...item,
      before: { ...sale, description: 'Previous', categories: ['Books'] },
      after: { ...sale, description: 'Current' },
      includeInShop: true,
    });
    expect(effect.fields).toEqual([
      { label: 'Description', before: 'Previous', after: 'Current' },
      { label: 'Categories', before: 'Books', after: null },
      { label: 'Sales shop', before: 'Outside shop', after: 'Included' },
    ]);
    expect(effect.kind).toBe('Changed');
  });
  it('distinguishes a new review or irrelevant stored inquiry option from a buyer-facing change', () => {
    expect(
      publicationEffects({
        ...item,
        before: sale,
        after: { ...sale, allowQuestions: false, revision: 'next' },
      }).kind,
    ).toBe('Same terms');
    expect(
      publicationEffects({
        ...item,
        before: sale,
        profileImpacts: ['Main collection'],
      }).kind,
    ).toBe('Changed');
  });
  it('compares the current price and provider action at the time of review', () => {
    const listing: PublishedSale = {
      ...sale,
      mode: 'external',
      providerIntent: 'buy',
      publicPrice: { amount: '600', currency: 'USD' },
      destination: {
        provider: 'Atom',
        url: 'https://atom.com/name/canopy.example',
        check: 'manual',
        checkedAt: null,
      },
    };
    const effect = publicationEffects({
      ...item,
      before: { ...listing, publishedAt: time - 31 * 86400000 },
      after: listing,
    });
    expect(effect.fields).toContainEqual({
      label: 'Asking price',
      before: 'Confirm current price',
      after: 'USD 600.00',
    });
    expect(effect.fields).toContainEqual({
      label: 'Buyer action',
      before: 'View listing at Atom',
      after: 'Buy through Atom',
    });
  });
});
