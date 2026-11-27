import { toAscii } from '../../shared/domain-name';
import type { Domain, RegistrationLookup } from '../../shared/ipc';

function registrarDetail(lookup: RegistrationLookup): string | undefined {
  const parts = [
    lookup.registrar,
    lookup.registrarIanaId != null ? `IANA ${lookup.registrarIanaId}` : null,
    lookup.reseller ? `reseller ${lookup.reseller}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : undefined;
}

/** Keep historical rows and their registration observations separate. */
export function projectArchivedRegistration(
  domain: Domain,
  lookups: Readonly<Record<string, RegistrationLookup | null>>,
): Domain {
  if (!domain.departed) return domain;
  const lookup = lookups[toAscii(domain.domainName)];
  if (lookup === undefined) return { ...domain, registrationPending: true };
  if (lookup === null) return { ...domain, registrationPending: false };
  if (!lookup.registered) {
    return {
      ...domain,
      registrationPending: false,
      unregistered: true,
      registrationRegistrar: undefined,
      registrationRegistrarDetail: undefined,
      registrationRegistrarId: undefined,
      createdDate: null,
      expirationDate: null,
    };
  }
  return {
    ...domain,
    registrationPending: false,
    unregistered: false,
    registrationRegistrar:
      lookup.registrarLabel ?? lookup.registrar ?? undefined,
    registrationRegistrarDetail: registrarDetail(lookup),
    registrationRegistrarId: lookup.mappedRegistrar ?? undefined,
    createdDate: lookup.created ? new Date(lookup.created) : null,
    expirationDate: lookup.expires ? new Date(lookup.expires) : null,
  };
}
