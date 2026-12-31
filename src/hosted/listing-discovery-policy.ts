/** Exact public qualification names excluded from all catalog discovery. */
export function noIndexListingDomains(config: string | undefined): string[] {
  return (
    config
      ?.split(',')
      .map((domain) => domain.trim().toLowerCase())
      .filter(Boolean) ?? []
  );
}
