// Build a private, pinned engine artifact. The SaaS consumes its exported
// Worker/admission contract and UI assets; no npm publication is involved.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
const root = process.cwd();
const name = '@domains-domains/dombot-engine';
const upstream = {
  repository: 'https://github.com/aoxborrow/dombot',
  revision: 'c933ae929c147c97bf34e4fce2eef38d026d247c',
  version: '2.2.2',
};
const rootPackage = JSON.parse(await fs.readFile('package.json', 'utf8'));
const pin = rootPackage.dependencies[name];
const archivePrefix = 'vendor/' + name.slice(1).replace('/', '-') + '-';
// A checkout has the npm pin. Its standalone source snapshot carries the
// selected version without a dependency on its enclosing artifact.
const version =
  typeof pin === 'string'
    ? pin.slice('file:'.length + archivePrefix.length, -'.tgz'.length)
    : rootPackage.managedEngineVersion;
const archivePath = archivePrefix + version + '.tgz';
if (
  typeof version !== 'string' ||
  !/^\d+\.\d+\.\d+-hosted\.\d+$/.test(version) ||
  (pin !== undefined &&
    (pin !== 'file:' + archivePath ||
      rootPackage.managedEngineVersion !== undefined))
)
  throw Error('Invalid managed engine pin or packaged source version.');
const sha = (value) => createHash('sha256').update(value).digest('hex');
const sdkDependency = rootPackage.dependencies['@aoxborrow/registrar-client'];
if (
  typeof sdkDependency !== 'string' ||
  !/^file:vendor\/aoxborrow-registrar-client-[A-Za-z0-9.+-]+\.tgz$/.test(
    sdkDependency,
  )
)
  throw Error(
    'The hosted engine requires a pinned local registrar SDK archive.',
  );
const sdkArchive = sdkDependency.slice(5);
const sdkMetadataPath = sdkArchive
  .replace('aoxborrow-registrar-client-', 'registrar-client-')
  .replace(/\.tgz$/, '.json');
const sdkMetadata = JSON.parse(await fs.readFile(sdkMetadataPath, 'utf8'));
if (
  sdkMetadata.archive !== sdkArchive ||
  sha(await fs.readFile(sdkArchive)) !== sdkMetadata.sha256
)
  throw Error('Registrar SDK archive does not match its provenance.');
for (const patch of sdkMetadata.patches) {
  if (
    !/^vendor\/[A-Za-z0-9._-]+$/.test(patch.path) ||
    sha(await fs.readFile(patch.path)) !== patch.sha256
  )
    throw Error('Registrar SDK source patch does not match its provenance.');
}
const sourceRoots = [
  'src/core',
  'src/agent-readiness',
  'src/shared',
  'src/worker',
  'src/renderer',
  'site/src/assets/logos',
  'data',
  'migrations',
];
const sourceFiles = [
  'LICENSE',
  'index.html',
  'vite.web.config.mts',
  'scripts/dombot-engine.mjs',
  sdkArchive,
  sdkMetadataPath,
  ...sdkMetadata.patches.map((patch) => patch.path),
];
async function walk(directory) {
  const result = [];
  for (const entry of await fs.readdir(path.join(root, directory), {
    withFileTypes: true,
  })) {
    const relative = directory + '/' + entry.name;
    if (entry.isDirectory()) result.push(...(await walk(relative)));
    else if (entry.isFile() && !/^data\/tld-pricing-\d/.test(relative))
      result.push(relative);
  }
  return result;
}
const sources = [
  ...sourceFiles,
  ...(await Promise.all(sourceRoots.map(walk))).flat(),
].sort();
const sourceHash = createHash('sha256');
for (const file of sources)
  sourceHash
    .update(file + '\0')
    .update(await fs.readFile(path.join(root, file)))
    .update('\0');
