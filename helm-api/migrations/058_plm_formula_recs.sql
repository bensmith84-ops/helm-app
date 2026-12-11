-- AI formula recommendations for a product card (used in the full product report):
-- diagnosis of what customers report, formula changes, tests and claims to prove them.
ALTER TABLE plm_review_products ADD COLUMN IF NOT EXISTS formula_recs jsonb;
ALTER TABLE plm_review_products ADD COLUMN IF NOT EXISTS formula_recs_at timestamptz;
