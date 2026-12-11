-- PLM packaging: artwork for labels, cartons, pouches and other components,
-- each with numbered versions (files kept in storage bucket "packaging-artwork"),
-- pinned review comments and per-reviewer approvals.
--   plm_pack_items      one packaging component, e.g. "Pure Clean dish tabs – front label (US)"
--   plm_pack_versions   v1, v2 … of its artwork file, with what changed and a status
--   plm_pack_comments   comments on a version, optionally pinned to a spot on a page
--   plm_pack_approvals  each reviewer's decision on a version
CREATE TABLE IF NOT EXISTS plm_pack_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL,
  program_id      uuid,
  name            text NOT NULL,
  sku             text,
  component       text NOT NULL DEFAULT 'label',   -- label | carton | pouch | box | insert | sticker | shipper | dieline | other
  market          text,                            -- US | CA | UK | EU | AU | global
  status          text NOT NULL DEFAULT 'draft',   -- draft | in_review | changes_requested | approved | released | archived
  current_version int NOT NULL DEFAULT 0,
  owner_id        uuid,
  due_date        date,
  notes           text,
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plm_pack_items_org_idx ON plm_pack_items (org_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS plm_pack_items_program_idx ON plm_pack_items (program_id);

CREATE TABLE IF NOT EXISTS plm_pack_versions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id       uuid NOT NULL,
  item_id      uuid NOT NULL REFERENCES plm_pack_items(id) ON DELETE CASCADE,
  version      int NOT NULL,
  file_path    text,
  file_name    text,
  mime         text,
  size_bytes   bigint,
  notes        text,                               -- what changed
  status       text NOT NULL DEFAULT 'in_review',  -- in_review | changes_requested | approved | superseded
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  decided_by   uuid,
  decided_at   timestamptz,
  UNIQUE (item_id, version)
);
CREATE INDEX IF NOT EXISTS plm_pack_versions_item_idx ON plm_pack_versions (item_id, version DESC);

CREATE TABLE IF NOT EXISTS plm_pack_comments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL,
  item_id     uuid NOT NULL REFERENCES plm_pack_items(id) ON DELETE CASCADE,
  version_id  uuid NOT NULL REFERENCES plm_pack_versions(id) ON DELETE CASCADE,
  parent_id   uuid REFERENCES plm_pack_comments(id) ON DELETE CASCADE,
  page        int NOT NULL DEFAULT 1,
  x           numeric,                             -- 0..1 across the page; null = not pinned
  y           numeric,
  body        text NOT NULL,
  resolved    boolean NOT NULL DEFAULT false,
  resolved_by uuid,
  author_id   uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plm_pack_comments_version_idx ON plm_pack_comments (version_id, created_at);
CREATE INDEX IF NOT EXISTS plm_pack_comments_item_idx ON plm_pack_comments (item_id);

CREATE TABLE IF NOT EXISTS plm_pack_approvals (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL,
  version_id  uuid NOT NULL REFERENCES plm_pack_versions(id) ON DELETE CASCADE,
  reviewer_id uuid NOT NULL,
  decision    text NOT NULL DEFAULT 'pending',     -- pending | approved | changes_requested
  note        text,
  decided_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (version_id, reviewer_id)
);
CREATE INDEX IF NOT EXISTS plm_pack_approvals_version_idx ON plm_pack_approvals (version_id);

ALTER TABLE plm_pack_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE plm_pack_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE plm_pack_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE plm_pack_approvals ENABLE ROW LEVEL SECURITY;
DO $p$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_pack_items' AND policyname = 'org_iso_plm_pack_items') THEN
    CREATE POLICY org_iso_plm_pack_items ON plm_pack_items FOR ALL USING (org_id = (SELECT active_org())) WITH CHECK (org_id = (SELECT active_org()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_pack_versions' AND policyname = 'org_iso_plm_pack_versions') THEN
    CREATE POLICY org_iso_plm_pack_versions ON plm_pack_versions FOR ALL USING (org_id = (SELECT active_org())) WITH CHECK (org_id = (SELECT active_org()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_pack_comments' AND policyname = 'org_iso_plm_pack_comments') THEN
    CREATE POLICY org_iso_plm_pack_comments ON plm_pack_comments FOR ALL USING (org_id = (SELECT active_org())) WITH CHECK (org_id = (SELECT active_org()));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'plm_pack_approvals' AND policyname = 'org_iso_plm_pack_approvals') THEN
    CREATE POLICY org_iso_plm_pack_approvals ON plm_pack_approvals FOR ALL USING (org_id = (SELECT active_org())) WITH CHECK (org_id = (SELECT active_org()));
  END IF;
END $p$;
REVOKE ALL ON plm_pack_items, plm_pack_versions, plm_pack_comments, plm_pack_approvals FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON plm_pack_items, plm_pack_versions, plm_pack_comments, plm_pack_approvals TO authenticated;
