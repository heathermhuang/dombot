const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export function newSessionExpiresAt(now: number): number {
  return now + SESSION_MAX_AGE_SECONDS * 1000;
}

const secure = (url: string) => new URL(url).protocol === 'https:';
const cookieName = (url: string) =>
  secure(url) ? '__Host-dd_session' : 'dd_session';
export const readSessionCookie = (request: Request) =>
  request.headers
    .get('cookie')
    ?.split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith(`${cookieName(request.url)}=`))
    ?.split('=')[1];
export const sessionCookie = (url: string, token: string) =>
  `${cookieName(url)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? SESSION_MAX_AGE_SECONDS : 0}${secure(url) ? '; Secure' : ''}`;
