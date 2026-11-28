import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import {
  constInitializer,
  readCompilerOptions,
} from './typescript-source-values.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const streams = ['migrations', 'hosted/migrations'];

function readSchema(directory) {
  const db = new DatabaseSync(':memory:');
  const migrations = readdirSync(path.join(root, directory))
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => directory + '/' + name);
  const tables = new Map();
  let triggers;
  try {
    const definitions = db.prepare(
      "SELECT name, sql FROM sqlite_schema WHERE type = 'table'",
    );
    const tableList = db.prepare('PRAGMA main.table_list');
    for (const migration of migrations) {
      db.exec(readFileSync(path.join(root, migration), 'utf8'));
      const ddl = new Map(
        definitions.all().map(({ name, sql }) => [name, sql]),
      );
      const active = new Set();
      for (const { name, type } of tableList.all()) {
        if (name.startsWith('sqlite_') || !ddl.has(name)) continue;
        active.add(name);
        const prior = tables.get(name);
        const sql = ddl.get(name);
        tables.set(name, {
          name,
          type,
          firstDefinition: prior?.firstDefinition ?? migration,
          lastDefinition: prior?.sql === sql ? prior.lastDefinition : migration,
          sql,
        });
      }
      for (const name of tables.keys()) {
        if (!active.has(name)) tables.delete(name);
      }
    }
    triggers = db
      .prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'trigger'")
      .all();
  } finally {
    db.close();
  }
  return { migrations, tables, triggers };
}

function* sqlParts(node, checker, resolving = new Set()) {
  const expression = ts.skipOuterExpressions(node);
  if (ts.isStringLiteralLike(expression)) {
    yield expression.text;
    return;
  }
  if (ts.isTemplateExpression(expression)) {
    yield expression.head.text;
    for (const span of expression.templateSpans) {
      yield* sqlParts(span.expression, checker, resolving);
      yield span.literal.text;
    }
    return;
  }
  if (
    ts.isBinaryExpression(expression) &&
    expression.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    yield* sqlParts(expression.left, checker, resolving);
    yield* sqlParts(expression.right, checker, resolving);
    return;
  }
  if (ts.isIdentifier(expression)) {
    const initializer = constInitializer(checker, expression);
    if (initializer && !resolving.has(initializer)) {
      resolving.add(initializer);
      yield* sqlParts(initializer, checker, resolving);
      resolving.delete(initializer);
      return;
    }
  }
  yield expression;
}

function sqlText(parts) {
  if (!parts.some((part) => typeof part === 'string')) return;
  return {
    text: parts
      .map((part) => (typeof part === 'string' ? part : ' ? '))
      .join(''),
    complete: parts.every((part) => typeof part === 'string'),
  };
}

