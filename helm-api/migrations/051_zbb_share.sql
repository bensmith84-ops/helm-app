-- Share links for the zero-based budget org chart: a link opens a live,
-- read-only org chart of one plan version at /org/<token> (no Helm login), with
-- per-link choices of what it shows, and lets anyone with the link leave notes.
-- Like the other zbb tables these are only reachable through helm-api routes
-- (/zbb for the owner, /public-org for link holders), never /rest/v1.
CREATE TABLE IF NOT EXISTS zbb_share_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id     uuid NOT NULL REFERENCES zbb_plans(id) ON DELETE CASCADE,
  token       text NOT NULL UNIQUE,
  label       text,
  -- current: today's org (existing staff, no new roles); plan: the planned org
  -- (removed people hidden, new roles shown as roles); plan_changes: the planned
  -- org with removed people and new roles marked.
  view        text NOT NULL DEFAULT 'current' CHECK (view IN ('current', 'plan', 'plan_changes')),
  show_pay    boolean NOT NULL DEFAULT false,
  show_roles  boolean NOT NULL DEFAULT false,
  allow_notes boolean NOT NULL DEFAULT true,
  created_by  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz,
  last_viewed_at timestamptz,
  views       int NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS zbb_share_links_plan_idx ON zbb_share_links (plan_id);

CREATE TABLE IF NOT EXISTS zbb_share_notes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id     uuid NOT NULL REFERENCES zbb_share_links(id) ON DELETE CASCADE,
  plan_id     uuid NOT NULL REFERENCES zbb_plans(id) ON DELETE CASCADE,
  person_id   uuid,            -- null = a note on the whole org chart
  author      text NOT NULL,
  body        text NOT NULL,
  source_hash text,            -- hashed client address, for rate limiting
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  deleted_at  timestamptz
);
CREATE INDEX IF NOT EXISTS zbb_share_notes_link_idx ON zbb_share_notes (link_id, created_at);
CREATE INDEX IF NOT EXISTS zbb_share_notes_plan_idx ON zbb_share_notes (plan_id, created_at);

DO $p$ BEGIN
  ALTER TABLE zbb_share_links ENABLE ROW LEVEL SECURITY;
  ALTER TABLE zbb_share_notes ENABLE ROW LEVEL SECURITY;
END $p$;
REVOKE ALL ON zbb_share_links, zbb_share_notes FROM PUBLIC;
DO $p$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON zbb_share_links, zbb_share_notes FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON zbb_share_links, zbb_share_notes FROM authenticated;
  END IF;
END $p$;
