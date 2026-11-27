import type { MarketWriteResult } from '../../../shared/markets';

/** A failed write with no saved listing to report. */
export function failedMarketWrite(
  name: string,
  code: string,
  message: string,
): MarketWriteResult {
  return {
    name,
    ok: false,
    pending: false,
    saved: null,
    adjusted: [],
    error: { code, message },
  };
}
