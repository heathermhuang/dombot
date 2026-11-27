import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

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
const config = ts.readConfigFile(
  path.join(root, 'tsconfig.json'),
  ts.sys.readFile,
);
if (config.error)
  throw Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
const resolution = ts.convertCompilerOptionsFromJson(
  config.config.compilerOptions,
  root,
);
if (resolution.errors.length)
  throw Error(
    resolution.errors
      .map((error) => ts.flattenDiagnosticMessageText(error.messageText, '\n'))
      .join('\n'),
  );
const { options } = resolution;
const cache = ts.createModuleResolutionCache(root, (file) => file, options);

function dependencies(file) {
  const absolute = path.join(root, file);
  const source = ts.createSourceFile(
    file,
    readFileSync(absolute, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const edges = [];
  function add(specifier, typeOnly) {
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
  }
  function visit(node) {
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
  return edges;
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

const edges = files.flatMap(dependencies);
const runtimeCycles = cyclicEdges(edges.filter((edge) => !edge.typeOnly));
if (process.argv[2] === '--graph') {
  console.log(JSON.stringify({ files, edges, runtimeCycles }, null, 2));
  process.exit(0);
}

// Renewal quote stepping consults the bulk runner. The runner reaches back
// through registrar and marketplace operations. See docs/architecture/backlog.md.
const legacyRegistrarCycle = new Set(
  [
    'bulk-jobs.ts -> registrars.ts',
    'bulk-jobs.ts -> domain-ops.ts',
    'bulk-jobs.ts -> markets/writes.ts',
    'domain-ops.ts -> registrars.ts',
    'markets/sync.ts -> registrars.ts',
    'markets/writes.ts -> domain-ops.ts',
    'markets/writes.ts -> registrars.ts',
    'markets/writes.ts -> markets/sync.ts',
    'registrars.ts -> bulk-jobs.ts',
  ].map((edge) =>
    edge
      .split(' -> ')
      .map((file) => 'src/core/services/' + file)
      .join(' -> '),
  ),
);

const violations = [];
for (const { file, target, line } of edges) {
  const isShared = file.startsWith('src/shared/');
  const isCore = file.startsWith('src/core/');
  if (
    (isShared || isCore) &&
    !target.startsWith('src/shared/') &&
    !(isCore && target.startsWith('src/core/'))
  )
    violations.push(`${file}:${line} ${target} is outside its portable layer`);
}
const foundExceptions = new Set();
for (const { file, target, line } of runtimeCycles) {
  const edge = `${file} -> ${target}`;
  if (legacyRegistrarCycle.has(edge)) foundExceptions.add(edge);
  else
    violations.push(
      `${file}:${line} ${target} participates in a runtime cycle`,
    );
}
for (const edge of legacyRegistrarCycle)
  if (!foundExceptions.has(edge))
    violations.push(`Remove resolved cycle exception: ${edge}`);

if (violations.length) {
  console.error(violations.join('\n'));
  process.exitCode = 1;
} else {
  console.log(
    `Architecture checked ${files.length} source files and ${edges.length} import edges.`,
  );
}
