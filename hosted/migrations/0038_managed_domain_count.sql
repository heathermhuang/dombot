-- Only the completed aggregate is public. Membership fingerprints are scoped
-- to one scan and erased by cascade when it finishes or the roster changes.
CREATE TABLE managed_domain_total (
  slot INTEGER PRIMARY KEY CHECK(slot=1),
  total INTEGER NOT NULL CHECK(total>=0),
  observed_at INTEGER NOT NULL
);
CREATE TABLE managed_domain_scan (
  id TEXT PRIMARY KEY,
  slot INTEGER NOT NULL UNIQUE DEFAULT 1 CHECK(slot=1),
  roster TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  key_version TEXT NOT NULL,
  progressed_at INTEGER NOT NULL
);
CREATE TABLE managed_domain_seen (
  scan_id TEXT NOT NULL REFERENCES managed_domain_scan(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  PRIMARY KEY(scan_id,fingerprint)
) WITHOUT ROWID;
