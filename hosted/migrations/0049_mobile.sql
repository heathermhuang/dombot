-- Phone sessions are scoped to their authorizing session and expire with it.
CREATE TABLE mobile_devices (
 id TEXT PRIMARY KEY,
 session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
 challenge TEXT,
 code_hash TEXT UNIQUE,
 expires INTEGER NOT NULL,
 token_hash TEXT UNIQUE,
 push_token TEXT UNIQUE,
 preferences TEXT,
 enrolled INTEGER NOT NULL DEFAULT 0,
 next_check INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX mobile_due ON mobile_devices(next_check) WHERE push_token IS NOT NULL;
CREATE INDEX mobile_session ON mobile_devices(session_hash);
CREATE TABLE mobile_deliveries (
 device TEXT NOT NULL REFERENCES mobile_devices(id) ON DELETE CASCADE,
 event TEXT NOT NULL,
 category TEXT NOT NULL,
 state TEXT NOT NULL,
 ticket TEXT,
 updated INTEGER NOT NULL,
 PRIMARY KEY(device,event)
);
CREATE INDEX mobile_receipts ON mobile_deliveries(state,updated);
