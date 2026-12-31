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

/** Append to the verified session INSERT in the same batch. Only an existing,
 * unexpired phone grant may follow its owner. Never change its expiry, token
 * or permissions. Logout and security revocations still cascade normally. */
export function finishReauthentication(
  env: HostedEnv,
  previous: string,
  replacement: string,
  now: number,
) {
  const db = env.CONTROL_DB;
  const steps: D1PreparedStatement[] = [];
  if (env.MOBILE_ENABLED === 'true')
    steps.push(
      db
        .prepare(
          `UPDATE mobile_devices SET session_hash=?2
 WHERE session_hash=?1 AND token_hash IS NOT NULL AND expires>?3
 AND EXISTS(SELECT 1 FROM sessions a JOIN sessions b ON b.user_id=a.user_id
 JOIN users u ON u.id=a.user_id JOIN workspaces w ON w.id=u.workspace_id
 WHERE a.token_hash=?1 AND b.token_hash=?2 AND a.expires_at>?3 AND b.expires_at>?3
 AND w.enabled=1 AND b.authenticated_at=?3)`,
        )
        .bind(previous, replacement, now),
    );
  steps.push(
    db
      .prepare(
        'DELETE FROM sessions WHERE token_hash=?1 AND EXISTS(SELECT 1 FROM sessions newer WHERE newer.token_hash=?2 AND newer.user_id=sessions.user_id)',
      )
      .bind(previous, replacement),
  );
  return steps;
}
