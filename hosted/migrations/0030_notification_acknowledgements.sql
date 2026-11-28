ALTER TABLE notification_attempts ADD COLUMN ack_state TEXT
  CHECK(ack_state IN ('pending','acknowledged','rejected'));
ALTER TABLE notification_attempts ADD COLUMN ack_due_at INTEGER;

-- These legacy states came from the provider path. Older suppressed and unknown
-- states also include attempts that never reached the provider.
UPDATE notification_attempts SET ack_state='pending',ack_due_at=updated_at
 WHERE state IN ('accepted','retryable','failed');

CREATE INDEX notification_attempts_ack_due
 ON notification_attempts(COALESCE(ack_due_at,updated_at),attempt_id)
 WHERE (ack_state='pending' AND state IN ('accepted','retryable','failed','suppressed','unknown'))
    OR (ack_state IS NULL AND state IN ('accepted','retryable','failed'));
