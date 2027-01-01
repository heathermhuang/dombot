import { homeCounts } from './portfolio';
import { savedSummary } from './reminder-plan';
import { scheduleLocal } from './local-alerts';
import * as Store from 'expo-secure-store';
import * as Browser from 'expo-web-browser';
import * as Crypto from 'expo-crypto';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import {
  choicesForPhone,
  permissionState,
  preferenceKey,
  enrollAlerts,
  type AlertStatus,
} from './alert-preferences';
import type { Preferences, Portfolio, Answer, Criteria } from './portfolio';

const localOrigin = process.env.EXPO_PUBLIC_DOMAINS_LOCAL_ORIGIN;
export const origin =
  __DEV__ && localOrigin && /^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(localOrigin)
    ? localOrigin
    : 'https://domains.domains';
const callback = 'domains.domains.mobile://complete';
const base = origin + '/mobile/v1';
const summaryKey = 'domains-overview';
export async function readSummary(token: string) {
  const raw = await Store.getItemAsync(summaryKey, options);
  if (!raw) return null;
  const value = JSON.parse(raw);
  if (
    value?.session !==
    (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, token))
  )
    return null;
  return savedSummary(raw);
}
export async function cacheSummary(token: string, p: Portfolio) {
  const session = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    token,
  );
  if (!p.sessionExpires || p.incomplete || (await getToken()) !== token) return;
  await Store.setItemAsync(
    summaryKey,
    JSON.stringify({
      session,
      total: p.rows.length,
      ...(!p.publicSalesIncomplete && { counts: homeCounts(p.rows) }),
      at: Date.now(),
      expires: p.sessionExpires,
    }),
    options,
  );
}
const options = { keychainAccessible: Store.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export const getToken = () => Store.getItemAsync('domains-session', options);
export const getGrant = () => Store.getItemAsync('domains-ask', options);
export const forgetGrant = () => Store.deleteItemAsync('domains-ask', options);
export const zone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}
async function post<T>(url: string, body: unknown, token?: string): Promise<T> {
  const controller = new AbortController();
  const setup =
    typeof body === 'object' &&
    body !== null &&
    'action' in body &&
    ['addDomains', 'connectRegistrar'].includes(String(body.action));
  const timer = setTimeout(() => controller.abort(), setup ? 120000 : 30000);
  try {
    const result = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    const data = await result.json().catch(() => null);
    if (!result.ok || !data)
      throw new ApiError(
        data?.error_description ||
          data?.error ||
          'Service unavailable. Try again later.',
        result.status,
        typeof data?.code === 'string' ? data.code : undefined,
      );
    return data;
  } finally {
    clearTimeout(timer);
  }
}
export const request = <T>(token: string, body: unknown) =>
  post<T>(base + '/request', body, token);
const random = () =>
  Array.from(Crypto.getRandomBytes(32), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('');
async function authorize(
  url: string,
  params: Record<string, string>,
  mcp = false,
  renew = false,
) {
  const verifier = random(),
    state = random();
  const digest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    verifier,
    { encoding: Crypto.CryptoEncoding.BASE64 },
  );
  const challenge = digest
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  const query = new URLSearchParams({
    ...params,
    ...(mcp
      ? { code_challenge: challenge, code_challenge_method: 'S256' }
      : { challenge }),
    state,
  });
  const result = await Browser.openAuthSessionAsync(
    renew
      ? origin +
          '/account/reauth?next=' +
          encodeURIComponent('/mobile/v1/authorize?' + query.toString())
      : url + '?' + query.toString(),
    callback,
  );
  if (result.type !== 'success') throw Error('Connection cancelled.');
  const redirect = new URL(result.url);
  if (
    redirect.searchParams.get('cancel') === '1' &&
    redirect.searchParams.get('state') === state
  )
    throw Error('Connection cancelled.');
  const code = redirect.searchParams.get('code');
  if (
    result.url.split('?')[0] !== callback ||
    redirect.searchParams.get('state') !== state ||
    !code ||
    !/^[a-f0-9]{64}$/.test(code)
  )
    throw Error('Sign-in expired. Please try again.');
  return { code, verifier };
}
export async function signIn(renew = false) {
  const proof = await authorize(base + '/authorize', {}, false, renew);
  const { token } = await post<{ token: string }>(base + '/exchange', proof);
  await forgetGrant();
  await Store.setItemAsync('domains-session', token, options);
  return token;
}
export async function connectAsk() {
  const redirect_uri = base + '/mcp-return',
    resource = origin + '/mcp';
  let client_id = await Store.getItemAsync('domains-client', options);
  if (!client_id) {
    const registered = await post<{ client_id: string }>(origin + '/register', {
      client_name: 'Domains · Ask',
      redirect_uris: [redirect_uri],
      token_endpoint_auth_method: 'none',
    });
    client_id = registered.client_id;
    await Store.setItemAsync('domains-client', client_id, options);
  }
  const { code, verifier } = await authorize(
    origin + '/authorize',
    {
      client_id,
      redirect_uri,
      resource,
      response_type: 'code',
      scope: 'portfolio:read',
    },
    true,
  );
  const result = await post<{ scope: string; access_token: string }>(
    origin + '/token',
    {
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id,
      redirect_uri,
      resource,
    },
  );
  if (result.scope !== 'portfolio:read')
    throw Error('Read-only access required.');
  await Store.setItemAsync('domains-ask', result.access_token, options);
}
export async function ask(
  token: string,
  question: string,
  previous?: Criteria,
  offset?: number,
) {
  const grant = await getGrant();
  if (!grant) throw new ApiError('Connect Ask to your portfolio.', 403);
  return request<Answer>(token, {
    action: 'ask',
    grant,
    question,
    chat: { previous, offset },
  });
}
export async function clearSession() {
  await Promise.all([
    scheduleLocal().catch(() => undefined),
    Store.deleteItemAsync(summaryKey, options).catch(() => undefined),
    Store.deleteItemAsync('domains-session', options),
    forgetGrant(),
    Store.deleteItemAsync('domains-lock', options),
  ]);
}
export async function logout(token: string) {
  const grant = await getGrant(),
    client_id = await Store.getItemAsync('domains-client', options);
  if (grant && client_id)
    await fetch(origin + '/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({ token: grant, client_id }),
    }).catch(() => null);
  try {
    await request(token, { action: 'logout' });
  } finally {
    await clearSession();
  }
}
export function remoteAvailable(ready?: { ios: boolean; android: boolean }) {
  return (
    !!ready &&
    ((Platform.OS === 'ios' && ready.ios) ||
      (Platform.OS === 'android' &&
        ready.android &&
        Constants.expoConfig?.extra?.androidPushConfigured === true))
  );
}
const permissionKey = 'domains-notifications-asked';
let prompted = false;
async function nativeToken() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const device = await Promise.race([
      Notifications.getDevicePushTokenAsync(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(Error('Notification registration timed out.')),
          12000,
        );
      }),
    ]);
    if (!device.data || device.type !== Platform.OS)
      throw Error('Unable to register this phone. Try again later.');
    return (device.type === 'ios' ? 'apns:' : 'fcm:') + device.data;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// The device grant disappears on logout. Keep only choices on this phone,
