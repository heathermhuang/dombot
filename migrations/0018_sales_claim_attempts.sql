-- A lease issued by the previous engine already reserved an attempt.
ALTER TABLE sales_outbox ADD COLUMN claim_attempt_lease TEXT;
