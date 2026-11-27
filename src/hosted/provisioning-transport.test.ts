import { expect, it, vi } from 'vitest';
import {
  sendProvisioningRequest,
  unwrapProvisioningResult,
} from './provisioning-transport';

it('retains the account, request body and media type with one bearer credential and deadline', async () => {
  const transport = vi.fn<typeof fetch>();
  const response = new Response(null, { status: 204 });
  transport.mockResolvedValueOnce(response);
  const oldSignal = new AbortController().signal;
  const result = await sendProvisioningRequest(
    {
      CF_ACCOUNT_ID: 'fixture-account',
      CF_PROVISIONING_TOKEN: 'fixture-token',
    },
    transport,
    '/d1/database/example/query',
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'fixture-ignored',
      },
      body: '{"sql":"SELECT 1"}',
      signal: oldSignal,
    },
  );
  expect(result).toBe(response);
  const [url, init] = transport.mock.calls[0];
  expect(url).toBe(
    'https://api.cloudflare.com/client/v4/accounts/fixture-account/d1/database/example/query',
  );
  expect(init?.method).toBe('POST');
  expect(init?.body).toBe('{"sql":"SELECT 1"}');
  expect(new Headers(init?.headers).get('content-type')).toBe(
    'application/json',
  );
  expect(new Headers(init?.headers).get('authorization')).toBe(
    'Bearer fixture-token',
  );
  expect(init?.signal).toBeInstanceOf(AbortSignal);
  expect(init?.signal).not.toBe(oldSignal);
});

it('unwraps a successful response and uses the workflow failure message on rejection', async () => {
  expect(
    await unwrapProvisioningResult(
      Response.json({ success: true, result: { fixture: true } }),
      'fixture-failure',
    ),
  ).toEqual({ fixture: true });
  await expect(
    unwrapProvisioningResult(
      Response.json({ success: false }),
      'fixture-failure',
    ),
  ).rejects.toThrow('fixture-failure');
});
