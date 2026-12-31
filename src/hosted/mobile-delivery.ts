import { importPKCS8, SignJWT } from 'jose';
import { z } from 'zod';

const appId = 'domains.domains.mobile';
const project = 'domains-mobile';
const oauth = 'https://oauth2.googleapis.com/token';
const scope = 'https://www.googleapis.com/auth/firebase.messaging';
const appleConfig = z.object({
  keyId: z.string().regex(/^[A-Z0-9]{10}$/),
  teamId: z.literal('KAN26DP8R6'),
  privateKey: z.string().min(100),
});
const googleConfig = z.object({
  project_id: z.literal(project),
  client_email: z
    .string()
    .regex(/^domains-push@domains-mobile\.iam\.gserviceaccount\.com$/),
  private_key: z.string().min(100),
});
export const appleToken = /^apns:[a-fA-F0-9]{64,200}$/;
export const googleToken = /^fcm:[a-zA-Z0-9_:-]{32,4096}$/;
export type AlertKind = 'buyers' | 'renewals' | 'test';
export const textFor = (kind: AlertKind) =>
  kind === 'buyers'
    ? 'You have new buyer activity.'
    : kind === 'renewals'
      ? 'Review your upcoming renewals.'
      : 'Notifications work on this phone.';

function parse<T>(schema: z.ZodType<T>, value?: string): T | undefined {
  if (!value) return;
  try {
    return schema.parse(JSON.parse(value));
  } catch {
    return;
  }
}
export function deliveryPlatforms(env: HostedEnv) {
  return {
    ios: !!parse(appleConfig, env.MOBILE_APNS),
    android: !!parse(googleConfig, env.MOBILE_FCM),
  };
}
export function available(env: HostedEnv, token: string | null) {
  if (!token) return false;
  if (appleToken.test(token)) return deliveryPlatforms(env).ios;
  if (googleToken.test(token)) return deliveryPlatforms(env).android;
  return (
    !!env.MOBILE_EXPO_ACCESS_TOKEN && /^(Expo|Exponent)PushToken\[/.test(token)
  );
}

// Access tokens never leave the sending Worker except for their fixed provider.
// Cache separately by credential and refresh before expiry.
type Cached = { config: string; until: number; value: string };
let apple: Cached | undefined, google: Cached | undefined;
async function appleAuthorization(config: string) {
  const now = Date.now();
  if (apple?.config === config && apple.until > now) return apple.value;
  const key = parse(appleConfig, config);
  if (!key) throw Error('Apple push unavailable');
  const signer = await importPKCS8(key.privateKey, 'ES256');
  const value = await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: key.keyId })
    .setIssuer(key.teamId)
    .setIssuedAt(Math.floor(now / 1000))
    .sign(signer);
  apple = { config, until: now + 45 * 60000, value };
  return value;
}
async function googleAuthorization(config: string) {
  const now = Date.now();
  if (google?.config === config && google.until > now) return google.value;
  const key = parse(googleConfig, config);
  if (!key) throw Error('Android push unavailable');
  const signer = await importPKCS8(key.private_key, 'RS256');
  const assertion = await new SignJWT({ scope })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(key.client_email)
    .setAudience(oauth)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(signer);
  // workerd supports manual and follow. Keep credentials at the original
  // endpoint and reject all redirects through the response status checks.
  const r = await fetch(oauth, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!r.ok) {
    await r.body?.cancel();
    throw Error('Android authorization unavailable');
  }
  const data = z
    .object({
      access_token: z.string().min(1),
      expires_in: z.number().positive(),
    })
    .parse(await r.json());
  google = {
    config,
    until: now + Math.min(3300, data.expires_in - 120) * 1000,
    value: data.access_token,
  };
  return google.value;
}

export type Outcome = 'accepted' | 'invalid' | 'limited' | 'failed';
export async function directDelivery(
  env: HostedEnv,
  token: string,
  category: AlertKind,
): Promise<Outcome> {
  const title = 'Domains',
    body = textFor(category);
  const params = {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
  } as const;
  if (appleToken.test(token) && env.MOBILE_APNS) {
    const auth = await appleAuthorization(env.MOBILE_APNS);
    const r = await fetch(
      'https://api.push.apple.com/3/device/' + token.slice(5),
      {
        ...params,
        headers: {
          authorization: 'bearer ' + auth,
          'apns-topic': appId,
          'apns-push-type': 'alert',
          'apns-priority': '10',
          'apns-expiration': String(Math.floor(Date.now() / 1000) + 3600),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          aps: { alert: { title, body }, sound: 'default' },
          category,
          body: { category },
        }),
      },
    );
    if (r.status === 200) {
      await r.body?.cancel();
      return 'accepted';
    }
    const error = await r.json<{ reason?: string }>().catch(() => null);
    if (
      r.status === 410 ||
      error?.reason === 'BadDeviceToken' ||
      error?.reason === 'DeviceTokenNotForTopic'
    )
      return 'invalid';
    if (error?.reason === 'ExpiredProviderToken') apple = undefined;
    return r.status === 429 ? 'limited' : 'failed';
  }
  if (googleToken.test(token) && env.MOBILE_FCM) {
    const auth = await googleAuthorization(env.MOBILE_FCM);
    const r = await fetch(
      'https://fcm.googleapis.com/v1/projects/' + project + '/messages:send',
      {
        ...params,
        headers: {
          Authorization: 'Bearer ' + auth,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token: token.slice(4),
            notification: { title, body },
            data: { category, body: JSON.stringify({ category }) },
            android: {
              priority: 'high',
              ttl: '3600s',
              restricted_package_name: appId,
              notification: { channel_id: 'domains', sound: 'default' },
            },
          },
        }),
      },
    );
    const result = await r
      .json<{ name?: string; error?: { details?: { errorCode?: string }[] } }>()
      .catch(() => null);
    if (r.ok && result?.name?.startsWith('projects/' + project + '/messages/'))
      return 'accepted';
    if (result?.error?.details?.some((d) => d.errorCode === 'UNREGISTERED'))
      return 'invalid';
    if (r.status === 401) google = undefined;
    return r.status === 429 ? 'limited' : 'failed';
  }
  return 'failed';
}
