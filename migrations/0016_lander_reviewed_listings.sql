-- Private lookup of the Sales revisions committed by a sealed Lander plan.
CREATE TABLE lander_reviewed_listings (
  job_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  generation TEXT NOT NULL,
  item_digest TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  draft_revision TEXT NOT NULL,
  publication_revision TEXT NOT NULL,
  publication_review_id TEXT,
  PRIMARY KEY(job_id, ordinal),
  FOREIGN KEY(job_id, ordinal) REFERENCES lander_items(job_id, ordinal) ON DELETE CASCADE
);
