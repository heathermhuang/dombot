-- No domains, request bodies, network identifiers or credentials.
CREATE TABLE portfolio_activity (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day INTEGER NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('open','import','registrar','record','setup_error','import_error')),
  hits INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(user_id,day,action)
);
CREATE INDEX portfolio_activity_day ON portfolio_activity(day,action);
CREATE TABLE activity_coverage (started INTEGER NOT NULL);
INSERT INTO activity_coverage VALUES (unixepoch()*1000);
