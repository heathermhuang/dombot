/** Application table names with SQLite's and D1's private prefixes excluded. */
export const SQLITE_TABLE_NAMES_QUERY =
  "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'";

interface SqliteSchemaReader {
  prepare(sql: string): {
    bind(name: string): { first(): Promise<unknown> };
  };
}

/** Probe an optional migration by its table name without reading table data. */
export async function hasSqliteTable(
  db: SqliteSchemaReader,
  name: string,
): Promise<boolean> {
  return Boolean(
    await db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1")
      .bind(name)
      .first(),
  );
}
