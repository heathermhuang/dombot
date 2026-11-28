ALTER TABLE sales_delivery_receipts ADD COLUMN admission_decision TEXT
  CHECK(admission_decision IS NULL OR (
    admission_decision='suppressed-before-send' AND state='suppressed' AND provider_receipt IS NULL
  ));

DROP INDEX sales_delivery_receipts_ack_due;
CREATE INDEX sales_delivery_receipts_ack_due
 ON sales_delivery_receipts(COALESCE(ack_due_at,updated_at),attempt_key)
 WHERE (provider_receipt IS NOT NULL OR admission_decision IS NOT NULL)
   AND (ack_state='pending' OR ack_state IS NULL);
