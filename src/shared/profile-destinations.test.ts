import { describe, expect, it } from 'vitest';
import {
  convertOwnerSiteV3,
  emptyOwnerSite,
  ownerSiteV3DraftSchema,
  selectedSite,
  publishedOwnerSiteV3Schema,
  previewOwnerSite,
} from './owner-site';
import { emptyDraft, privateListing } from './publication';
import { previewSnapshot } from './publication-edit';
import {
  changeMembership,
  draftWithProfileRecord,
  setDestinationVisible,
  profileRecord,
} from './profile-destinations';

describe('profile membership', () => {
  it('keeps the buyer terms and descriptive fields of a legacy listing', () => {
    const live = previewSnapshot({
      ...emptyDraft(),
      handle: 'sample',
      title: 'Example',
      contactEmail: 'seller@example.com',
      listings: [
        {
          ...privateListing('one.example'),
          visibility: 'inquiry',
          currency: 'HKD',
          askingPrice: 500,
          description: 'Existing listing.',
        },
      ],
    });
    const draft = convertOwnerSiteV3(emptyOwnerSite());
    draft.profile.contactEmail = 'seller@example.com';
    draft.catalogue.enabled = true;
    const next = changeMembership(draft, 'catalogue', 'one.example', live);
    expect(selectedSite(next).domainPresentations[0]).toMatchObject({
      domain: 'one.example',
      availability: 'inquiries',
      askingPrice: 500,
      currency: 'HKD',
      description: 'Existing listing.',
    });
    expect(draft.domainPresentations).toEqual([]);
    expect(draftWithProfileRecord(next, 'one.example', live)).toBe(next);
  });
  it('preserves private sale links across hide, save, reload and restore, and omits them from public content while hidden', () => {
    const site = convertOwnerSiteV3(emptyOwnerSite()),
      record = {
        ...profileRecord('example.com'),
        availability: 'inquiries' as const,
      };
    site.profile.name = 'Sample';
    site.handle = 'sample';
    site.catalogue = { enabled: true, domainIds: [record.id] };
    site.domainPresentations = [record];
    site.salesLinks = [
      {
        presentationId: record.id,
        listingId: crypto.randomUUID(),
        expectedPublishedRevision: crypto.randomUUID(),
      },
    ];
    const before = selectedSite(site);
    const hidden = ownerSiteV3DraftSchema.parse(
      JSON.parse(
        JSON.stringify(setDestinationVisible(site, 'catalogue', false)),
      ),
    );
    expect(hidden.salesLinks).toEqual(site.salesLinks);
    expect(selectedSite(hidden)).toMatchObject({
      domainPresentations: [],
      salesLinks: [],
    });
    expect(
      selectedSite(setDestinationVisible(hidden, 'catalogue', true)),
    ).toEqual(before);
    const live = previewOwnerSite(site);
    if (live.version !== 3) throw Error('expected v3');
    expect(
      publishedOwnerSiteV3Schema.safeParse({
        ...live,
        catalogue: { enabled: false, domainIds: [] },
        domainPresentations: [],
      }).success,
    ).toBe(false);
    const other = convertOwnerSiteV3(emptyOwnerSite());
    other.catalogue.enabled = true;
    const restored = changeMembership(other, 'catalogue', 'example.com', live);
    if (restored.version !== 3) throw Error('expected v3');
    expect(restored.salesLinks).toEqual([
      {
        ...site.salesLinks[0],
        presentationId: restored.domainPresentations[0].id,
      },
    ]);
  });
  it('adds a new holding only to the requested destination', () => {
    const site = emptyOwnerSite(),
      next = changeMembership(site, 'catalogue', 'example.com');
    expect(next.catalogue).toEqual({
      enabled: false,
      domainIds: [next.domainPresentations[0].id],
    });
    expect(
      changeMembership(next, 'catalogue', 'example.com').catalogue.domainIds,
    ).toEqual([]);
  });
});
