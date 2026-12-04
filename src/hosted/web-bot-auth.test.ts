import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  verify,
} from 'node:crypto';
import { expect, it } from 'vitest';
import { webBotSigner } from './web-bot-auth';

it('publishes only the public key and signs the directory and probe with that key', async () => {
  const { privateKey } = generateKeyPairSync('ed25519');
  const signer = webBotSigner(
    privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  );
  const authority = 'domains.domains';
  const directory = signer.directory(authority);
  const body = await directory.text();
  const {
    keys: [jwk],
  } = JSON.parse(body);
  expect(jwk).not.toHaveProperty('d');
  expect(jwk.kid).toBe(
    createHash('sha256')
      .update(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x }))
      .digest('base64url'),
  );
  const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
  const matches = (headers: Headers, fields: string[]) => {
    const params = headers.get('Signature-Input')!.slice('sig1='.length);
    const signature = headers.get('Signature')!.slice('sig1=:'.length, -1);
    const base = [...fields, `"@signature-params": ${params}`].join('\n');
    return verify(
      null,
      Buffer.from(base),
      publicKey,
      Buffer.from(signature, 'base64'),
    );
  };
  const digest = `sha-256=:${createHash('sha256').update(body).digest('base64')}:`;
  expect(directory.headers.get('Content-Digest')).toBe(digest);
  expect(
    matches(directory.headers, [
      `"@authority";req: ${authority}`,
      `"content-digest": ${digest}`,
    ]),
  ).toBe(true);
  const target = new URL('https://domains.domains/health');
  const request = new Headers(signer.requestHeaders(target, target.origin));
  expect(
    matches(request, [
      `"@authority": ${authority}`,
      `"signature-agent": "${target.origin}"`,
    ]),
  ).toBe(true);
});
