-- PLM work: tasks suggested for a program (by Copilot, gate reviews, artwork
-- reviews, issues and failed tests) waiting for a person to accept or dismiss,
-- and who owns each role by default so checklist tasks arrive assigned.
CREATE TABLE IF NOT EXISTS plm_task_suggestions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL,
  program_id  uuid NOT NULL,
  title       text NOT NULL,
  description text,
  why         text,
  role        text,
  stage       text,
  priority    text NOT NULL DEFAULT 'medium',
  due_date    date,
  assignee_id uuid,
  source      text NOT NULL DEFAULT 'ai',      -- ai | gate | packaging | issue | test | copilot | manual
  source_ref  text,                            -- what raised it, so it's only suggested once
  status      text NOT NULL DEFAULT 'pending', -- pending | accepted | dismissed
  task_id     uuid,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  decided_by  uuid,
  decided_at  timestamptz,
  UNIQUE (program_id, source_ref)
);
CREATE INDEX IF NOT EXISTS plm_task_suggestions_program_idx ON plm_task_suggestions (program_id, status);

CREATE TABLE IF NOT EXISTS plm_role_owners (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id     uuid NOT NULL,
  role       text NOT NULL,
  user_id    uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, role)
);

ALTER TABLE plm_task_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE plm_role_owners ENABLE ROW LEVEL SECURITY;
DO $p$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_task_suggestions' AND policyname = 'org_iso_plm_task_suggestions') THEN
    CREATE POLICY org_iso_plm_task_suggestions ON plm_task_suggestions FOR ALL USING (org_id = (SELECT active_org())) WITH CHECK (org_id = (SELECT active_org()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_role_owners' AND policyname = 'org_iso_plm_role_owners') THEN
    CREATE POLICY org_iso_plm_role_owners ON plm_role_owners FOR ALL USING (org_id = (SELECT active_org())) WITH CHECK (org_id = (SELECT active_org()));
  END IF;
END $p$;
REVOKE ALL ON plm_task_suggestions, plm_role_owners FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON plm_task_suggestions, plm_role_owners TO authenticated;