// Pin the build/runtime dependency declarations without a recursive digest of
// this artifact's own file dependency or its integrity field in package-lock.
const { [name]: _engine, ...dependencies } = rootPackage.dependencies;
const sourcePackage = {
  ...rootPackage,
  dependencies,
  managedEngineVersion: version,
};
const buildLock = JSON.parse(await fs.readFile('package-lock.json', 'utf8'));
delete buildLock.packages['node_modules/' + name];
delete buildLock.packages[''].dependencies[name];
sourceHash.update(
  JSON.stringify({
    version,
    dependencies,
    devDependencies: rootPackage.devDependencies,
    overrides: rootPackage.overrides,
  }),
);
sourceHash.update(JSON.stringify(buildLock));
const sourceSha256 = sourceHash.digest('hex');
const lockPath = 'hosted/dombot-engine.lock.json';
if (process.argv[2] === 'verify') {
  const lock = JSON.parse(await fs.readFile(lockPath, 'utf8'));
  if (
    pin === undefined ||
    lock.version !== version ||
    lock.archive !== archivePath
  )
    throw Error(
      'Engine lock version or archive differs from the repository pin.',
    );
  if (sourceSha256 !== lock.sourceSha256)
    throw Error(
      'Engine source changed. Run npm run engine:pack and review the new artifact/lock.',
    );
  if (sha(await fs.readFile(lock.archive)) !== lock.sha256)
    throw Error('Engine archive integrity mismatch');
  const npmLock = JSON.parse(await fs.readFile('package-lock.json', 'utf8'));
  if (
    npmLock.packages['node_modules/' + name]?.version !== version ||
    npmLock.packages['node_modules/' + name]?.integrity !== lock.integrity
  )
    throw Error('npm dependency/integrity does not match engine lock');
  const installedRoot = path.join('node_modules', name);
  if (
    sha(await fs.readFile(path.join(installedRoot, 'package.json'))) !==
      lock.packageSha256 ||
    sha(await fs.readFile(path.join(installedRoot, 'engine.d.ts'))) !==
      lock.typesSha256
  )
    throw Error(
      'Installed engine package/exports/type contract integrity mismatch',
    );
  const manifestBytes = await fs.readFile(
    path.join(installedRoot, 'engine-manifest.json'),
  );
  if (sha(manifestBytes) !== lock.manifestSha256)
    throw Error('Installed engine manifest integrity mismatch');
  const installed = JSON.parse(
    await fs.readFile(
      path.join('node_modules', name, 'engine-manifest.json'),
      'utf8',
    ),
  );
  if (
    installed.sourceSha256 !== sourceSha256 ||
    installed.version !== lock.version
  )
    throw Error(
      'Installed engine does not match the reviewed source/artifact. Reinstall the pinned dependency.',
    );
  if (
    sha(await fs.readFile(path.join(installedRoot, 'engine.mjs'))) !==
    installed.workerSha256
  )
    throw Error('Installed engine Worker integrity mismatch');
  for (const [file, digest] of Object.entries(installed.assetHashes))
    if (
      sha(await fs.readFile(path.join(installedRoot, 'web', file))) !== digest
    )
      throw Error('Installed engine UI asset integrity mismatch: ' + file);
  for (const file of await walk('src/hosted')) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
    if (
      /from\s+['"]\.\.\/(core|worker|renderer)(?:\/|['"])/.test(
        await fs.readFile(file, 'utf8'),
      )
    )
      throw Error('SaaS imports engine internals: ' + file);
  }
  console.log(
    JSON.stringify({
      engine: name,
      version: lock.version,
      sourceSha256,
      archiveSha256: lock.sha256,
      boundaryVerified: true,
    }),
  );
} else if (process.argv[2] === 'pack') {
  execFileSync('npm', ['run', 'web:build'], { cwd: root, stdio: 'inherit' });
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dombot-engine-'));
  let receipt;
  try {
    receipt = await packEngine(temp);
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
  console.log(JSON.stringify(receipt));
} else throw Error('Usage: node scripts/dombot-engine.mjs pack|verify');

async function packEngine(temp) {
  await fs.mkdir(path.join(root, 'vendor'), { recursive: true });
  await fs.mkdir(path.join(root, 'hosted'), { recursive: true });
  await fs.mkdir(path.join(temp, 'web'), { recursive: true });
  await fs.cp('dist/web', path.join(temp, 'web'), { recursive: true });
  // This package's web assets serve managed accounts. Preserve the original
  // title in standalone/desktop builds while branding the hosted document.
  const index = path.join(temp, 'web/index.html');
  await fs.writeFile(
    index,
    (await fs.readFile(index, 'utf8')).replace(
      '<title>DomBot</title>',
      '<title>domains.domains</title>',
    ),
  );
  const bundle = await build({
    entryPoints: ['src/worker/engine.ts'],
    define: {
      __DOMBOT_ENGINE_VERSION__: JSON.stringify(version),
      __DOMBOT_ENGINE_SOURCE__: JSON.stringify(sourceSha256),
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'es2022',
    external: ['cloudflare:*', 'node:*'],
    metafile: true,
    plugins: [
      {
        name: 'standalone-package-manifest',
        setup(builder) {
          builder.onLoad({ filter: /package\.json$/ }, (args) => {
            if (path.resolve(args.path) !== path.join(root, 'package.json'))
              return;
            // The artifact cannot depend on its previous installed version.
            // Use the same manifest that is included in the source snapshot.
            return {
              contents: JSON.stringify(sourcePackage),
              loader: 'json',
            };
          });
        },
      },
    ],
  });
  await fs.writeFile(
    path.join(temp, 'engine.mjs'),
    bundle.outputFiles[0].contents,
  );
  await fs.writeFile(
    path.join(temp, 'engine.d.ts'),
    (await fs.readFile('src/worker/engine-contract.ts', 'utf8')) +
      '\ndeclare const engine: DomBotEngine;\nexport default engine;\nexport declare function mcpPreflight(request: Request, env: DomBotEnvironment): Promise<Response | null>;\n',
  );
  for (const file of sources) {
    await fs.mkdir(path.dirname(path.join(temp, 'source', file)), {
      recursive: true,
    });
    await fs.copyFile(file, path.join(temp, 'source', file));
  }
  // A standalone build manifest/lock omits only this artifact's recursive
  // dependency. Rebuild from source with npm ci --ignore-scripts, then
  // npm run engine:pack; no private deployment configuration is included.
  await fs.writeFile(
    path.join(temp, 'source/package.json'),
    JSON.stringify(sourcePackage, null, 2) + '\n',
  );
  await fs.writeFile(
    path.join(temp, 'source/package-lock.json'),
    JSON.stringify(buildLock, null, 2) + '\n',
  );
  await fs.copyFile('LICENSE', path.join(temp, 'LICENSE'));
  const assetHashes = {};
  for (const file of [
    'index.html',
    ...(await fs.readdir('dist/web/assets')).map((x) => 'assets/' + x),
  ])
    assetHashes[file] = sha(await fs.readFile(path.join(temp, 'web', file)));
  const manifest = {
    name,
    version,
    contractVersion: 1,
    upstream,
    sourceSha256,
    workerSha256: sha(bundle.outputFiles[0].contents),
    assetHashes,
    sourceRepository: 'https://github.com/heathermhuang/dombot',
    sourceIntegration: 'reviewed hosted fork patches',
  };
  await fs.writeFile(
    path.join(temp, 'engine-manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
  );
  await fs.writeFile(
    path.join(temp, 'package.json'),
    JSON.stringify(
      {
        name,
        version,
        private: true,
        type: 'module',
        license: 'AGPL-3.0-or-later',
        exports: {
          '.': { types: './engine.d.ts', default: './engine.mjs' },
          './manifest': './engine-manifest.json',
        },
        files: [
          'engine.mjs',
          'engine.d.ts',
          'engine-manifest.json',
          'web',
          'source',
          'LICENSE',
        ],
      },
      null,
      2,
    ) + '\n',
  );
  const packed = JSON.parse(
    execFileSync(
      'npm',
      [
        'pack',
        '--ignore-scripts',
        '--json',
        '--cache',
        path.join(temp, 'npm-cache'),
        '--pack-destination',
        path.join(root, 'vendor'),
      ],
      { cwd: temp, encoding: 'utf8' },
    ),
  )[0];
  if ('vendor/' + packed.filename !== archivePath)
    throw Error('Packed engine filename differs from the selected version.');
  await fs.writeFile(
    lockPath,
    JSON.stringify(
      {
        name,
        version,
        upstream,
        archive: archivePath,
        sourceSha256,
        packageSha256: sha(await fs.readFile(path.join(temp, 'package.json'))),
        typesSha256: sha(await fs.readFile(path.join(temp, 'engine.d.ts'))),
        manifestSha256: sha(
          await fs.readFile(path.join(temp, 'engine-manifest.json')),
        ),
        sha256: sha(await fs.readFile(archivePath)),
        integrity: packed.integrity,
      },
      null,
      2,
    ) + '\n',
  );
  return {
    archive: archivePath,
    version,
    sourceSha256,
    integrity: packed.integrity,
  };
}
