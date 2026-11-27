import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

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

function literalSql(node) {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node))
    return [
      node.head.text,
      ...node.templateSpans.map(({ literal }) => literal.text),
    ].join(' ? ');
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = literalSql(node.left);
    const right = literalSql(node.right);
    if (left !== undefined || right !== undefined)
      return (left ?? ' ? ') + (right ?? ' ? ');
  }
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

const keywords =
  /\b(delete\s+from|insert(?:\s+or\s+\w+)?\s+into|replace\s+into|update(?:\s+or\s+\w+)?|from|join)\s+["`[]?([a-z_][a-z0-9_]*)/gi;

function* tableReferences(sql) {
  for (const [, verb, table] of sql.matchAll(keywords))
    yield [
      table.toLowerCase(),
      /^(?:FROM|JOIN)$/i.test(verb) ? 'read' : 'write',
    ];
}

function scanReferences(knownNames) {
  const references = new Map(
    [...knownNames].map((name) => [
      name,
      { read: new Set(), write: new Set() },
    ]),
  );
  const computedPrepareSites = new Set();

  for (const file of sourceFiles()) {
    const source = ts.createSourceFile(
      file,
      readFileSync(path.join(root, file), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    function visit(node) {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'prepare' &&
        node.arguments[0] &&
        !ts.isStringLiteralLike(node.arguments[0])
      ) {
        const line =
          source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        computedPrepareSites.add(`${file}:${line}`);
      }
      const sql = literalSql(node);
      if (
        sql &&
        /^\s*(?:SELECT|WITH|INSERT|REPLACE|UPDATE|DELETE)\b/i.test(sql)
      ) {
        for (const [table, access] of tableReferences(sql))
          references.get(table)?.[access].add(file);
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
