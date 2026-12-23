-- Apply with OAuth ingress paused, before deploying scoped readers.
-- A pre-generation reader can still look up these keys by their old names.
-- Leave registered clients, other namespaces and scoped generations intact.
DELETE FROM docs
 WHERE ns = 'mcp'
   AND (key GLOB 'token:*' OR key GLOB 'pending:*' OR key GLOB 'code:*');
