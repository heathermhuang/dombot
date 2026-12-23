-- Cover rolling registration counts, per-client admission and client pruning.
CREATE INDEX mcp_clients_created_at ON mcp_clients(created_at);
CREATE INDEX mcp_authorizations_by_client ON mcp_authorizations(client_id,user_id,expires_at);
