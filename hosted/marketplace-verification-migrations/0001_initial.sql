CREATE TABLE IF NOT EXISTS marketplace_browser_budget (
  day TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL CHECK (attempts > 0)
);

CREATE TABLE IF NOT EXISTS marketplace_browser_offers (
  marketplace TEXT NOT NULL,
  domain TEXT NOT NULL,
  checked_at INTEGER NOT NULL,
  currency TEXT NOT NULL,
  amount TEXT NOT NULL,
  PRIMARY KEY (marketplace, domain)
);
