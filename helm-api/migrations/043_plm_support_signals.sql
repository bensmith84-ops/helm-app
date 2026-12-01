-- PLM Reviews: support tickets (Gorgias) as a review source.
-- Each ticket keeps only the customer's first few messages (redacted: no emails,
-- phone numbers or card-like numbers) and the satisfaction-survey score and
-- comment. An AI pass decides whether the ticket is product feedback and which
-- product and issue it is about; product feedback matched to one of our cards is
-- published to plm_reviews (source 'cx', external_id 'gorgias-<ticket id>').
CREATE TABLE IF NOT EXISTS plm_support_tickets (
  org_id           uuid NOT NULL,
  source           text NOT NULL DEFAULT 'gorgias',
  ticket_id        bigint NOT NULL,
  first_at         timestamptz,
  channel          text,
  msgs             jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{id, at, text}] earliest customer messages, max 4
  csat_score       integer,
  csat_comment     text,
  status           text NOT NULL DEFAULT 'pending',      -- pending | done | error
  product_feedback boolean,
  category         text,
  product          text,
  issue            text,
  sentiment        text,
  summary          text,
  quote            text,
  card_id          uuid REFERENCES plm_review_products(id) ON DELETE SET NULL,
  classified_at    timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, source, ticket_id)
);
CREATE INDEX IF NOT EXISTS plm_support_tickets_pending_idx ON plm_support_tickets (org_id, status, first_at DESC);
CREATE INDEX IF NOT EXISTS plm_support_tickets_fb_idx ON plm_support_tickets (org_id, category) WHERE product_feedback;

CREATE TABLE IF NOT EXISTS plm_sync_state (
  org_id       uuid NOT NULL,
  source       text NOT NULL,
  state        jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_result  jsonb,
  last_run_at  timestamptz,
  locked_until timestamptz,
  PRIMARY KEY (org_id, source)
);

-- Merge two message lists: unique by id, earliest first, at most 4.
CREATE OR REPLACE FUNCTION plm_merge_msgs(a jsonb, b jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $f$
  SELECT coalesce(jsonb_agg(m ORDER BY m->>'at'), '[]'::jsonb) FROM (
    SELECT m FROM (
      SELECT DISTINCT ON (m->>'id') m FROM jsonb_array_elements(coalesce(a, '[]'::jsonb) || coalesce(b, '[]'::jsonb)) m ORDER BY m->>'id'
    ) d ORDER BY m->>'at' LIMIT 4
  ) x
$f$;

CREATE OR REPLACE VIEW plm_support_summary WITH (security_invoker = true) AS
  SELECT org_id, source, category,
         count(*)::int AS feedback_n,
         count(card_id)::int AS on_card_n,
         count(*) FILTER (WHERE sentiment = 'negative')::int AS negative_n,
         min(first_at) AS earliest, max(first_at) AS latest
    FROM plm_support_tickets WHERE product_feedback GROUP BY org_id, source, category;

ALTER TABLE plm_support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE plm_sync_state ENABLE ROW LEVEL SECURITY;
DO $p$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_support_tickets' AND policyname = 'org_iso_plm_support_tickets') THEN
    CREATE POLICY org_iso_plm_support_tickets ON plm_support_tickets FOR SELECT USING (org_id = (SELECT active_org()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_sync_state' AND policyname = 'org_iso_plm_sync_state') THEN
    CREATE POLICY org_iso_plm_sync_state ON plm_sync_state FOR SELECT USING (org_id = (SELECT active_org()));
  END IF;
END $p$;
-- Written only by helm-api's sync; the app reads.
REVOKE ALL ON plm_support_tickets, plm_sync_state, plm_support_summary FROM PUBLIC, anon;
GRANT SELECT ON plm_support_tickets, plm_sync_state, plm_support_summary TO authenticated;

-- Card stats: count rated reviews and support tickets separately (tickets have no star rating).
CREATE OR REPLACE VIEW plm_review_product_stats WITH (security_invoker = true) AS
  SELECT product_id, org_id, count(*)::int AS n, round(avg(rating), 2) AS avg_rating,
         count(*) FILTER (WHERE rating <= 2)::int AS low_n, count(*) FILTER (WHERE rating >= 4)::int AS high_n,
         max(reviewed_at) AS latest, array_agg(DISTINCT source) AS sources,
         count(rating)::int AS rated_n, count(*) FILTER (WHERE source = 'cx')::int AS cx_n
    FROM plm_reviews GROUP BY product_id, org_id;
