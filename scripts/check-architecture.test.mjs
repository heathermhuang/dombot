import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';

const root = process.cwd();

async function architectureFixture(run) {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), 'architecture-check-test-'),
  );
  async function write(file, contents) {
    const filename = path.join(directory, file);
    await fs.mkdir(path.dirname(filename), { recursive: true });
    await fs.writeFile(filename, contents);
  }
  try {
    execFileSync('git', ['init', '-q', directory]);
    await fs.symlink(
      path.join(root, 'node_modules'),
      path.join(directory, 'node_modules'),
      'junction',
    );
    await write(
      'tsconfig.json',
      JSON.stringify({
        compilerOptions: { module: 'ESNext', moduleResolution: 'bundler' },
      }),
    );
    for (const file of [
      'scripts/check-architecture.mjs',
      'scripts/namespace-ownership.mjs',
      'scripts/typescript-source-values.mjs',
    ])
      await write(file, await fs.readFile(path.join(root, file), 'utf8'));
    await write(
      'src/core/storage/namespace.ts',
      'export class Namespace { constructor(name: string, options = {}) {} }\n',
    );
    await write(
      'src/core/storage/names.ts',
      "export const NAME = 'owned-fixture';\n",
    );
    await write(
      'src/core/services/owner.ts',
      "import { Namespace as Store } from '../storage/namespace';\n" +
        "import { NAME } from '../storage/names';\n" +
        'export const store = new Store(NAME, { cache: true, local: false });\n',
    );
    function check(...options) {
      return spawnSync(
        process.execPath,
        ['scripts/check-architecture.mjs', ...options],
        {
          cwd: directory,
          encoding: 'utf8',
          timeout: 10_000,
        },
      );
    }
    await run(write, check);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

it(
  'reports the durable name and flags for an aliased namespace constructor',
  async () =>
    architectureFixture(async (_write, check) => {
      const result = check('--storage');
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        owners: [
          {
            name: 'owned-fixture',
            file: 'src/core/services/owner.ts',
            line: 3,
            cache: true,
            local: false,
          },
        ],
        violations: [],
      });
    }),
  15_000,
);

it(
  'rejects duplicate owners and computed namespace names at the CI entry point',
  async () =>
    architectureFixture(async (write, check) => {
      await write(
        'src/core/services/collision.ts',
        "import { Namespace } from '../storage/namespace';\n" +
          'const Other = Namespace;\n' +
          "new Other('owned-fixture');\n" +
          'new Other(String(Date.now()));\n',
      );
      const result = check();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        'src/core/services/owner.ts:3 duplicates namespace "owned-fixture" declared at src/core/services/collision.ts:3',
      );
      expect(result.stderr).toContain(
        'src/core/services/collision.ts:4 must declare a static namespace name',
      );
    }),
  15_000,
);

it(
  'keeps early storage readers out of runtime namespace registration',
  async () =>
    architectureFixture(async (write, check) => {
      await write('src/core/mcp/oauth.ts', 'export const fixture = true;\n');
      await write(
        'src/core/mcp/storage-contract.ts',
        "export { fixture } from './oauth';\n",
      );
      await write(
        'src/worker/mcp-preflight.ts',
        "import { fixture } from '../core/mcp/storage-contract';\nexport const read = fixture;\n",
      );
      await write(
        'src/electron/storage/migrate.ts',
        "import type { Namespace } from '../../core/storage/namespace';\nexport type Store = Namespace;\n",
      );
      const result = check();
      expect(result.status).toBe(1);
      expect(result.stderr.trim()).toBe(
        'src/worker/mcp-preflight.ts reaches stateful module src/core/mcp/oauth.ts before storage boot',
      );
    }),
  15_000,
);

it(
  'allows the hosted Cloudflare transport owners and rejects a separate hosted endpoint',
  async () =>
    architectureFixture(async (write, check) => {
      await write(
        'src/hosted/cloudflare-zone-transport.ts',
        "export const zone = 'https://api.cloudflare.com/client/v4/zones/';\n",
      );
      await write(
        'src/hosted/provisioning-transport.ts',
        "export const account = 'https://api.cloudflare.com/client/v4/accounts/';\n",
      );
      await write(
        'src/core/services/tenant-dns.ts',
        "export const root = 'https://api.cloudflare.com/client/v4';\n",
      );
      expect(check().status).toBe(0);
      await write(
        'src/hosted/second-zone.ts',
        'export const url = (zoneId: string) => `https://api.cloudflare.com/client/v4/zones/${zoneId}`;\n',
      );
      const result = check();
      expect(result.status).toBe(1);
      expect(result.stderr.trim()).toBe(
        'src/hosted/second-zone.ts:1 must use a hosted Cloudflare transport',
      );
    }),
  15_000,
);

it(
  'keeps API and MCP handlers on the connection-aware provider boundary',
  async () =>
    architectureFixture(async (write, check) => {
      await write(
        'src/core/services/registrars.ts',
        'export const getRegistrarClient = 1; export const syncRegistrar = 2;',
      );
      await write(
        'src/core/services/markets/registry.ts',
        'export const buildAdapter = 1; export const marketCatalog = 2;',
      );
      await write(
        'src/core/api/settings.ts',
        "import { marketCatalog } from '../services/markets/registry'; export { marketCatalog };",
      );
      await write(
        'src/core/mcp/inventory.ts',
        "import { syncRegistrar } from '../services/registrars'; export { syncRegistrar };",
      );
      expect(check().status).toBe(0);

      await write(
        'src/core/api/settings.ts',
        "import { buildAdapter as create } from '../services/markets/registry'; export { create };",
      );
      await write(
        'src/core/mcp/inventory.ts',
        "export const client = () => import('../services/registrars');",
      );
      const result = check();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        'src/core/api/settings.ts:1 must use connection-aware provider services instead of raw access through src/core/services/markets/registry.ts',
      );
      expect(result.stderr).toContain(
        'src/core/mcp/inventory.ts:1 must use connection-aware provider services instead of raw access through src/core/services/registrars.ts',
      );
    }),
  15_000,
);
