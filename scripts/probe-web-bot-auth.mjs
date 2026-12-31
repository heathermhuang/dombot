import { readFile } from 'node:fs/promises';
import { webBotSigner } from '../src/hosted/web-bot-auth.ts';

// Use the same Ed25519 key configured in the production key directory.
const [keyFile, target = 'https://domains.domains/health'] =
  process.argv.slice(2);
if (!keyFile) throw new Error('Provide the operator-held private key file');
const url = new URL(target);
if (url.protocol !== 'https:' || url.username || url.password)
  throw new Error('Use an HTTPS URL without credentials');
const signer = webBotSigner(await readFile(keyFile, 'utf8'));
const response = await fetch(url, {
  headers: {
    'User-Agent': 'Domains.Domains readiness probe/1.0',
    ...signer.requestHeaders(url, 'https://domains.domains'),
  },
  redirect: 'manual',
  signal: AbortSignal.timeout(10_000),
});
console.log(
  JSON.stringify({ url: url.origin + url.pathname, status: response.status }),
);
await response.body?.cancel();
if (!response.ok) process.exitCode = 1;
