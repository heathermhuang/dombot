-- Legacy authorizations, codes and grants cannot acquire elevated privileges.
-- Old writers receive version 0, including when rolling back during a rollout.
ALTER TABLE mcp_authorizations ADD COLUMN consent_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mcp_grants ADD COLUMN consent_version INTEGER NOT NULL DEFAULT 0;
