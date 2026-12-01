-- PLM review intelligence: product cards (ours and competitors'), their reviews from
-- every source, and the AI read-out of each card. Category opportunity runs are
-- stored in plm_agent_runs (kind 'review_opps').
CREATE TABLE IF NOT EXISTS plm_review_products (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL,
  name            text NOT NULL,
  brand           text,
  is_ours         boolean NOT NULL DEFAULT false,
  category        text NOT NULL,           -- laundry_sheets | dish_tabs | stain_remover | toilet | multi_surface | scent_booster | other
  listings        jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{retailer, url, rating, review_count, price}]
  bv_product_id   text,                    -- Bazaarvoice product id (our products)
  asin            text,
  program_id      uuid,                    -- the PLM program this card belongs to, if any
  published_rating numeric,                -- as shown on the retailer, from research
  published_count  integer,
  price_note      text,
  insights        jsonb,                   -- latest AI read-out
  analyzed_at     timestamptz,
  researched_at   timestamptz,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plm_review_products_cat_idx ON plm_review_products (org_id, category);

CREATE TABLE IF NOT EXISTS plm_reviews (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL,
  product_id   uuid NOT NULL REFERENCES plm_review_products(id) ON DELETE CASCADE,
  source       text NOT NULL,              -- bazaarvoice | amazon | walmart | target | csv | web | cx | survey
  external_id  text NOT NULL,
  rating       numeric,
  title        text,
  body         text,
  reviewed_at  date,
  url          text,
  verified     boolean,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, source, external_id)
);
CREATE INDEX IF NOT EXISTS plm_reviews_product_idx ON plm_reviews (product_id, reviewed_at DESC);

CREATE OR REPLACE VIEW plm_review_product_stats WITH (security_invoker = true) AS
  SELECT product_id, org_id, count(*)::int AS n, round(avg(rating), 2) AS avg_rating,
         count(*) FILTER (WHERE rating <= 2)::int AS low_n, count(*) FILTER (WHERE rating >= 4)::int AS high_n,
         max(reviewed_at) AS latest, array_agg(DISTINCT source) AS sources
    FROM plm_reviews GROUP BY product_id, org_id;

ALTER TABLE plm_review_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE plm_reviews ENABLE ROW LEVEL SECURITY;
DO $p$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_review_products' AND policyname = 'org_iso_plm_review_products') THEN
    CREATE POLICY org_iso_plm_review_products ON plm_review_products FOR ALL USING (org_id = (SELECT active_org())) WITH CHECK (org_id = (SELECT active_org()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_reviews' AND policyname = 'org_iso_plm_reviews') THEN
    CREATE POLICY org_iso_plm_reviews ON plm_reviews FOR ALL USING (org_id = (SELECT active_org())) WITH CHECK (org_id = (SELECT active_org()));
  END IF;
END $p$;
REVOKE ALL ON plm_review_products, plm_reviews FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON plm_review_products, plm_reviews TO authenticated;
GRANT SELECT ON plm_review_product_stats TO authenticated;
