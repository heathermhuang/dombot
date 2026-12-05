import type { PublishedSale, SaleDraft } from '../../../shared/hosted-sales';
import type { AnyPublished } from '../../../shared/owner-site';

export type ListingCopy = { description: string; categories: string[] };

export function suggestedListingCopy(
  draft: SaleDraft,
  published: PublishedSale | null,
  profile: AnyPublished | null,
  starter: ListingCopy | 'template' | null = 'template',
) {
  const live =
    published?.id === draft.id && published.domain === draft.domain
      ? published
      : null;
  const portfolioListing =
    profile && 'profile' in profile
      ? profile.domainPresentations.find(
          (item) =>
            item.domain === draft.domain && item.ownership === 'current',
        )
      : profile?.listings.find(
          (item) =>
            item.domain === draft.domain && item.visibility !== 'historical',
        );
  const portfolioName =
    profile && 'profile' in profile ? profile.profile.name : profile?.title;

  const displayName =
    (!draft.displayName.trim() || draft.displayName === draft.domain
      ? live?.displayName
      : draft.displayName) ||
    draft.displayName.trim() ||
    draft.domain;
  const labels = draft.domain.split('.');
  const firstLabel = labels[0];
  const template =
    labels.length === 2 && /^\d+$/.test(firstLabel)
      ? `${displayName} is a ${firstLabel.length}-digit .${labels[1]} domain name.`
      : `Explore ${displayName} for your next website or project.`;
  const description =
    starter === 'template' ? template : (starter?.description ?? '');
  const categories =
    starter && starter !== 'template' ? starter.categories : [];

  return {
    displayName,
    description: draft.description.trim()
      ? draft.description
      : live?.description.trim() ||
        portfolioListing?.description.trim() ||
        description,
    categories: draft.categories.length
      ? draft.categories
      : live?.categories.length
        ? live.categories
        : categories,
    sellerDisplayName: draft.sellerDisplayName.trim()
      ? draft.sellerDisplayName
      : live?.sellerDisplayName.trim() || portfolioName?.trim() || '',
  };
}
