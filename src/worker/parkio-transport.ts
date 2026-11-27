import {
  parkioCookieHeader,
  rotateParkioCookies,
} from '../shared/parkio-cookies';
import {
  ParkioError,
  readParkioResponseText,
  parkioCredentialSchema,
  parseParkioExport,
  type ParkioCredential,
  type ParkioRecord,
} from '../shared/parkio';
import {
  parkioAccountUrl,
  parkioExportUrl,
  parseParkioAccount,
} from '../shared/parkio-account';
export {
  parkioCookieHeader,
  rotateParkioCookies,
} from '../shared/parkio-cookies';
export type ParkioReadResult = {
  credential: ParkioCredential | null;
  accountIdentityVerified?: boolean;
  records?: ParkioRecord[];
  error?: string;
};
/** At most two fixed GETs. Rotation is returned even when CSV validation fails. */
export async function readParkio(
  saved: ParkioCredential,
  request: typeof fetch = fetch,
  now: number | (() => number) = Date.now,
): Promise<ParkioReadResult> {
  let credential = parkioCredentialSchema.parse(structuredClone(saved));
  let accountIdentityVerified = false;
  const clock = typeof now === 'number' ? () => now : now;
  const get = async (url: string, kind: 'html' | 'csv') => {
    const at = clock();
    const cookie = parkioCookieHeader(credential.cookies, url, at);
    if (!cookie.split('; ').some((v) => v.startsWith('parkio_user_signin=')))
      throw new ParkioError('sign_in_required');
    if (
      !credential.cookies.some(
        (c) =>
          c.name === 'parkio_user_signin' &&
          (c.expires === undefined || c.expires <= 0 || c.expires * 1000 > at),
      ) ||
      credential.expiresAt <= at
    )
      throw new ParkioError('sign_in_required');
    const response = await request(url, {
      method: 'GET',
      headers: {
        Cookie: cookie,
        Accept: kind === 'html' ? 'text/html' : 'text/csv',
      },
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    try {
      credential = {
        ...credential,
        cookies: rotateParkioCookies(
          credential.cookies,
          response.headers.getSetCookie(),
          clock(),
        ),
      };
    } catch {
      await response.body?.cancel();
      throw new ParkioError('cookie_contract_required');
    }
    if (response.status === 429) {
      await response.body?.cancel();
      throw new ParkioError('rate_limited');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ParkioError(
        response.status >= 500 ? 'provider_unavailable' : 'sign_in_required',
      );
    }
    const html = /text\/html/i.test(response.headers.get('content-type') ?? '');
    if ((kind === 'html' && !html) || (kind === 'csv' && html)) {
      await response.body?.cancel();
      throw new ParkioError('sign_in_required');
    }
    return readParkioResponseText(response.body);
  };
  try {
    const accountUrl = parkioAccountUrl(credential.accountPath),
      exportUrl = parkioExportUrl(credential.exportPath);
    const account = await get(accountUrl, 'html');
    if (
      parseParkioAccount(account, credential.exportPath) !==
      credential.accountId
    )
      throw new ParkioError('account_mismatch');
    accountIdentityVerified = true;
    const records = parseParkioExport(await get(exportUrl, 'csv'), clock());
    if (
      !credential.cookies.some(
        (c) =>
          c.name === 'parkio_user_signin' &&
          (c.expires === undefined ||
            c.expires <= 0 ||
            c.expires * 1000 > clock()),
      )
    )
      throw new ParkioError('sign_in_required');
    if (credential.expiresAt <= clock())
      throw new ParkioError('sign_in_required');
    return { credential, records, accountIdentityVerified };
  } catch (error) {
    return {
      credential,
      accountIdentityVerified,
      error:
        error instanceof ParkioError ? error.code : 'session_outcome_unknown',
    };
  }
}
