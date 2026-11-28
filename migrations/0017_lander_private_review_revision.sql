-- Recover existing private review revisions from the sealed Sales review.
ALTER TABLE lander_reviewed_listings ADD COLUMN private_operational_revision TEXT;
