-- A provider write can succeed even if its response is lost. Keep the exact
-- listing attempt outside backup/import state so the UI can reconcile safely.
CREATE TABLE IF NOT EXISTS sale_dns_attempts (
  listing_id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL,
  record_key TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('submitting', 'accepted', 'uncertain', 'observed'))
);
