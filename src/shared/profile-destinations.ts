import {
  isOwnerSite,
  legacyPresentation,
  type AnyPublished,
  type DomainPresentation,
  type OwnerSiteDraft,
} from './owner-site';

export function profileDestinations(
  site: Pick<
    OwnerSiteDraft,
    'catalogue' | 'collections' | 'projects' | 'homepage'
  >,
) {
  return [
    {
      key: 'catalogue',
      label: 'Catalogue',
      visible: site.catalogue.enabled,
      ids: site.catalogue.domainIds,
    },
    ...site.collections.map((c) => ({
      key: 'collection:' + c.id,
      label: c.title || 'Untitled collection',
      visible: site.homepage.collectionIds.includes(c.id),
      ids: c.domainIds,
    })),
    ...site.projects.map((p) => ({
      key: 'project:' + p.id,
      label: p.title || 'Untitled project',
      visible: site.homepage.projectIds.includes(p.id),
      ids: p.domainIds,
    })),
  ];
}

export function profileRecord(domain: string): DomainPresentation {
  return {
    id: 'domain-' + crypto.randomUUID(),
    domain,
    ownership: 'current',
    availability: 'not-for-sale',
    askingPrice: null,
    currency: 'USD',
    description: '',
  };
}

/** Seed a new private record from what buyers can already see. Existing edits take precedence. */
export function draftWithProfileRecord(
  site: OwnerSiteDraft,
  domain: string,
  live: AnyPublished | null,
): OwnerSiteDraft {
  if (site.domainPresentations.some((p) => p.domain === domain)) return site;
  let record = profileRecord(domain);
  let links = site.version === 3 ? site.salesLinks : [];
  if (live && isOwnerSite(live)) {
    const previous = live.domainPresentations.find((p) => p.domain === domain);
    if (previous) {
      record = { ...previous, id: record.id };
      if (site.version === 3 && live.version === 3) {
        const link = live.salesLinks.find(
          (l) => l.presentationId === previous.id,
        );
        if (link)
          links = [
            ...links,
            {
              presentationId: record.id,
              listingId: link.listingId,
              expectedPublishedRevision: link.publishedRevision,
            },
          ];
      }
    }
  } else if (live) {
    const listing = live.listings.find((l) => l.domain === domain);
    if (listing) record = legacyPresentation(listing, record.id);
  }
  const domainPresentations = [...site.domainPresentations, record];
  return site.version === 3
    ? { ...site, domainPresentations, salesLinks: links }
    : { ...site, domainPresentations };
}

/** Changing a profile destination never edits its standalone sales page or shop. */
export function changeMembership(
  site: OwnerSiteDraft,
  key: string,
  domain: string,
  live: AnyPublished | null = null,
) {
  const destinations = profileDestinations(site);
  const destination = destinations.find((place) => place.key === key);
  if (!destination) return site;
  const prepared = draftWithProfileRecord(site, domain, live);
  const record = prepared.domainPresentations.find((p) => p.domain === domain)!;
  const removing = destination.ids.includes(record.id);
  const ids = removing
    ? destination.ids.filter((id) => id !== record.id)
    : [...destination.ids, record.id];
  return withDestinationMembers(prepared, key, ids);
}

export function setDestinationVisible(
  site: OwnerSiteDraft,
  key: string,
  visible: boolean,
): OwnerSiteDraft {
  const place = profileDestinations(site).find((p) => p.key === key);
  if (!place || place.visible === visible) return site;
  const next = { ...site };
  if (key === 'catalogue')
    next.catalogue = { ...site.catalogue, enabled: visible };
  else {
    const collection = key.startsWith('collection:');
    const group = collection ? 'collectionIds' : 'projectIds';
    const id = key.slice(key.indexOf(':') + 1);
    next.homepage = {
      ...site.homepage,
      [group]: visible
        ? [...site.homepage[group], id]
        : site.homepage[group].filter((other) => other !== id),
    };
  }
  return next;
}

export function withDestinationMembers(
  site: OwnerSiteDraft,
  key: string,
  ids: string[],
): OwnerSiteDraft {
  if (key === 'catalogue')
    return { ...site, catalogue: { ...site.catalogue, domainIds: ids } };
  else if (key.startsWith('collection:'))
    return {
      ...site,
      collections: site.collections.map((c) =>
        key === 'collection:' + c.id ? { ...c, domainIds: ids } : c,
      ),
    };
  else
    return {
      ...site,
      projects: site.projects.map((p) =>
        key === 'project:' + p.id ? { ...p, domainIds: ids } : p,
      ),
    };
}
