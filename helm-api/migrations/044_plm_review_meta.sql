-- Extra review fields from Bazaarvoice: {quality, value, recommended, incentivized, solicited, campaign}.
-- Reviewer name, location, age and gender are deliberately not stored.
ALTER TABLE plm_reviews ADD COLUMN IF NOT EXISTS meta jsonb;
