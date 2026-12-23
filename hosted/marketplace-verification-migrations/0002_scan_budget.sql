-- Scanner Worker only. Apply before enabling the metered reader.
CREATE TABLE scanner_budget (
  minute INTEGER NOT NULL,
  scope TEXT NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (minute, scope)
) WITHOUT ROWID;

-- Each successful target reservation increments the global counter in
-- the same statement. Denied targets never consume additional global units.
CREATE TRIGGER scanner_meter AFTER INSERT ON scanner_budget
WHEN NEW.scope <> '*' BEGIN
  INSERT INTO scanner_budget (minute,scope,attempts) VALUES (NEW.minute,'*',1)
  ON CONFLICT(minute,scope) DO UPDATE SET attempts=attempts+1;
END;

CREATE TRIGGER scanner_prune AFTER INSERT ON scanner_budget
WHEN NEW.scope = '*' BEGIN
  DELETE FROM scanner_budget WHERE minute < NEW.minute - 1;
END;
