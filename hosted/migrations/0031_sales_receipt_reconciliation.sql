ALTER TABLE sales_delivery_receipts ADD COLUMN ack_state TEXT
  CHECK(ack_state IN ('pending','acknowledged','rejected'));
ALTER TABLE sales_delivery_receipts ADD COLUMN ack_due_at INTEGER;

CREATE INDEX sales_delivery_receipts_ack_due
 ON sales_delivery_receipts(COALESCE(ack_due_at,updated_at),attempt_key)
 WHERE state='accepted' AND provider_receipt IS NOT NULL
   AND (ack_state='pending' OR ack_state IS NULL);
