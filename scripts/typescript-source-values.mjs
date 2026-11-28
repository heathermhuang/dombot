import path from 'node:path';
import ts from 'typescript';

export function readCompilerOptions(root) {
  const config = ts.readConfigFile(
    path.join(root, 'tsconfig.json'),
    ts.sys.readFile,
  );
  if (config.error)
    throw Error(
      ts.flattenDiagnosticMessageText(config.error.messageText, '\n'),
    );
  const resolution = ts.convertCompilerOptionsFromJson(
    config.config.compilerOptions,
    root,
  );
  if (resolution.errors.length)
    throw Error(
      resolution.errors
        .map(({ messageText }) =>
          ts.flattenDiagnosticMessageText(messageText, '\n'),
        )
        .join('\n'),
    );
  return resolution.options;
}

/** Only locally declared const initializers are static inputs to the audits. */
export function constInitializer(checker, node) {
  const symbol = checker.getSymbolAtLocation(node);
  if (!symbol) return undefined;
  const declaration =
    symbol.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol).valueDeclaration
      : symbol.valueDeclaration;
  if (
    declaration &&
    ts.isVariableDeclaration(declaration) &&
    declaration.parent.flags & ts.NodeFlags.Const
  )
    return declaration.initializer;
}
