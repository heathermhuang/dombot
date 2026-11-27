import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import {
  hasSqliteTable,
  SQLITE_TABLE_NAMES_QUERY,
} from '../../shared/sqlite-schema';

it('distinguishes an optional table from an absent migration or same-named view', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const binding = {
    prepare(sql: string) {
      const statement = sqlite.prepare(sql);
      return {
        bind(name: string) {
          return { first: async () => statement.get({ '1': name }) ?? null };
        },
      };
    },
  };

  try {
    expect(await hasSqliteTable(binding, 'fixture')).toBe(false);
    sqlite.exec('CREATE VIEW fixture AS SELECT 1');
    expect(await hasSqliteTable(binding, 'fixture')).toBe(false);
    sqlite.exec('DROP VIEW fixture; CREATE TABLE fixture (id INTEGER)');
    expect(await hasSqliteTable(binding, 'fixture')).toBe(true);
    expect(await hasSqliteTable(binding, 'Fixture')).toBe(false);
  } finally {
    sqlite.close();
  }
});

it('enumerates application tables using literal private prefixes', () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(
      'CREATE TABLE fixture (id INTEGER); CREATE TABLE _cf_fixture (id INTEGER); CREATE TABLE xcf_fixture (id INTEGER); CREATE VIEW fixture_view AS SELECT 1',
    );
    expect(
      sqlite
        .prepare(SQLITE_TABLE_NAMES_QUERY)
        .all()
        .map(({ name }) => name)
        .sort(),
    ).toEqual(['fixture', 'xcf_fixture']);
  } finally {
    sqlite.close();
  }
});
