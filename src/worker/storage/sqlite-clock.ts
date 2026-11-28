// SQLite expression evaluated by the transaction, in the same epoch milliseconds as persisted deadlines.
export const SQLITE_NOW_MS =
  "CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)";
