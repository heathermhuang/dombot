import { createRegistrar } from '@aoxborrow/registrar-client';
import { expect, it, vi } from 'vitest';
import { cappedRenewalFetch } from './capped-renewal';

it.each([
  ['14.99', 1],
  ['15.00', 1],
  ['15.01', 0],
] as const)(
  'guards the pinned SDK purchase at USD %s against a 1500 cent ceiling',
  async (renewal, count) => {
    const posted = vi.fn();
    const send: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/pricing/get'))
        return Response.json({
          status: 'SUCCESS',
          pricing: { com: { renewal } },
        });
      if (!path.endsWith('/domain/renew/fixture.com'))
        throw Error('Unexpected request');
      posted(JSON.parse(String(init?.body)).cost);
      return Response.json({ status: 'SUCCESS' });
    };
    const registrar = createRegistrar(
      'porkbun',
      { apiKey: 'fixture', secretApiKey: 'fixture' },
      {
        fetch: async () => {
          throw Error('Unscoped transport');
        },
      },
    );
    const operation = registrar.renewDomain('fixture.com', 1, {
      fetch: cappedRenewalFetch(send, 'fixture.com', 1500),
      retries: 0,
    });
    if (count) expect((await operation).success).toBe(true);
    else await operation.catch(() => null);
    expect(posted).toHaveBeenCalledTimes(count);
    if (count)
      expect(posted).toHaveBeenCalledWith(Math.round(Number(renewal) * 100));
  },
);

it.each(['pricing/get', 'domain/renew/fixture.com'])(
  'stops a redirect from %s without following it',
  async (path) => {
    const send = vi.fn<typeof fetch>(
      async () =>
        new Response(null, {
          status: 307,
          headers: { Location: 'https://elsewhere.invalid/' },
        }),
    );
    const guarded = cappedRenewalFetch(send, 'fixture.com', 1500);
    await expect(
      guarded('https://api.porkbun.com/api/json/v3/' + path, {
        method: 'POST',
        body: JSON.stringify({ cost: 1499 }),
      }),
    ).rejects.toThrow(/redirect/i);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]?.redirect).toBe('manual');
  },
);
