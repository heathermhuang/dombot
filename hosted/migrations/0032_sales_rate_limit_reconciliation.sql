DROP INDEX sales_delivery_receipts_ack_due;
CREATE INDEX sales_delivery_receipts_ack_due
 ON sales_delivery_receipts(COALESCE(ack_due_at,updated_at),attempt_key)
 WHERE (state='accepted' OR state='retryable') AND provider_receipt IS NOT NULL
   AND (ack_state='pending' OR ack_state IS NULL);
