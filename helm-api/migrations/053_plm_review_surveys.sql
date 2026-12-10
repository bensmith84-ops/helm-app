-- Customer surveys on a review card: one summary per survey (counts, shares,
-- scores and scrubbed open-ended quotes, built in the browser from the export).
-- No respondent-level data (emails, IP addresses, IDs) is stored.
ALTER TABLE plm_review_products ADD COLUMN IF NOT EXISTS surveys jsonb NOT NULL DEFAULT '[]'::jsonb;
