-- Owner-scoped observations. Analytics retain milestones, never probe bodies or TXT data.
CREATE TABLE readiness_results (
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, domain TEXT NOT NULL,
 sitemap_urls TEXT, keep_restriction INTEGER NOT NULL DEFAULT 0,draft_revision TEXT, goal TEXT NOT NULL CHECK(goal IN ('sale','website')), revision TEXT,
 outcome TEXT NOT NULL, checked_at INTEGER NOT NULL, fingerprint TEXT NOT NULL,
 dns_state TEXT, route_type TEXT, website_check TEXT,
 PRIMARY KEY(workspace_id,domain,goal)
);
CREATE TABLE readiness_milestones (
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, domain TEXT NOT NULL,
 path TEXT NOT NULL, started_at INTEGER NOT NULL, verified_at INTEGER,
 route_type TEXT, PRIMARY KEY(workspace_id,domain,path)
);
CREATE TABLE readiness_monitors (
 workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, domain TEXT NOT NULL,
 goal TEXT NOT NULL, revision TEXT, baseline TEXT NOT NULL, next_check_at INTEGER NOT NULL,
 generation TEXT NOT NULL, candidate TEXT, failures INTEGER NOT NULL DEFAULT 0,
 keep_restriction INTEGER NOT NULL DEFAULT 0, notice TEXT, digest INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(workspace_id,domain,goal)
);
CREATE INDEX readiness_monitor_due ON readiness_monitors(next_check_at);

-- Only mature entry cohorts contribute to the seven-day completion rate.
CREATE VIEW readiness_handoff_metrics AS
WITH cohort AS (
 SELECT started_at, verified_at FROM readiness_milestones
 WHERE path='sale' AND started_at <= (unixepoch()*1000 - 604800000)
), completed AS (
 SELECT verified_at-started_at AS elapsed_ms,
 row_number() OVER (ORDER BY verified_at-started_at) AS n,
 count(*) OVER () AS total FROM cohort
 WHERE verified_at BETWEEN started_at AND started_at+604800000
)
SELECT (SELECT count(*) FROM cohort) AS portfolios_started,
 (SELECT count(*) FROM completed) AS portfolios_verified,
 (SELECT count(*) FROM completed)*1.0/nullif((SELECT count(*) FROM cohort),0) AS seven_day_completion,
 (SELECT avg(elapsed_ms) FROM completed WHERE n IN ((total+1)/2,(total+2)/2)) AS median_elapsed_ms;
CREATE VIEW readiness_fix_metrics AS
WITH domains AS (
 SELECT workspace_id,domain,CASE WHEN path LIKE 'website-%' THEN 'website' ELSE path END AS setup_path,
 max(verified_at IS NOT NULL) AS completed
 FROM readiness_milestones WHERE domain<>'' GROUP BY workspace_id,domain,setup_path
)
SELECT setup_path,count(*) AS domains_started,sum(completed) AS domains_verified,avg(completed) AS completion
FROM domains GROUP BY setup_path;

CREATE TRIGGER readiness_route_withdrawn AFTER UPDATE OF state,workspace_id ON public_domain_routes
WHEN NEW.state IN ('hold','tombstone') OR NEW.workspace_id<>OLD.workspace_id
BEGIN
 DELETE FROM readiness_results WHERE workspace_id=OLD.workspace_id AND domain=OLD.domain AND goal='sale';
 DELETE FROM readiness_monitors WHERE workspace_id=OLD.workspace_id AND domain=OLD.domain AND goal='sale';
END;
CREATE TRIGGER readiness_control_lost AFTER UPDATE OF status ON sales_domain_controls
WHEN NEW.status IN ('lost','recovering')
BEGIN
 DELETE FROM readiness_results WHERE workspace_id=NEW.workspace_id AND domain=NEW.domain AND goal='sale';
 DELETE FROM readiness_monitors WHERE workspace_id=NEW.workspace_id AND domain=NEW.domain AND goal='sale';
END;
