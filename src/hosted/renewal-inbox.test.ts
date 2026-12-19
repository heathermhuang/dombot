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
