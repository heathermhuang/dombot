import path from 'node:path';
import ts from 'typescript';

function stableName(checker, expression) {
  if (!expression) return undefined;
  const node = ts.skipOuterExpressions(expression);
  if (ts.isStringLiteralLike(node)) return node.text;
  const symbol = checker.getSymbolAtLocation(node);
  if (!symbol) return undefined;
  const declaration =
    symbol.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol).valueDeclaration
      : symbol.valueDeclaration;
  if (
    declaration &&
    ts.isVariableDeclaration(declaration) &&
    declaration.parent.flags & ts.NodeFlags.Const &&
    declaration.initializer &&
    ts.isStringLiteralLike(declaration.initializer)
  )
    return declaration.initializer.text;
}

function flag(options, name) {
  if (!options) return false;
  if (
    !ts.isObjectLiteralExpression(options) ||
    options.properties.some(ts.isSpreadAssignment)
  )
    return null;
  const property = options.properties.find((p) => p.name?.text === name);
  if (!property) return false;
  if (!ts.isPropertyAssignment(property)) return null;
  if (property.initializer.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (property.initializer.kind === ts.SyntaxKind.FalseKeyword) return false;
  return null;
}

export function scanNamespaceOwnership(root, files, options) {
  const namespacePath = path.join(root, 'src/core/storage/namespace.ts');
  const production = files.filter((file) => file.startsWith('src/'));
  const program = ts.createProgram(
    production.map((file) => path.join(root, file)),
    options,
  );
  const checker = program.getTypeChecker();
  const declarations = new Map();
  const owners = [];
  const violations = [];
  for (const file of production) {
    const source = program.getSourceFile(path.join(root, file));
    if (!source) continue;
    function inspect(node) {
      if (!ts.isNewExpression(node)) return;
      const constructor = checker
        .getTypeAtLocation(node.expression)
        .getSymbol();
      const declaration = constructor?.valueDeclaration;
      if (
        constructor?.name !== 'Namespace' ||
        !declaration ||
        path.resolve(declaration.getSourceFile().fileName) !== namespacePath
      )
        return;
      const [nameExpression, namespaceOptions] = node.arguments ?? [];
      const name = stableName(checker, nameExpression);
      const line =
        source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const at = file + ':' + line;
      if (!name) {
        violations.push(`${at} must declare a static namespace name`);
        return;
      }
      const prior = declarations.get(name);
      if (prior) {
        violations.push(
          `${at} duplicates namespace "${name}" declared at ${prior}`,
        );
      } else {
        declarations.set(name, at);
      }
      owners.push({
        name,
        file,
        line,
        cache: flag(namespaceOptions, 'cache'),
        local: flag(namespaceOptions, 'local'),
      });
    }
    function visit(node) {
      inspect(node);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  owners.sort((left, right) => left.name.localeCompare(right.name));
  return { owners, violations };
}
