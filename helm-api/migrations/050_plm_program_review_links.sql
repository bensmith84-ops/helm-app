-- Link review product cards (ours and competitors') to PLM programs. A card can
-- belong to several programs (a competitor is often the benchmark for more than
-- one), and a program can have many cards. Whether a card counts as ours or a
-- competitor comes from the card itself (plm_review_products.is_ours).
CREATE TABLE IF NOT EXISTS plm_program_review_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL,
  program_id  uuid NOT NULL,
  product_id  uuid NOT NULL REFERENCES plm_review_products(id) ON DELETE CASCADE,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (program_id, product_id)
);
CREATE INDEX IF NOT EXISTS plm_program_review_links_prod_idx ON plm_program_review_links (org_id, product_id);

-- Carry over the single program each card could already be linked to.
INSERT INTO plm_program_review_links (org_id, program_id, product_id, created_by)
SELECT org_id, program_id, id, created_by FROM plm_review_products WHERE program_id IS NOT NULL
ON CONFLICT (program_id, product_id) DO NOTHING;

ALTER TABLE plm_program_review_links ENABLE ROW LEVEL SECURITY;
DO $p$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_program_review_links' AND policyname = 'org_iso_plm_program_review_links') THEN
    CREATE POLICY org_iso_plm_program_review_links ON plm_program_review_links FOR ALL USING (org_id = (SELECT active_org())) WITH CHECK (org_id = (SELECT active_org()));
  END IF;
END $p$;
REVOKE ALL ON plm_program_review_links FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON plm_program_review_links TO authenticated;
