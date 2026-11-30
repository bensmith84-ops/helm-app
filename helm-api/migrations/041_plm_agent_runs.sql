-- PLM copilot: every AI run on a program (the copilot's plan, an intake brief,
-- a sourcing search) is a row here, so results survive a reload, can be reviewed
-- later and show under "Needs you" until someone reviews them.
CREATE TABLE IF NOT EXISTS plm_agent_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL,
  program_id  uuid,
  kind        text NOT NULL,              -- plan | intake | source_cm | source_rm | source_packaging
  title       text,
  status      text NOT NULL DEFAULT 'running', -- running | done | failed | reviewed | dismissed
  input       jsonb NOT NULL DEFAULT '{}'::jsonb,
  result      jsonb,
  error       text,
  model       text,
  usage       jsonb,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  reviewed_at timestamptz
);
CREATE INDEX IF NOT EXISTS plm_agent_runs_program_idx ON plm_agent_runs (program_id, created_at DESC);
CREATE INDEX IF NOT EXISTS plm_agent_runs_org_idx ON plm_agent_runs (org_id, created_at DESC);
ALTER TABLE plm_agent_runs ENABLE ROW LEVEL SECURITY;
DO $p$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_agent_runs' AND policyname = 'org_iso_plm_agent_runs') THEN
    CREATE POLICY org_iso_plm_agent_runs ON plm_agent_runs FOR ALL
      USING (org_id = (SELECT active_org())) WITH CHECK (org_id = (SELECT active_org()));
  END IF;
END $p$;
REVOKE ALL ON plm_agent_runs FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON plm_agent_runs TO authenticated;