function sourceFiles() {
  return execFileSync('git', ['ls-files', '-z', 'src', 'hosted'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(
      (file) =>
        /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file) &&
        !/\.(?:d|test|spec)\.[^.]+$|\/test-fixtures\//.test(file),
    );
}

const sqlToken =
  /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|[^'])*(?:'|$)|"(?:""|[^"])*(?:"|$)|`(?:``|[^`])*(?:`|$)|\[[^\]]*(?:\]|$)|[\w$]+|\S/g;
const statementStart =
  /^\s*(?:SELECT\b|WITH\b|INSERT\b|REPLACE\b|UPDATE\b|DELETE\b|--|\/\*)/i;

function sqlTableName(token) {
  if (!token) return;
  if (/^[a-z_][\w$]*$/i.test(token)) return token.toLowerCase();
  const quote = token[0];
  const close = quote === '[' ? ']' : quote;
  if ('\'"`['.includes(quote) && token.length > 1 && token.endsWith(close)) {
    const name = token.slice(1, -1);
    return (
      quote === '[' ? name : name.replaceAll(quote + quote, quote)
    ).toLowerCase();
  }
}

function* tableReferences(sql, wholeStatement = false) {
  const tokens = (sql.match(sqlToken) ?? []).filter(
    (token) => !token.startsWith('--') && !token.startsWith('/*'),
  );
  if (
    wholeStatement &&
    !/^(?:SELECT|WITH|INSERT|REPLACE|UPDATE|DELETE)$/i.test(tokens[0] ?? '')
  )
    return;

  for (let index = 0; index < tokens.length; index++) {
    const verb = tokens[index].toUpperCase();
    let target = index + 1;
    let access = 'write';
    switch (verb) {
      case 'FROM':
      case 'JOIN':
        access = 'read';
        break;
      case 'DELETE':
        if (tokens[target]?.toUpperCase() !== 'FROM') continue;
        target++;
        break;
      case 'INSERT':
      case 'UPDATE':
      case 'REPLACE':
        if (verb !== 'REPLACE' && tokens[target]?.toUpperCase() === 'OR')
          target += 2;
        if (verb !== 'UPDATE') {
          if (tokens[target]?.toUpperCase() !== 'INTO') continue;
          target++;
        }
        break;
      default:
        continue;
    }
    const table = sqlTableName(tokens[target]);
    if (table) {
      yield [table, access];
      index = target;
    }
  }
}

function isArrayOrTuple(type, checker) {
  const alternatives = type.isUnion() ? type.types : [type];
  return alternatives.every(
    (member) => checker.isArrayType(member) || checker.isTupleType(member),
  );
}

function mappedSqlBody(expression, checker) {
  if (
    !ts.isCallExpression(expression) ||
    !ts.isPropertyAccessExpression(expression.expression) ||
    expression.expression.name.text !== 'join' ||
    expression.arguments.length !== 1 ||
    !ts.isStringLiteralLike(expression.arguments[0])
  )
    return;
  const mapped = ts.skipOuterExpressions(expression.expression.expression);
  if (
    !ts.isCallExpression(mapped) ||
    !ts.isPropertyAccessExpression(mapped.expression) ||
    mapped.expression.name.text !== 'map' ||
    mapped.arguments.length !== 1
  )
    return;
  const source = checker.getTypeAtLocation(mapped.expression.expression);
  if (!isArrayOrTuple(source, checker)) return;
  const callback = ts.skipOuterExpressions(mapped.arguments[0]);
  if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback))
    return;
  if (
    callback.asteriskToken ||
    callback.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword,
    )
  )
    return;
  if (!ts.isBlock(callback.body)) return callback.body;
  const statements = callback.body.statements;
  if (statements.length === 1 && ts.isReturnStatement(statements[0]))
    return statements[0].expression;
}

/** Follow finite table slots and array fragments in their surrounding SQL. */
function* possibleTableReferences(parts, checker, visitedBodies = new Set()) {
  const slots = parts.filter((part) => part !== '');
  const marker = 'd1_audit_table_slot';
  let prefix = '';
  for (let index = 0; index < slots.length; index++) {
    const part = slots[index];
    if (typeof part === 'string') {
      prefix += part;
      continue;
    }
    const body = mappedSqlBody(part, checker);
    if (
      body &&
      !visitedBodies.has(body) &&
      (prefix + marker).match(sqlToken)?.at(-1) === marker
    ) {
      visitedBodies.add(body);
      const fragment = [...sqlParts(body, checker)];
      yield* tableReferences(sqlText(fragment)?.text ?? '');
      yield* possibleTableReferences(fragment, checker, visitedBodies);
    }
    const next = slots[index + 1];
    const nextCharacter = typeof next === 'string' ? next[0] : undefined;
    const completeIdentifier = nextCharacter
      ? /\s/.test(nextCharacter) || '\'"`](),;'.includes(nextCharacter)
      : next === undefined;
    if (completeIdentifier) {
      const closingQuote =
        nextCharacter && '\'"`]'.includes(nextCharacter) ? nextCharacter : '';
      const position = [...tableReferences(prefix + marker + closingQuote)].at(
        -1,
      );
      if (position?.[0] === marker) {
        const type = checker.getTypeAtLocation(part);
        const constraint = checker.getBaseConstraintOfType(type) ?? type;
        const members = constraint.isUnion() ? constraint.types : [constraint];
        if (members.every((member) => member.isStringLiteral())) {
          for (const member of members)
            yield [member.value.toLowerCase(), position[1]];
        }
      }
    }
    prefix += ' ? ';
  }
}

