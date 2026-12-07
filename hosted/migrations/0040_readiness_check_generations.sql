CREATE TABLE readiness_check_generations (
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 domain TEXT NOT NULL, goal TEXT NOT NULL, generation TEXT NOT NULL,
 current_check INTEGER NOT NULL DEFAULT 1 CONSTRAINT readiness_check_current CHECK(current_check=1),
 PRIMARY KEY(workspace_id,domain,goal)
);
CREATE TRIGGER readiness_revision_changed AFTER UPDATE OF revision ON public_domain_routes
WHEN OLD.revision<>NEW.revision
BEGIN
 DELETE FROM readiness_check_generations WHERE workspace_id=OLD.workspace_id AND domain=OLD.domain AND goal='sale';
 DELETE FROM readiness_results WHERE workspace_id=OLD.workspace_id AND domain=OLD.domain AND goal='sale';
END;

CREATE TRIGGER readiness_revoke_withdrawn_check AFTER UPDATE OF state,workspace_id ON public_domain_routes
WHEN NEW.state IN ('hold','tombstone') OR NEW.workspace_id<>OLD.workspace_id
BEGIN
 DELETE FROM readiness_check_generations WHERE workspace_id=OLD.workspace_id AND domain=OLD.domain AND goal='sale';
END;
CREATE TRIGGER readiness_revoke_lost_check AFTER UPDATE OF status ON sales_domain_controls
WHEN NEW.status IN ('lost','recovering')
BEGIN
 DELETE FROM readiness_check_generations WHERE workspace_id=NEW.workspace_id AND domain=NEW.domain AND goal='sale';
END;
