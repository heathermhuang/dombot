import type {
  Domain as ProviderDomain,
  RegistrarName,
} from '@aoxborrow/registrar-client';

/** Where a Domain row comes from (see `Domain.source`). */
export type DomainSource = 'registrar' | 'imported';

export type Domain = ProviderDomain & {
  /** Read-only connector observation; never an API registrar action target. */
  parkio?: {
    sourceId: string;
    label: string;
    lastSuccessfulCheckAt: number | null;
    missingSince: number | null;
    connection: 'connected' | 'reconnect_required' | 'disconnected';
    paused: boolean;
    error: string | null;
    nextCheckAt: number | null;
  };
  /** Read-only qualification of a legacy cached date; never a registrar status. */
  renewalDateIssue?: 'gandi-updated-at-v1';
  /** Ephemeral marketplace-only table projection; not a saved holding or control proof. */
  marketObservation?: boolean;
  /** An invalid registrar creation date was suppressed; expiry is unaffected. */
  createdDateIssue?: 'invalid' | 'future' | 'after-expiration';
  /** Verified registry evidence for the creation date, independent of registrar dates. */
  createdDateSource?: { kind: 'registry-rdap'; url: string; checkedAt: string };
  accountId?: string;
  accountLabel?: string;
  /**
   * Set on a row DomBot kept after the name left your accounts (Archive). It
   * is not at the registrar, so registrar actions do not apply.
   */
  departed?: boolean;
  /**
   * Public registration lookup is still in flight. History shows a skeleton
   * for registrar, created, and expires until it lands.
   */
  registrationPending?: boolean;
  /** RDAP says nobody holds the name. Those three cells are a dash. */
  unregistered?: boolean;
  /**
   * Current registrar from RDAP, which may not be an account of yours. The
   * mapped name ("Name.com"), else what RDAP or IANA calls it.
   */
  registrationRegistrar?: string;
  /** RDAP's own name and IANA ID for that registrar, for a tooltip. */
  registrationRegistrarDetail?: string;
  /** The built-in registrar that registrar maps to, for its logo. */
  registrationRegistrarId?: RegistrarName;
  /**
   * Where the row comes from. `registrar`: an account's sync. A name in
   * Archive is one too: `departed` says no account reports it any more, and
   * its registrar is the last one it was seen at (empty when unknown).
   * `imported`: a name you added that no connected account reports
   * (`imported-domains`); registrar actions don't apply, and its registrar
   * fields are yours to edit.
   */
  source: DomainSource;
  /** An imported name's registrar as you typed it, when DomBot doesn't know it. */
  importedRegistrarLabel?: string;
  /** An imported name whose auto-renew you haven't set (`autoRenew` reads false). */
  autoRenewUnknown?: boolean;
};
