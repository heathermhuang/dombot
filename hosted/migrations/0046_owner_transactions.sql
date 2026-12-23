-- Digests only. Never store registrar requests, authorization codes or names.
-- Reauthentication rotates the session before approval, so a session FK would
-- delete the pending row. Consumption joins the current active session instead.
CREATE TABLE owner_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  session_hash TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  approved_at INTEGER
);
CREATE INDEX owner_transactions_expiry ON owner_transactions(expires_at);
CREATE INDEX owner_transactions_workspace ON owner_transactions(workspace_id);
CREATE TRIGGER revoke_owner_transactions AFTER UPDATE OF mcp_generation ON workspaces
WHEN NEW.mcp_generation <> OLD.mcp_generation
BEGIN
  DELETE FROM owner_transactions WHERE workspace_id=NEW.id;
END;
