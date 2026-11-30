CREATE TABLE empty_portfolio_reminders (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email_hash TEXT NOT NULL,
  opted_in_at INTEGER NOT NULL,
  next_check_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','checking','sending','sent','complete','opted-out','uncertain')),
  lease TEXT,
  lease_until INTEGER,
  provider_receipt TEXT
);
CREATE INDEX empty_portfolio_reminders_due ON empty_portfolio_reminders(state,next_check_at,user_id);
