// Dynadot's RESTful v2 API answers failures with a real HTTP status and an
// envelope, `{"code":404,"message":"Not Found","error":{"description":"Can
// not find the domanio.com."}}` (observed 2026-11-04). `code` here is
// DomBot's own, from the status.

import {
  isTransientMarketStatus,
  marketHttpErrorCode,
  type MarketHttpErrorCode,
  type MarketTransportFailure,
} from '../request-transport';

export type DynadotErrorCode =
  | MarketHttpErrorCode
  | MarketTransportFailure
  /** The name's own (transfer) lock is on. */
  | 'DOMAIN_LOCKED'
  /** The Dynadot account lock is on. */
  | 'ACCOUNT_LOCKED'
  | 'BAD_RESPONSE';

/**
 * Any failed Dynadot call. `status` is the HTTP status, 0 when there was no
 * response. The key travels only in the Authorization header and the secret
 * only signs, so neither can reach a message.
 */
export class DynadotError extends Error {
  readonly code: DynadotErrorCode;
  readonly status: number;

  constructor(code: DynadotErrorCode, message: string, status: number) {
    super(message);
    this.name = 'DynadotError';
    this.code = code;
    this.status = status;
  }

  /** Worth retrying a read: rate-limited, a server error, or no response. */
  get retryable(): boolean {
    return this.code === 'RATE_LIMITED' || isTransientMarketStatus(this.status);
  }
}

/**
 * Which lock a refusal is about: "Domain is locked. Please unlock domain
 * first." (409) or "Please unlock your account firstly." (400), observed.
 */
export function lockCode(
  message: string,
): 'DOMAIN_LOCKED' | 'ACCOUNT_LOCKED' | null {
  if (/unlock your account|account is locked/i.test(message)) {
    return 'ACCOUNT_LOCKED';
  }
  if (/domain is locked|unlock domain/i.test(message)) return 'DOMAIN_LOCKED';
  return null;
}

/** DomBot's code for a status Dynadot answered with. */
export function codeForStatus(status: number): DynadotErrorCode {
  if (status === 403) return 'AUTH';
  return marketHttpErrorCode(status);
}
