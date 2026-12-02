-- PLM lab results: third-party lab reports (stain removal, greying, yellowing...),
-- the products each tested, and every result, so results can be tracked across
-- versions of our products and against competitors.
--   plm_lab_reports  one uploaded report (PDF kept in storage bucket "lab-reports")
--   plm_lab_samples  each product the report tested, matched to a PLM program and
--                    version (ours) and/or a product card (plm_review_products:
--                    competitors, or ours)
--   plm_lab_results  one value: metric x fabric x stain x wash cycle
CREATE TABLE IF NOT EXISTS plm_lab_reports (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL,
  title          text NOT NULL,
  lab            text,
  lab_project_id text,
  report_type    text NOT NULL DEFAULT 'other',  -- stain_removal | greying | yellowing | other
  standard       text,
  conditions     jsonb NOT NULL DEFAULT '{}'::jsonb,
  tested_on      date,
  reported_on    date,
  summary        text,
  file_path      text,
  file_name      text,
  extracted      jsonb,
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plm_lab_reports_org_idx ON plm_lab_reports (org_id, reported_on DESC);

CREATE TABLE IF NOT EXISTS plm_lab_samples (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL,
  report_id      uuid NOT NULL REFERENCES plm_lab_reports(id) ON DELETE CASCADE,
  name           text NOT NULL,                 -- as written in the report
  is_ours        boolean NOT NULL DEFAULT false,
  program_id     uuid,                          -- our PLM program
  version_label  text,                          -- e.g. V-24
  formulation_id uuid,
  product_id     uuid REFERENCES plm_review_products(id) ON DELETE SET NULL,
  lab_code       text,
  lot            text,
  dose           text,
  received_on    date,
  sort           integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plm_lab_samples_report_idx ON plm_lab_samples (report_id);
CREATE INDEX IF NOT EXISTS plm_lab_samples_program_idx ON plm_lab_samples (org_id, program_id);
CREATE INDEX IF NOT EXISTS plm_lab_samples_product_idx ON plm_lab_samples (org_id, product_id);

CREATE TABLE IF NOT EXISTS plm_lab_results (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL,
  report_id  uuid NOT NULL REFERENCES plm_lab_reports(id) ON DELETE CASCADE,
  sample_id  uuid NOT NULL REFERENCES plm_lab_samples(id) ON DELETE CASCADE,
  metric     text NOT NULL,     -- sri | stain_delta_e | redeposition_delta_e | wi | wi_delta | yi | yi_delta | other
  label      text,              -- the lab's own name for the measure, when metric is other
  fabric     text,              -- cotton | poly_cotton | polyester | other
  substrate  text,              -- the fabric as the lab names it
  stain      text,
  cycle      integer,           -- wash cycle; 0 = before washing
  value      numeric NOT NULL,
  std_dev    numeric,
  unit       text
);
CREATE INDEX IF NOT EXISTS plm_lab_results_sample_idx ON plm_lab_results (sample_id);
CREATE INDEX IF NOT EXISTS plm_lab_results_report_idx ON plm_lab_results (report_id);

ALTER TABLE plm_lab_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE plm_lab_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE plm_lab_results ENABLE ROW LEVEL SECURITY;
DO $p$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_lab_reports' AND policyname = 'org_iso_plm_lab_reports') THEN
    CREATE POLICY org_iso_plm_lab_reports ON plm_lab_reports FOR ALL USING (org_id = (SELECT active_org())) WITH CHECK (org_id = (SELECT active_org()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_lab_samples' AND policyname = 'org_iso_plm_lab_samples') THEN
    CREATE POLICY org_iso_plm_lab_samples ON plm_lab_samples FOR ALL USING (org_id = (SELECT active_org())) WITH CHECK (org_id = (SELECT active_org()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_lab_results' AND policyname = 'org_iso_plm_lab_results') THEN
    CREATE POLICY org_iso_plm_lab_results ON plm_lab_results FOR ALL USING (org_id = (SELECT active_org())) WITH CHECK (org_id = (SELECT active_org()));
  END IF;
END $p$;
REVOKE ALL ON plm_lab_reports, plm_lab_samples, plm_lab_results FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON plm_lab_reports, plm_lab_samples, plm_lab_results TO authenticated;
