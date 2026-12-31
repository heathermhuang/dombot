import { it, expect, vi, afterEach } from 'vitest';
import { generateKeyPair, exportPKCS8, jwtVerify } from 'jose';
import {
  deliveryPlatforms,
  directDelivery,
  available,
} from './mobile-delivery';
import { pushSchema } from './mobile-push';
afterEach(() => vi.unstubAllGlobals());
const phone = 'apns:' + 'ab'.repeat(32);
const android = 'fcm:abc:' + 'x'.repeat(140);

it('sends a production notification only to the Domains topic and verifies the provider signature', async () => {
  const { publicKey, privateKey } = await generateKeyPair('ES256', {
    extractable: true,
  });
  const env = {
    MOBILE_APNS: JSON.stringify({
      teamId: 'KAN26DP8R6',
      keyId: 'TEST000001',
      privateKey: await exportPKCS8(privateKey),
    }),
  } as HostedEnv;
  expect(deliveryPlatforms(env)).toEqual({ ios: true, android: false });
  expect(available(env, android)).toBe(false);
  expect(available(env, phone)).toBe(true);
  const send = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('https://api.push.apple.com/3/device/' + phone.slice(5));
    expect(init.redirect).toBe('manual');
    const headers = new Headers(init.headers);
    expect(headers.get('apns-topic')).toBe('domains.domains.mobile');
    expect(headers.get('apns-push-type')).toBe('alert');
    const signed = await jwtVerify(
      headers.get('authorization')!.slice(7),
      publicKey,
      { issuer: 'KAN26DP8R6', algorithms: ['ES256'] },
    );
    expect(signed.protectedHeader.kid).toBe('TEST000001');
    const body = JSON.parse(String(init.body));
    expect(body.aps.alert.title).toBe('Domains');
    expect(body.category).toBe('buyers');
    return new Response(null, { status: 200 });
  });
  vi.stubGlobal('fetch', send);
  expect(await directDelivery(env, phone, 'buyers')).toBe('accepted');
  send.mockResolvedValueOnce(
    Response.json({ reason: 'Unregistered' }, { status: 410 }),
  );
  expect(await directDelivery(env, phone, 'test')).toBe('invalid');
  send.mockResolvedValueOnce(new Response(null, { status: 429 }));
  expect(await directDelivery(env, phone, 'renewals')).toBe('limited');
  expect(await directDelivery(env, phone + '/invalid', 'buyers')).toBe(
    'failed',
  );
  expect(send).toHaveBeenCalledTimes(3);
});
it('uses a messaging-only Google grant restricted to the Domains project and package', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256', {
    extractable: true,
  });
  const client_email = 'domains-push@domains-mobile.iam.gserviceaccount.com';
  const settings = {
    project_id: 'domains-mobile',
    client_email,
    private_key: await exportPKCS8(privateKey),
  };
  const env = { MOBILE_FCM: JSON.stringify(settings) } as HostedEnv;
  expect(deliveryPlatforms(env)).toEqual({ ios: false, android: true });
  expect(
    available(
      {
        ...env,
        MOBILE_FCM: JSON.stringify({ ...settings, project_id: 'other' }),
      },
      android,
    ),
  ).toBe(false);
  const send = vi.fn(async (url: string, init: RequestInit) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      const token = await jwtVerify(
        (init.body as URLSearchParams).get('assertion')!,
        publicKey,
        { issuer: client_email, audience: url, algorithms: ['RS256'] },
      );
      expect(token.payload.scope).toBe(
        'https://www.googleapis.com/auth/firebase.messaging',
      );
      return Response.json({ access_token: 'mock-only', expires_in: 3600 });
    }
    expect(url).toBe(
      'https://fcm.googleapis.com/v1/projects/domains-mobile/messages:send',
    );
    expect(init.redirect).toBe('manual');
    const { message } = JSON.parse(String(init.body));
    expect(message.token).toBe(android.slice(4));
    expect(message.android.restricted_package_name).toBe(
      'domains.domains.mobile',
    );
    expect(message.android.notification.channel_id).toBe('domains');
    expect(message.data.category).toBe('test');
    return Response.json({ name: 'projects/domains-mobile/messages/1' });
  });
  vi.stubGlobal('fetch', send);
  expect(await directDelivery(env, android, 'test')).toBe('accepted');
  send.mockResolvedValueOnce(
    Response.json(
      { error: { details: [{ errorCode: 'UNREGISTERED' }] } },
      { status: 404 },
    ),
  );
  expect(await directDelivery(env, android, 'test')).toBe('invalid');
  expect(send).toHaveBeenCalledTimes(3);
});
it('rejects malformed provider identifiers or other app credentials', () => {
  const preferences = {
    buyers: true,
    renewals: true,
    quiet: false,
    zone: 'UTC',
  };
  for (const token of [android, phone])
    expect(
      pushSchema.safeParse({ action: 'push', preferences, token }).success,
    ).toBe(true);
  for (const token of ['apns:short', 'fcm:../../bad', 'apns:' + phone])
    expect(
      pushSchema.safeParse({ action: 'push', preferences, token }).success,
    ).toBe(false);
  expect(
    deliveryPlatforms({ MOBILE_APNS: '{}', MOBILE_FCM: 'broken' } as HostedEnv),
  ).toEqual({ ios: false, android: false });
});
