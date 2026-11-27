import { toAscii } from '../../shared/domain-name';
import type { Domain, RegistrationLookup } from '../../shared/ipc';
import { registrationObservationOf } from '../../shared/registration-observation';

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
  const observation = registrationObservationOf(lookup);
  return {
    ...domain,
    registrationPending: false,
    unregistered: !observation.registered,
    registrationRegistrar: observation.registrar ?? undefined,
    registrationRegistrarDetail: observation.registered
      ? registrarDetail(lookup)
      : undefined,
    registrationRegistrarId: observation.registered
      ? (lookup.mappedRegistrar ?? undefined)
      : undefined,
    createdDate: observation.createdDate,
    expirationDate: observation.expirationDate,
  };
}
