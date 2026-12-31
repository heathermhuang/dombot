-- Rollback readers do not check consent_version. Remove their outstanding
-- exchange state and make their elevated grants durably non-redeemable.
DELETE FROM mcp_authorizations WHERE consent_version = 0;
UPDATE mcp_grants SET revoked_at = unixepoch() * 1000
 WHERE consent_version = 0 AND scope <> 'portfolio:read' AND revoked_at IS NULL;
