-- Amazon's review topics for a product card (Customer Feedback API, directly or via Helium 10):
-- positive and negative topics with share of reviews, star-rating impact, snippets and trends.
ALTER TABLE plm_review_products ADD COLUMN IF NOT EXISTS amazon_insights jsonb;
ALTER TABLE plm_review_products ADD COLUMN IF NOT EXISTS amazon_insights_at timestamptz;
