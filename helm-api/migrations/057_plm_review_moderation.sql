-- Reviews that were rejected or are pending moderation (e.g. on Bazaarvoice) are
-- kept as customer feedback but never counted as published reviews.
--   plm_reviews.moderation: NULL or 'approved' = published; 'rejected' | 'pending' = not published
ALTER TABLE plm_reviews ADD COLUMN IF NOT EXISTS moderation text;

-- Card stats: the published figures stay as they were (n still counts everything
-- stored); unpublished reviews and all-feedback figures are added at the end.
CREATE OR REPLACE VIEW plm_review_product_stats WITH (security_invoker = true) AS
  SELECT product_id, org_id, count(*)::int AS n,
         round(avg(rating) FILTER (WHERE moderation IS NULL OR moderation = 'approved'), 2) AS avg_rating,
         count(*) FILTER (WHERE rating <= 2 AND (moderation IS NULL OR moderation = 'approved'))::int AS low_n,
         count(*) FILTER (WHERE rating >= 4 AND (moderation IS NULL OR moderation = 'approved'))::int AS high_n,
         max(reviewed_at) AS latest, array_agg(DISTINCT source) AS sources,
         count(rating) FILTER (WHERE moderation IS NULL OR moderation = 'approved')::int AS rated_n,
         count(*) FILTER (WHERE source = 'cx')::int AS cx_n,
         count(*) FILTER (WHERE moderation IN ('rejected', 'pending'))::int AS unpub_n,
         round(avg(rating), 2) AS all_avg,
         count(*) FILTER (WHERE rating <= 2)::int AS all_low_n,
         count(rating)::int AS all_rated_n
    FROM plm_reviews GROUP BY product_id, org_id;
GRANT SELECT ON plm_review_product_stats TO authenticated;