// scoped to the same workspace. Never persist the native push token here.
export async function syncAlerts(
  session: string,
  profile: Portfolio,
  current: () => boolean,
  optionsForRun: {
    manual?: Preferences;
    refreshToken?: boolean;
    replacement?: string;
  } = {},
): Promise<{ status: AlertStatus; preferences: Preferences }> {
  const remote = remoteAvailable(profile.pushPlatforms);
  const key = preferenceKey(profile.workspace);
  const manual = optionsForRun.manual;
  const previous =
    manual || profile.preferences
      ? null
      : await Store.getItemAsync(key, options);
  const preferences = choicesForPhone(
    manual ?? profile.preferences,
    previous,
    zone(),
  );
  const remember = async (p: Preferences) => {
    const { renewals, buyers, quiet } = p;
    await Store.setItemAsync(
      key,
      JSON.stringify({ renewals, buyers, quiet }),
      options,
    );
  };
  if (profile.preferences && !manual && current())
    await remember(profile.preferences);
  const status = await enrollAlerts({
    preferences,
    remote,
    enrolled: !!profile.pushEnrolled,
    saved: profile.preferences,
    current,
    manual: !!manual,
    refreshToken: !!optionsForRun.refreshToken,
    async permission() {
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('domains', {
          name: 'Portfolio alerts',
          importance: Notifications.AndroidImportance.HIGH,
        });
      }
      const result = await Notifications.getPermissionsAsync();
      const android = Platform.OS === 'android';
      if (result.granted) return 'granted';
      const asked =
        prompted ||
        !!profile.pushEnrolled ||
        (android &&
          (await Store.getItemAsync(permissionKey, options)) === 'yes');
      return permissionState(result, android, asked, !!manual);
    },
    async prompt() {
      const permission = await Notifications.requestPermissionsAsync();
      prompted = true;
      if (Platform.OS === 'android')
        await Store.setItemAsync(permissionKey, 'yes', options);
      return permission.granted;
    },
    deviceToken: async () => optionsForRun.replacement ?? nativeToken(),
    async save(p, token) {
      await request(session, {
        action: 'push',
        preferences: p,
        token,
        ...(!remote ? { localOnly: true } : {}),
      });
      if (current()) await remember(p);
    },
  });
  return { status, preferences };
}

export async function approveDomainChange(approval: {
  id: string;
  path: string;
}) {
  if (
    !/^[a-f0-9]{64}$/.test(approval.id) ||
    approval.path !== '/mobile/v1/confirm/' + approval.id
  )
    throw Error('Invalid approval. Review the change again.');
  const result = await Browser.openAuthSessionAsync(
    origin + approval.path,
    callback,
  );
  if (result.type !== 'success') throw Error('Change cancelled.');
  const url = new URL(result.url);
  if (
    result.url.split('?')[0] !== callback ||
    url.searchParams.get('approved') !== approval.id
  )
    throw Error('Approval could not be confirmed. Review the change again.');
}