function scanReferences(knownNames) {
  const references = new Map(
    [...knownNames].map((name) => [
      name,
      {
        read: new Set(),
        write: new Set(),
        possibleRead: new Set(),
        possibleWrite: new Set(),
      },
    ]),
  );
  const computedPrepareSites = new Set();

  const files = sourceFiles();
  const program = ts.createProgram(
    files.map((file) => path.join(root, file)),
    readCompilerOptions(root),
  );
  const checker = program.getTypeChecker();
  for (const file of files) {
    const source = program.getSourceFile(path.join(root, file));
    if (!source) continue;

    function record(sql) {
      if (!sql || !statementStart.test(sql)) return;
      for (const [table, access] of tableReferences(sql, true))
        references.get(table)?.[access].add(file);
    }

    function visit(node) {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'prepare' &&
        node.arguments[0] &&
        node.arguments.filter((argument) => !ts.isSpreadElement(argument))
          .length <= 1
      ) {
        const parts = [...sqlParts(node.arguments[0], checker)];
        const sql = sqlText(parts);
        record(sql?.text);
        if (!sql?.complete) {
          const argumentType = checker.getTypeAtLocation(node.arguments[0]);
          // D1 accepts SQL text; publish preparation also uses this method name.
          if (
            ts.isSpreadElement(node.arguments[0]) ||
            !isArrayOrTuple(argumentType, checker)
          ) {
            for (const [table, access] of possibleTableReferences(
              parts,
              checker,
            ))
              references
                .get(table)
                ?.[access === 'read' ? 'possibleRead' : 'possibleWrite'].add(
                  file,
                );
            const line =
              source.getLineAndCharacterOfPosition(node.getStart(source)).line +
              1;
            computedPrepareSites.add(`${file}:${line}`);
          }
        }
      } else if (
        ts.isStringLiteralLike(node) ||
        ts.isTemplateExpression(node) ||
        ts.isBinaryExpression(node)
      ) {
        record(sqlText([...sqlParts(node, checker)])?.text);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return { references, computedPrepareSites };
}

const schemas = new Map(
  streams.map((directory) => [directory, readSchema(directory)]),
);
const knownNames = new Set(
  [...schemas.values()].flatMap(({ tables }) => [...tables.keys()]),
);
const { references, computedPrepareSites } = scanReferences(knownNames);
console.log(
  JSON.stringify(
    {
      databases: Object.fromEntries(
        [...schemas].map(([directory, { migrations, tables, triggers }]) => [
          directory,
          {
            migrations,
            tables: [...tables.values()]
              .sort((a, b) => a.name.localeCompare(b.name))
              .map(({ name, type, firstDefinition, lastDefinition }) => ({
                name,
                type,
                firstDefinition,
                lastDefinition,
                readers: [...references.get(name).read].sort(),
                writers: [...references.get(name).write].sort(),
                possibleReaders: [...references.get(name).possibleRead].sort(),
                possibleWriters: [...references.get(name).possibleWrite].sort(),
                triggerWriters: triggers
                  .filter(({ sql }) =>
                    [...tableReferences(sql)].some(
                      ([table, access]) => table === name && access === 'write',
                    ),
                  )
                  .map(({ name }) => name)
                  .sort(),
              })),
          },
        ]),
      ),
      computedPrepareSites: [...computedPrepareSites].sort(),
    },
    null,
    2,
  ),
);
