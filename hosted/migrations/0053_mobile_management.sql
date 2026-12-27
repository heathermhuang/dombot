CREATE TABLE mobile_change_approvals (
  id TEXT PRIMARY KEY,
  device TEXT NOT NULL REFERENCES mobile_devices(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  summary TEXT NOT NULL,
  expires INTEGER NOT NULL,
  approved INTEGER,
  approved_session TEXT
);
CREATE INDEX mobile_change_approval_expiry ON mobile_change_approvals(expires);

CREATE TABLE mobile_registrar_pending (
  workspace_id TEXT NOT NULL,
  holding TEXT NOT NULL,
  kind TEXT NOT NULL,
  attempt TEXT NOT NULL,
  expected TEXT NOT NULL,
  started INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, holding, kind)
);

ALTER TABLE mobile_devices ADD COLUMN management_access INTEGER NOT NULL DEFAULT 0 CHECK(management_access IN (0,1));
