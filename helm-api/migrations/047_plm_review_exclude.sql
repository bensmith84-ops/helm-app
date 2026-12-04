-- PLM Reviews: terms or sites to leave out of a product's reviews (e.g. an older
-- product with a similar name). Research skips matching pages and quotes, and
-- the read-out ignores stored reviews that match.
ALTER TABLE plm_review_products ADD COLUMN IF NOT EXISTS exclude_terms jsonb NOT NULL DEFAULT '[]'::jsonb;
