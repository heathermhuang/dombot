/** The portion after the first dot of a portfolio name, with its stored case. */
export function domainSuffix(domain: string): string {
  const dot = domain.indexOf('.');
  return dot === -1 ? '' : domain.slice(dot + 1);
}

/** Lowercase suffix for lookups such as renewal estimates and the TLD filter. */
export function tldOf(domain: string): string {
  return domainSuffix(domain).toLowerCase();
}

/** Normalize a suffix supplied as its own field, for example ".CO.UK". */
export function normalizeTld(raw: string): string {
  return raw.trim().replace(/^\.+/, '').toLowerCase();
}

/** Legacy gTLDs whose registries run no premium program — every name renews
 *  at one uniform rate. Used to skip per-name quotes (one sample prices the
 *  whole TLD). Extend as more flat-priced TLDs are confirmed. */
export const UNIFORM_TLDS = ['com', 'net', 'org', 'info', 'biz'] as const;

export function isUniformTld(tld: string): boolean {
  return (UNIFORM_TLDS as readonly string[]).includes(tld.toLowerCase());
}
