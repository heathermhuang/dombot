const INSERT_COLUMNS = {
  sale_drafts: [
    'id',
    'domain_hash',
    'revision',
    'operational_revision',
    'availability',
    'sealed',
    'updated_at',
    'mode',
    'uses_portfolio',
    'source_price_hash',
  ],
  sale_destinations: ['id', 'revision', 'sealed'],
  sales_leads: [
    'id',
    'listing_id',
    'request_hash',
    'payload_hash',
    'email_hash',
    'revision',
    'verification',
    'status',
    'created_at',
    'updated_at',
    'follow_up_at',
    'sealed',
  ],
  sales_messages: [
    'id',
    'lead_id',
    'request_hash',
    'payload_hash',
    'direction',
    'created_at',
    'sealed',
    'sequence',
  ],
  sales_events: [
    'id',
    'listing_id',
    'lead_id',
    'kind',
    'created_at',
    'sealed',
    'reconciled_at',
    'provenance',
  ],
  sales_suppression: ['email_hash', 'expires_at', 'sealed'],
  sales_journey_daily: ['day', 'listing_id', 'event', 'count'],
} as const;

export type SalesBackupTable = keyof typeof INSERT_COLUMNS;
type SqlValue = string | number | null;
type BoundRow<Columns extends readonly string[]> = {
  [Index in keyof Columns]: SqlValue;
};
export type SalesRestoreRow<Table extends SalesBackupTable> = BoundRow<
  (typeof INSERT_COLUMNS)[Table]
>;

/** Prepare bounded SQL inserts and commit the replacement in one D1 batch. */
export class SalesRestoreBatch {
  private readonly writes: D1PreparedStatement[] = [];

  constructor(private readonly db: D1Database) {}

  addArchive(id: string, sealed: string, restoredAt: number): void {
    this.writes.push(
      this.db
        .prepare(
          'INSERT INTO lander_recovery_archive(id,sealed,restored_at) VALUES(?,?,?)',
        )
        .bind(id, sealed, restoredAt),
    );
  }

  addShop(revision: string, sealed: string): void {
    this.writes.push(
      this.db
        .prepare(
          "INSERT INTO sales_shop(id,revision,sealed) VALUES('main',?,?)",
        )
        .bind(revision, sealed),
    );
  }

  addRows<Table extends SalesBackupTable>(
    table: Table,
    rows: readonly SalesRestoreRow<Table>[],
  ): void {
    this.writes.push(...rowInserts(this.db, table, rows));
  }

  async replace(
    connectionsReady: boolean,
    journeyTables: boolean,
  ): Promise<void> {
    // Every payload and row is validated and resealed before the one atomic replacement.
    await this.db.batch([
      ...(connectionsReady
        ? (
            [
              'lander_domain_locks',
              'lander_jobs',
              'lander_recovery_archive',
            ] as const
          ).map((table) => this.db.prepare(`DELETE FROM ${table}`))
        : []),
      ...(
        [
          'sales_events',
          ...(journeyTables
            ? (['sales_journey_daily', 'sales_journey_receipts'] as const)
            : []),
          'sales_leads',
          'sales_reviews',
          'sales_shop_reviews',
          'sales_jobs',
          'sales_shop',
          'sales_host_bindings',
          'sale_drafts',
          'sale_destinations',
          'sales_abuse',
          'sales_suppression',
        ] as const
      ).map((table) => this.db.prepare(`DELETE FROM ${table}`)),
      ...this.writes,
    ]);
  }
}

/** Bound UTF-8 JSON payloads before handing them to D1. */
function rowInserts<Table extends SalesBackupTable>(
  db: D1Database,
  table: Table,
  rows: readonly SalesRestoreRow<Table>[],
): D1PreparedStatement[] {
  const columns = INSERT_COLUMNS[table];
  const result: D1PreparedStatement[] = [],
    encoder = new TextEncoder();
  let parts: string[] = [],
    bytes = 2;
  const flush = () => {
    if (!parts.length) return;
    result.push(
      db
        .prepare(
          `INSERT INTO ${table} (${columns.join(',')}) SELECT ${columns.map((_, i) => `json_extract(value,'$[${i}]')`).join(',')} FROM json_each(?)`,
        )
        .bind('[' + parts.join(',') + ']'),
    );
    parts = [];
    bytes = 2;
  };
  for (const row of rows) {
    const part = JSON.stringify(row),
      size = encoder.encode(part).byteLength;
    if (size > 750000) throw new Error('A sales backup row is too large.');
    if (bytes + size + 1 > 750000) flush();
    parts.push(part);
    bytes += size + 1;
  }
  flush();
  return result;
}
