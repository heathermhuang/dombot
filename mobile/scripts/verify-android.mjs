import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';

const path =
  process.env.DOMAINS_SIGNING_FILE ||
  join(homedir(), '.domains/signing/credentials.json');
const {
  android: { keystore },
} = JSON.parse(readFileSync(path, 'utf8'));
const keytool = process.env.JAVA_HOME
  ? join(process.env.JAVA_HOME, 'bin/keytool')
  : 'keytool';
const certificate = execFileSync(
  keytool,
  [
    '-exportcert',
    '-keystore',
    resolve(dirname(path), keystore.keystorePath),
    '-storepass:env',
    'DOMAINS_VERIFY_PASSWORD',
    '-alias',
    keystore.keyAlias,
  ],
  {
    env: { ...process.env, DOMAINS_VERIFY_PASSWORD: keystore.keystorePassword },
  },
);
const expected = new X509Certificate(certificate);
if (/CN=Android Debug/i.test(expected.subject))
  throw Error('Debug signing is not allowed.');
const file = 'android/app/build/outputs/bundle/release/app-release.aab';
const verified = execFileSync(
  'jarsigner',
  ['-J-Duser.language=en', '-verify', file],
  { encoding: 'utf8' },
);
if (!verified.includes('jar verified.'))
  throw Error('App bundle signature could not be verified.');
const actual = execFileSync(keytool, ['-printcert', '-rfc', '-jarfile', file]);
if (!expected.raw.equals(new X509Certificate(actual).raw))
  throw Error('Unexpected app bundle signer.');
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
if (!sdk) throw Error('Set ANDROID_HOME to verify the APK signature.');
const tools = join(sdk, 'build-tools');
const version = readdirSync(tools)
  .filter((entry) => /^\d+\.\d+\.\d+$/.test(entry))
  .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
if (!version) throw Error('Install Android SDK build tools.');
const apk = 'android/app/build/outputs/apk/release/app-release.apk';
const result = execFileSync(
  join(tools, version, 'apksigner'),
  ['verify', '--print-certs', apk],
  { encoding: 'utf8' },
);
// Android build-tools label signers by index or by signing scheme.
const digests = Array.from(
  result.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})\s*$/gim),
  (m) => m[1].toUpperCase(),
);
const expectedDigest = expected.fingerprint256.replaceAll(':', '');
if (!digests.length || digests.some((digest) => digest !== expectedDigest))
  throw Error('Unexpected APK signer.');
console.log(
  'Verified the AAB and APK signatures against the Domains upload key.',
);
