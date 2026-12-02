CREATE TABLE summit_lifetime_access (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  claimed_at INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('banner','flyer','direct','private'))
);
CREATE TABLE summit_daily_activity (
  day TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('banner','flyer','direct')),
  visits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source)
);
