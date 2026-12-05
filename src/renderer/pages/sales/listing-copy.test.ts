import { describe, expect, it } from 'vitest';
import {
  emptySale,
  saleDraftSchema,
  type PublishedSale,
} from '../../../shared/hosted-sales';
import { emptyOwnerSite, previewOwnerSite } from '../../../shared/owner-site';
import { suggestedListingCopy } from './listing-copy';
import { renderSalesLander } from '../../../shared/render-sales-lander';

const draft = emptySale('015.io', 'source-price');
const published: PublishedSale = {
  version: 2,
  id: draft.id,
  domain: draft.domain,
  displayName: '015.IO',
  mode: 'offer',
  description: 'A numeric domain for your next project.',
  categories: ['Numeric'],
  publicPrice: { amount: '1000', currency: 'USD' },
  publicMinimumOffer: null,
  destination: null,
  allowQuestions: true,
  sellerDisplayName: 'Example Domains',
  revision: crypto.randomUUID(),
  publishedAt: Date.now(),
};

describe('suggested sales page copy', () => {
  it('starts a valid draft from the domain without guessing a price or seller', () => {
    const copy = suggestedListingCopy(draft, null, null);
    expect(copy).toEqual({
      displayName: '015.io',
      description: '015.io is a 3-digit .io domain name.',
      categories: [],
      sellerDisplayName: '',
    });
    expect(saleDraftSchema.parse({ ...draft, ...copy })).toMatchObject({
      mode: draft.mode,
      priceSource: draft.priceSource,
      destinationId: draft.destinationId,
      includeInShop: draft.includeInShop,
    });
  });

  it('reuses the same listing’s four public copy fields without its sales terms', () => {
    const { displayName, description, categories, sellerDisplayName } =
      published;
    expect(suggestedListingCopy(draft, published, null)).toEqual({
      displayName,
      description,
      categories,
      sellerDisplayName,
    });
    expect(
      suggestedListingCopy(
        draft,
        { ...published, id: crypto.randomUUID() },
        null,
      ).description,
    ).not.toBe(published.description);
  });

  it('keeps copy the seller has already edited', () => {
    const edited = {
      displayName: '015.iO',
      description: 'Owner-written description.',
      categories: ['Short names'],
      sellerDisplayName: 'Owner-written name',
    };
    expect(
      suggestedListingCopy({ ...draft, ...edited }, published, null),
    ).toEqual(edited);
  });

  it('uses the matching public portfolio description and seller name for either profile format', () => {
    const legacy = {
      handle: 'example',
      title: 'Public portfolio',
      intro: 'Whole-portfolio copy',
      contactEmail: 'public@example.com',
      listings: [
        {
          domain: draft.domain,
          collection: '',
          description: 'Existing portfolio description.',
          visibility: 'showcase' as const,
          askingPrice: null,
          currency: 'USD',
        },
      ],
      publishedAt: Date.now(),
    };
    const site = emptyOwnerSite();
    site.profile.name = legacy.title;
    site.domainPresentations = [
      {
        id: 'domain-015',
        domain: draft.domain,
        ownership: 'current',
        availability: 'not-for-sale',
        description: legacy.listings[0].description,
        askingPrice: null,
        currency: 'USD',
      },
    ];
    site.catalogue = { enabled: true, domainIds: ['domain-015'] };
    for (const profile of [legacy, previewOwnerSite(site)]) {
      expect(suggestedListingCopy(draft, null, profile)).toMatchObject({
        description: legacy.listings[0].description,
        sellerDisplayName: legacy.title,
      });
    }
    expect(
      suggestedListingCopy({ ...draft, domain: 'another.io' }, null, legacy)
        .description,
    ).not.toBe(legacy.listings[0].description);
    expect(
      suggestedListingCopy(draft, null, {
        ...legacy,
        listings: [{ ...legacy.listings[0], visibility: 'historical' }],
      }).description,
    ).not.toBe(legacy.listings[0].description);
  });
});

it('identifies current edits separately from saved previews and disables inquiry submission', () => {
  const html = renderSalesLander(published, '', 'fixture-key', {
    preview: true,
    previewSource: 'current-edits',
  });
  expect(html).toContain('Private preview · Current edits');
  expect(html).not.toContain('<form');
  expect(renderSalesLander(published, '', null, { preview: true })).toContain(
    'Private preview · Saved draft',
  );
});

it('uses AI copy only for blanks and prefers the existing published description', () => {
  const generated = {
    description: 'A short numeric domain for a project directory.',
    categories: ['Numeric'],
  };
  expect(suggestedListingCopy(draft, null, null, null).description).toBe('');
  expect(suggestedListingCopy(draft, null, null, generated)).toMatchObject(
    generated,
  );
  expect(
    suggestedListingCopy(draft, published, null, generated).description,
  ).toBe(published.description);
  expect(
    suggestedListingCopy(
      { ...draft, description: 'Typed while generating.' },
      null,
      null,
      generated,
    ).description,
  ).toBe('Typed while generating.');
});
