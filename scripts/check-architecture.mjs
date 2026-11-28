import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { scanNamespaceOwnership } from './namespace-ownership.mjs';
import { readCompilerOptions } from './typescript-source-values.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const tracked = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  { cwd: root, encoding: 'utf8' },
).split('\0');
const files = [...new Set(tracked)]
  .filter(
    (file) =>
      /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file) &&
      !/\.(?:d|test|spec|setup|check)\.[^.]+$|(?:^|\/)(?:__tests__|test-fixtures)\//.test(
        file,
      ) &&
      existsSync(path.join(root, file)),
  )
  .sort();
const sourceFiles = new Set(files);
const hostedCloudflareTransports = new Set([
  'src/hosted/cloudflare-zone-transport.ts',
  'src/hosted/provisioning-transport.ts',
]);
const guardedProviderExports = new Map([
  ['src/core/services/registrars.ts', new Set(['getRegistrarClient'])],
  ['src/core/services/markets/registry.ts', new Set(['buildAdapter'])],
]);
const options = readCompilerOptions(root);
const cache = ts.createModuleResolutionCache(root, (file) => file, options);

function scanSource(file) {
  const absolute = path.join(root, file);
  const source = ts.createSourceFile(
    file,
    readFileSync(absolute, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const edges = [];
  const violations = [];
  const checkCloudflareEndpoint =
    file.startsWith('src/hosted/') && !hostedCloudflareTransports.has(file);
  const providerBoundary = /^src\/core\/(?:api|mcp)\//.test(file);
  function add(specifier, typeOnly, namedValues) {
    if (!specifier || !ts.isStringLiteralLike(specifier)) return;
    if (!/^(?:\.{1,2}\/|@\/)/.test(specifier.text)) return;
    const module = ts.resolveModuleName(
      specifier.text,
      absolute,
      options,
      ts.sys,
      cache,
    ).resolvedModule;
    if (!module) return;
    const target = path
      .relative(root, module.resolvedFileName)
      .split(path.sep)
      .join('/');
    if (!sourceFiles.has(target)) return;
    const line =
      source.getLineAndCharacterOfPosition(specifier.getStart(source)).line + 1;
    edges.push({ file, target, line, typeOnly });
    const guarded =
      providerBoundary && !typeOnly && guardedProviderExports.get(target);
    if (
      guarded &&
      (!namedValues || namedValues.some((name) => guarded.has(name)))
    ) {
      violations.push(
        `${file}:${line} must use connection-aware provider services instead of raw access through ${target}`,
      );
    }
  }
  function visit(node) {
    if (
      checkCloudflareEndpoint &&
      (ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) &&
      /^https:\/\/api\.cloudflare\.com(?:\/|$)/.test(node.text)
    ) {
      const line =
        source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      violations.push(`${file}:${line} must use a hosted Cloudflare transport`);
    }
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings ?? node.exportClause;
      const names =
        bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))
          ? bindings.elements
          : [];
      const namedTypesOnly =
        !clause?.name &&
        names.length > 0 &&
        names.every((name) => name.isTypeOnly);
      add(
        node.moduleSpecifier,
        Boolean(clause?.isTypeOnly || node.isTypeOnly || namedTypesOnly),
        !clause?.name &&
          bindings &&
          (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))
          ? names
              .filter((name) => !name.isTypeOnly)
              .map((name) => (name.propertyName ?? name.name).text)
          : undefined,
      );
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument)
    ) {
      add(node.argument.literal, true);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      add(node.moduleReference.expression, node.isTypeOnly);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (
        callee.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(callee) && callee.text === 'require')
      )
        add(node.arguments[0], false);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return { edges, violations };
}

function cyclicEdges(edges) {
  const forward = new Map(files.map((file) => [file, new Set()]));
  const reverse = new Map(files.map((file) => [file, new Set()]));
  for (const { file, target } of edges) {
    forward.get(file).add(target);
    reverse.get(target).add(file);
  }
  function walk(graph, file, seen, onExit) {
    if (seen.has(file)) return;
    seen.add(file);
    for (const next of graph.get(file)) walk(graph, next, seen, onExit);
    onExit(file);
  }
  // Visit the reverse graph in descending finish order to label each strongly connected component.
  const finishOrder = [];
  const visited = new Set();
  for (const file of files)
    walk(forward, file, visited, (node) => finishOrder.push(node));
  const component = new Map();
  visited.clear();
  for (const file of finishOrder.reverse())
    walk(reverse, file, visited, (node) => component.set(node, file));
  return edges.filter(
    ({ file, target }) => component.get(file) === component.get(target),
  );
}

function earlyStorageViolations(edges) {
  const imports = new Map();
  for (const { file, target, typeOnly } of edges) {
    if (typeOnly) continue;
    if (!imports.has(file)) imports.set(file, []);
    imports.get(file).push(target);
  }
  const violations = [];
  for (const entry of [
    'src/worker/mcp-preflight.ts',
    'src/electron/storage/migrate.ts',
  ]) {
    const seen = new Set();
    const pending = [entry];
    for (const file of pending) {
      if (seen.has(file)) continue;
      seen.add(file);
      if (
        file.startsWith('src/core/services/') ||
        file === 'src/core/mcp/oauth.ts' ||
        file === 'src/core/storage/namespace.ts'
      ) {
        violations.push(
          `${entry} reaches stateful module ${file} before storage boot`,
        );
        continue;
      }
      pending.push(...(imports.get(file) ?? []));
    }
  }
  return violations;
}

if (process.argv[2] === '--storage') {
  const storage = scanNamespaceOwnership(root, files, options);
  console.log(JSON.stringify(storage, null, 2));
  if (storage.violations.length) process.exitCode = 1;
} else {
  const sources = files.map(scanSource);
  const edges = sources.flatMap(({ edges }) => edges);
  const cyclesWithTypes = cyclicEdges(edges);
  if (process.argv[2] === '--graph') {
    console.log(
      JSON.stringify(
        {
          files,
          edges,
          runtimeCycles: cyclicEdges(edges.filter((edge) => !edge.typeOnly)),
          cyclesWithTypes,
        },
        null,
        2,
      ),
    );
  } else {
    checkArchitecture(
      edges,
      cyclesWithTypes,
      sources.flatMap(({ violations }) => violations),
    );
  }
}

function checkArchitecture(edges, cyclesWithTypes, sourceViolations) {
  const { owners, violations } = scanNamespaceOwnership(root, files, options);
  violations.push(...sourceViolations, ...earlyStorageViolations(edges));
  for (const { file, target, line } of edges) {
    const isShared = file.startsWith('src/shared/');
    const isCore = file.startsWith('src/core/');
    if (
      (isShared || isCore) &&
      !target.startsWith('src/shared/') &&
      !(isCore && target.startsWith('src/core/'))
    )
      violations.push(
        `${file}:${line} ${target} is outside its portable layer`,
      );
  }
  for (const { file, target, line } of cyclesWithTypes)
    violations.push(
      `${file}:${line} ${target} participates in an import cycle`,
    );

  if (violations.length) {
    console.error(violations.join('\n'));
    process.exitCode = 1;
  } else {
    console.log(
      `Architecture checked ${files.length} source files, ${edges.length} import edges and ${owners.length} namespace owners.`,
    );
  }
}
