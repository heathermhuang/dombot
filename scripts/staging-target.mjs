import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const services = ['tenant-0', 'tenant-1', 'tenant-2', 'gateway'];

// A partial regeneration must never mix credentials or seed data from
// different rehearsals. This consistency check is local, not a signature.
export function planDigest(dir) {
  const hash = createHash('sha256');
  const files = [
    'resources.json',
    'secrets.json',
    'seed.sql',
    ...services.flatMap((name) => [name + '.jsonc', name + '-secrets.json']),
  ];
  for (const name of files)
    hash.update(
      createHash('sha256')
        .update(readFileSync(join(dir, name)))
        .digest(),
    );
  return hash.digest('hex');
}

// The original domains-staging gateway and tenant names were promoted in
// place. A prefix match on those names is not a staging boundary.
export function stagingTarget({ origin, accountId, databases }) {
  const match =
    typeof origin === 'string' &&
    /^https:\/\/(domains-hosted-qa-[a-f0-9]{8})\.[a-z0-9-]+\.workers\.dev$/.exec(
      origin,
    );
  if (
    !match ||
    new URL(origin).origin !== origin ||
    !accountId ||
    !Array.isArray(databases) ||
    databases.length !== 4 ||
    databases.some((id) => typeof id !== 'string' || !id.trim()) ||
    new Set(databases).size !== 4
  )
    throw Error(
      'Expected an isolated domains-hosted-qa-<8 hex> HTTPS Workers origin, account and four distinct D1 databases',
    );
  return match[1];
}
