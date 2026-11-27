import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
// Exercise the real verifier in a private copy. Source and archive are read-only
// links; only the copied installed package is modified for negative controls.
async function fixture(run) {
  const dir = await fs.mkdtemp(
    path.join(os.tmpdir(), 'engine-integrity-test-'),
  );
  try {
    for (const item of [
      'src',
      'site',
      'data',
      'migrations',
      'scripts',
      'hosted',
      'vendor',
      'LICENSE',
      'index.html',
      'vite.web.config.mts',
      'package.json',
      'package-lock.json',
    ])
      await fs.symlink(path.join(root, item), path.join(dir, item));
    const installed = path.join(
      dir,
      'node_modules/@domains-domains/dombot-engine',
    );
    await fs.cp(
      path.join(root, 'node_modules/@domains-domains/dombot-engine'),
      installed,
      { recursive: true },
    );
    const verify = () =>
      spawnSync(
        process.execPath,
        [path.join(root, 'scripts/dombot-engine.mjs'), 'verify'],
        { cwd: dir, encoding: 'utf8', timeout: 10_000 },
      );
    await run(installed, verify, dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
describe('pinned engine admission', () => {
  it('accepts the installed artifact, then rejects executable tampering', async () =>
    fixture(async (installed, verify) => {
      expect(verify().status).toBe(0);
      await fs.appendFile(
        path.join(installed, 'engine.mjs'),
        '\n// tampered\n',
      );
      const result = verify();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('Worker integrity mismatch');
    }));
  it('rejects an engine lock version that disagrees with the repository pin', async () =>
    fixture(async (_installed, verify, dir) => {
      const lockPath = path.join(dir, 'hosted/dombot-engine.lock.json');
      const lock = JSON.parse(await fs.readFile(lockPath, 'utf8'));
      await fs.unlink(path.join(dir, 'hosted'));
      await fs.mkdir(path.dirname(lockPath));
      await fs.writeFile(
        lockPath,
        JSON.stringify({ ...lock, version: '0.0.0-hosted.1' }),
      );
      const result = verify();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'Engine lock version or archive differs from the repository pin',
      );
    }));
  it('rejects changed source SVG bytes used by the renderer', async () =>
    fixture(async (_installed, verify, dir) => {
      await fs.unlink(path.join(dir, 'site'));
      await fs.cp(
        path.join(root, 'site/src/assets/logos'),
        path.join(dir, 'site/src/assets/logos'),
        { recursive: true },
      );
      await fs.appendFile(
        path.join(dir, 'site/src/assets/logos/dynadot.svg'),
        '\n<!-- changed source asset -->\n',
      );
      const result = verify();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('Engine source changed');
    }));
  it('rejects package exports redirecting imports to an unchecked module', async () =>
    fixture(async (installed, verify) => {
      const file = path.join(installed, 'package.json');
      const pkg = JSON.parse(await fs.readFile(file, 'utf8'));
      pkg.exports['.'].default = './other.mjs';
      await fs.writeFile(file, JSON.stringify(pkg));
      await fs.writeFile(
        path.join(installed, 'other.mjs'),
        'export default {};',
      );
      const result = verify();
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(
        'exports/type contract integrity mismatch',
      );
    }));
});

it('brands the managed HTML title without changing standalone or desktop titles', async () => {
  const managed = await fs.readFile(
    'node_modules/@domains-domains/dombot-engine/web/index.html',
    'utf8',
  );
  expect(managed).toContain('<title>domains.domains</title>');
  expect(managed).not.toContain('<title>DomBot</title>');
  expect(await fs.readFile('index.html', 'utf8')).toContain(
    '<title>DomBot</title>',
  );
});

it('embeds the active SDK archive and its matching provenance for standalone source rebuilds', async () => {
  const snapshot = path.join(
    root,
    'node_modules/@domains-domains/dombot-engine/source',
  );
  const pkg = JSON.parse(
    await fs.readFile(path.join(snapshot, 'package.json'), 'utf8'),
  );
  const repo = JSON.parse(await fs.readFile('package.json', 'utf8'));
  const manifest = JSON.parse(
    await fs.readFile(path.join(snapshot, '../engine-manifest.json'), 'utf8'),
  );
  expect(pkg.dependencies[manifest.name]).toBeUndefined();
  expect(pkg.managedEngineVersion).toBe(manifest.version);
  expect(repo.dependencies[manifest.name]).toBe(
    `file:vendor/domains-domains-dombot-engine-${manifest.version}.tgz`,
  );
  const sdk = pkg.dependencies['@aoxborrow/registrar-client'];
  expect(sdk).toMatch(/^file:vendor\//);
  const archive = sdk.slice(5);
  const archiveBytes = await fs.readFile(path.join(snapshot, archive));
  const metadataPath = archive
    .replace('aoxborrow-registrar-client-', 'registrar-client-')
    .replace(/\.tgz$/, '.json');
  const metadata = JSON.parse(
    await fs.readFile(path.join(snapshot, metadataPath), 'utf8'),
  );
  const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
  expect(metadata.archive).toBe(archive);
  expect(sha(archiveBytes)).toBe(metadata.sha256);
  for (const patch of metadata.patches)
    expect(sha(await fs.readFile(path.join(snapshot, patch.path)))).toBe(
      patch.sha256,
    );
});

it('removes the staging workspace after a Worker bundle failure', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'engine-cleanup-test-'));
  const source = path.join(dir, 'source');
  const staging = path.join(dir, 'staging');
  try {
    const snapshot = path.join(
      root,
      'node_modules/@domains-domains/dombot-engine/source',
    );
    await fs.cp(snapshot, source, { recursive: true });
    await fs.mkdir(staging);
    await fs.symlink(
      path.join(root, 'node_modules'),
      path.join(source, 'node_modules'),
      'junction',
    );
    // The renderer still builds. Esbuild then fails inside the staging phase.
    await fs.unlink(path.join(source, 'src/worker/engine.ts'));
    const result = spawnSync(
      process.execPath,
      ['scripts/dombot-engine.mjs', 'pack'],
      {
        cwd: source,
        env: { ...process.env, TMPDIR: staging, TMP: staging, TEMP: staging },
        encoding: 'utf8',
        timeout: 40_000,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Could not resolve "src/worker/engine.ts"');
    expect(
      (await fs.readdir(staging)).filter((item) =>
        item.startsWith('dombot-engine-'),
      ),
    ).toEqual([]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}, 45_000);
