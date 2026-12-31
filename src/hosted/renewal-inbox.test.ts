import { it, expect, vi } from 'vitest';
import { receiptTarget, receiveAccountEmail } from './renewal-inbox';
import { verifyGatewayRequest } from '../shared/gateway-proof';
const id = '12345678-1234-4234-8234-123456789abc',
  token = 'ab'.repeat(12);
const to = 'reply+r' + id.replaceAll('-', '') + token + '@replies.example',
  base = 'reply@replies.example';
it('distinguishes private renewal aliases from sales replies and unrelated hosts', () => {
  expect(receiptTarget(to, base)).toEqual({ id, token });
  expect(receiptTarget(to + '.invalid', base)).toBeNull();
  expect(
    receiptTarget(
      'reply+12345678.' + 'a'.repeat(48) + '@replies.example',
      base,
    ),
  ).toBeNull();
});
it('stages only parsed line items through a signed tenant request', async () => {
  const key = 'synthetic-key-for-receipts'.repeat(2);
  const raw =
    'From: sender@example.org\r\nTo: ' +
    to +
    '\r\nSubject: Renewal\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Confidential note</p><p>renewal, example.invalid, 1, USD, 18.95</p>';
  const send = vi.fn(async (req: Request) => {
    expect((await verifyGatewayRequest(key, id, req))?.owner).toBe('test');
    expect(new URL(req.url).pathname).toBe('/api/renewalEvidence');
    const data = await req.text();
    expect(data).not.toContain('Confidential');
    expect(JSON.parse(data).args[0]).toMatchObject({
      action: 'receive',
      token,
      rows: [{ name: 'example.invalid', record: { amount: 18.95 } }],
    });
    return Response.json({ result: {} });
  });
  const reject = vi.fn();
  const env = {
    SALES_RELAY_ENABLED: 'true',
    SALES_RELAY_ADDRESS: base,
    WORKSPACES: JSON.stringify([{ id, binding: 'WORKSPACE_0', label: 'test' }]),
    GATEWAY_KEYS: JSON.stringify({ [id]: key }),
    WORKSPACE_0: { fetch: send },
    CONTROL_DB: {
      prepare: () => ({
        bind: () => ({ first: async () => ({ id: 'test', count: 1 }) }),
      }),
    },
  } as unknown as HostedEnv;
  await receiveAccountEmail(
    {
      to,
      raw: new Response(raw).body!,
      rawSize: raw.length,
      setReject: reject,
    } as unknown as ForwardableEmailMessage,
    env,
    {} as ExecutionContext,
  );
  expect(reject).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledOnce();
});

it('accepts only recent annual, write-only browser suggestions for the enrolled tenant', async () => {
  const { receiveCapture } = await import('./renewal-inbox');
  const key = 'synthetic-key-for-capture'.repeat(2);
  const send = vi.fn(async (req: Request) => {
    expect((await verifyGatewayRequest(key, id, req))?.owner).toBe('test');
    expect(new URL(req.url).pathname).toBe('/api/renewalEvidence');
    expect(req.headers.has('cookie')).toBe(false);
    expect(await req.json()).toEqual({
      args: [
        {
          action: 'receive',
          token,
          rows: [
            {
              name: 'sample.app',
              record: { kind: 'snapshot', amount: 45.5, currency: 'USD', at },
            },
          ],
        },
      ],
    });
    return Response.json({ result: { pending: ['private'] } });
  });
  const env = {
    CANONICAL_ORIGIN: 'https://domains.domains',
    SALES_RELAY_ENABLED: 'true',
    SALES_RELAY_ADDRESS: base,
    WORKSPACES: JSON.stringify([{ id, binding: 'WORKSPACE_0', label: 'Test' }]),
    GATEWAY_KEYS: JSON.stringify({ [id]: key }),
    WORKSPACE_0: { fetch: send },
    CONTROL_DB: {
      prepare: () => ({
        bind: () => ({ first: async () => ({ id: 'test', count: 1 }) }),
      }),
    },
  } as unknown as HostedEnv;
  const at = Date.now(),
    row = { name: 'sample.app', amount: 45.5 };
  const submit = (
    patch: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) =>
    receiveCapture(
      new Request('https://domains.domains/api/renewal-capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          inbox: to,
          at,
          years: 1,
          currency: 'USD',
          rows: [row],
          ...patch,
        }),
      }),
      env,
    );
  for (const patch of [
    { rows: [] },
    { rows: [row, row] },
    { rows: [{ ...row, amount: -1 }] },
    { rows: [{ ...row, amount: 23.111 }] },
    { at: at - 360000 },
    { at: at + 60000 },
    { years: 2 },
    { inbox: 'bad@domain.test' },
    { action: 'add' },
    { currency: 'XAA' },
  ])
    expect((await submit(patch)).status).toBe(400);
  expect((await submit({}, { Cookie: 'no' })).status).toBe(400);
  expect(send).not.toHaveBeenCalled();
  const accepted = await submit({});
  expect(accepted.status).toBe(202);
  expect(await accepted.text()).toBe('');
  expect(send).toHaveBeenCalledTimes(1);
  send.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect((await submit({})).status).toBe(400);
});
