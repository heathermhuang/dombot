-- One renewal quote step owns its writes across self-hosted Worker isolates.
CREATE TABLE IF NOT EXISTS renewal_pricing_lease (
  slot INTEGER PRIMARY KEY CHECK (slot = 1),
  token TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
