-- Apply before the generation-aware gateway and tenant. Keep this column and
-- these triggers through rollback. Never restore an older generation or
-- re-enable pre-generation OAuth readers. Re-pair existing local clients.
ALTER TABLE workspaces ADD COLUMN mcp_generation INTEGER NOT NULL DEFAULT 1;
CREATE INDEX mcp_authorizations_user ON mcp_authorizations(user_id);
CREATE INDEX mcp_grants_workspace ON mcp_grants(workspace_id) WHERE revoked_at IS NULL;

-- Both password paths update only on a winning credential/proof comparison.
-- Triggers participate in the same transaction, including notification writes.
CREATE TRIGGER mcp_password_changed AFTER UPDATE OF password_hash ON users
WHEN NEW.password_hash <> OLD.password_hash BEGIN
  UPDATE workspaces SET mcp_generation=mcp_generation+1 WHERE id=NEW.workspace_id;
END;
CREATE TRIGGER mcp_passkey_removed AFTER DELETE ON passkeys BEGIN
  UPDATE workspaces SET mcp_generation=mcp_generation+1
  WHERE id=(SELECT workspace_id FROM users WHERE id=OLD.user_id);
END;

CREATE TRIGGER mcp_revoke_generation AFTER UPDATE OF mcp_generation ON workspaces
WHEN NEW.mcp_generation <> OLD.mcp_generation BEGIN
  UPDATE mcp_grants SET revoked_at=unixepoch()*1000
  WHERE workspace_id=NEW.id AND revoked_at IS NULL;
  DELETE FROM mcp_authorizations WHERE user_id IN
    (SELECT id FROM users WHERE workspace_id=NEW.id);
END;

-- A missing response leaves MCP closed until a subsequent authenticated
-- replacement is acknowledged. An older request cannot clear a newer hold.
ALTER TABLE workspaces ADD COLUMN mcp_rotating TEXT;
