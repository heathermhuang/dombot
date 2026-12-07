-- Empty until the operator enables this deployment's private alert destination.
CREATE TABLE ops_telegram_settings (id INTEGER PRIMARY KEY CHECK(id=1), unhealthy INTEGER NOT NULL DEFAULT 0);
CREATE TABLE ops_telegram_events (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
 detail TEXT, at INTEGER NOT NULL, due INTEGER NOT NULL DEFAULT 0, lease TEXT,
 attempts INTEGER NOT NULL DEFAULT 0, delivered INTEGER, receipt INTEGER
);
CREATE INDEX ops_telegram_due ON ops_telegram_events(due,at) WHERE delivered IS NULL;
CREATE TABLE ops_telegram_domain_watch (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, next_check INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX ops_telegram_watch_due ON ops_telegram_domain_watch(next_check);
CREATE TRIGGER ops_telegram_claim AFTER INSERT ON summit_lifetime_access
 WHEN EXISTS(SELECT 1 FROM ops_telegram_settings WHERE id=1)
 BEGIN INSERT INTO ops_telegram_events(id,kind,user_id,detail,at)
 VALUES('claim:'||NEW.user_id,'claim',NEW.user_id,NEW.source,NEW.claimed_at); END;
CREATE TRIGGER ops_telegram_incident AFTER INSERT ON sync_monitor_alerts
 WHEN NEW.kind IN ('failure','recovery','gap','unavailable','available') AND EXISTS(SELECT 1 FROM ops_telegram_settings WHERE id=1)
 BEGIN INSERT OR IGNORE INTO ops_telegram_events(id,kind,detail,at)
 VALUES('ops:'||NEW.id,'ops',NEW.kind,NEW.at); END;
CREATE TRIGGER ops_telegram_watch AFTER INSERT ON ops_telegram_events WHEN NEW.kind='signup'
 BEGIN INSERT OR IGNORE INTO ops_telegram_domain_watch(user_id) VALUES(NEW.user_id); END;
CREATE TRIGGER ops_telegram_health AFTER UPDATE OF unhealthy ON ops_telegram_settings WHEN NEW.unhealthy<>OLD.unhealthy
 BEGIN INSERT INTO ops_telegram_events(id,kind,detail,at)
 VALUES('health:'||hex(randomblob(16)),'health',CASE WHEN NEW.unhealthy=1 THEN 'failure' ELSE 'recovery' END,unixepoch()*1000); END;
