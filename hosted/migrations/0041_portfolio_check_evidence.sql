-- Owner-only, last observed evidence. Existing readiness observations keep their
-- status until another check supplies an actual numerator and denominator.
CREATE TABLE portfolio_check_evidence (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('website','dns')),
  checked_at INTEGER NOT NULL,
  fingerprint TEXT,
  passed INTEGER,
  total INTEGER,
  dns_status TEXT,
  PRIMARY KEY(workspace_id,domain,kind)
);
