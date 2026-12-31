-- Replace the fixed 0021 CHECK while retaining existing grant values.
-- No old record acquires refresh permission. New scopes use canonical order.
ALTER TABLE mcp_authorizations RENAME COLUMN scope TO prior_scope;
ALTER TABLE mcp_authorizations ADD COLUMN scope TEXT NOT NULL DEFAULT 'portfolio:read' CHECK(scope IN ('portfolio:read','portfolio:sync','domains:write','portfolio:read portfolio:sync','portfolio:read domains:write','portfolio:sync domains:write','portfolio:read portfolio:sync domains:write','domains:spend','portfolio:read domains:spend','domains:write domains:spend','portfolio:read domains:write domains:spend'));
UPDATE mcp_authorizations SET scope=prior_scope;
ALTER TABLE mcp_authorizations DROP COLUMN prior_scope;
ALTER TABLE mcp_grants RENAME COLUMN scope TO prior_scope;
ALTER TABLE mcp_grants ADD COLUMN scope TEXT NOT NULL DEFAULT 'portfolio:read' CHECK(scope IN ('portfolio:read','portfolio:sync','domains:write','portfolio:read portfolio:sync','portfolio:read domains:write','portfolio:sync domains:write','portfolio:read portfolio:sync domains:write','domains:spend','portfolio:read domains:spend','domains:write domains:spend','portfolio:read domains:write domains:spend'));
UPDATE mcp_grants SET scope=prior_scope;
ALTER TABLE mcp_grants DROP COLUMN prior_scope;
