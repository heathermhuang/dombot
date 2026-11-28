-- A tenant deletion acknowledges only restoration of the retained Lander job.
CREATE TABLE lander_listing_retirements (
  job_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  generation TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  domain_hash TEXT NOT NULL,
  PRIMARY KEY (job_id, ordinal, generation),
  FOREIGN KEY (job_id, ordinal) REFERENCES lander_items(job_id, ordinal) ON DELETE CASCADE
);
