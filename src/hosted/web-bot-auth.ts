import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign,
} from 'node:crypto';

export const botKeyDirectoryPath =
  '/.well-known/http-message-signatures-directory';
const mediaType = 'application/http-message-signatures-directory+json';

export function webBotSigner(pem: string) {
  const privateKey = createPrivateKey(pem);
  if (privateKey.asymmetricKeyType !== 'ed25519')
    throw new Error('Web Bot Auth requires Ed25519');
  const { crv, kty, x } = createPublicKey(privateKey).export({ format: 'jwk' });
  const kid = createHash('sha256')
    .update(JSON.stringify({ crv, kty, x }))
    .digest('base64url');
  const key = { kty, crv, x, kid };

  function signatureHeaders(components: Record<string, string>, tag: string) {
    const created = Math.floor(Date.now() / 1000);
    const params = `(${Object.keys(components).join(' ')});alg="ed25519";keyid="${kid}";nonce="${randomBytes(24).toString('base64')}";tag="${tag}";created=${created};expires=${created + 60}`;
    const base = Object.entries(components).map(
      ([name, value]) => `${name}: ${value}`,
    );
    base.push(`"@signature-params": ${params}`);
    return {
      'Signature-Input': 'sig1=' + params,
      Signature: `sig1=:${sign(null, Buffer.from(base.join('\n')), privateKey).toString('base64')}:`,
    };
  }
  return {
    directory(authority: string) {
      const body = JSON.stringify({ keys: [key] });
      const digest = `sha-256=:${createHash('sha256').update(body).digest('base64')}:`;
      return new Response(body, {
        headers: {
          'Cache-Control': 'no-store, no-transform',
          'Content-Type': mediaType,
          'Content-Digest': digest,
          ...signatureHeaders(
            { '"@authority";req': authority, '"content-digest"': digest },
            'http-message-signatures-directory',
          ),
        },
      });
    },
    requestHeaders(target: URL, agent: string) {
      const signatureAgent = JSON.stringify(agent);
      return {
        'Signature-Agent': signatureAgent,
        ...signatureHeaders(
          { '"@authority"': target.host, '"signature-agent"': signatureAgent },
          'web-bot-auth',
        ),
      };
    },
  };
}
