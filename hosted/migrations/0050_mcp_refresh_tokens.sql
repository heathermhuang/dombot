CREATE TABLE mcp_refresh_tokens (
  token_hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL REFERENCES mcp_grants(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  consumed_by TEXT
);

CREATE INDEX mcp_refresh_tokens_expiry ON mcp_refresh_tokens(expires_at);
CREATE UNIQUE INDEX mcp_refresh_tokens_active
  ON mcp_refresh_tokens(grant_id) WHERE consumed_by IS NULL;
