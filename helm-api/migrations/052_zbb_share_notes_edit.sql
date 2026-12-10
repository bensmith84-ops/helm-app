-- Shared org chart notes can be edited or deleted from the page by the person
-- who wrote them: posting a note returns a private edit key (kept in that
-- browser); only its hash is stored here.
ALTER TABLE zbb_share_notes ADD COLUMN IF NOT EXISTS edit_key_hash text;
ALTER TABLE zbb_share_notes ADD COLUMN IF NOT EXISTS edited_at timestamptz;
-- Ben asked for responsibilities and KPIs on his shared charts (Dec 2026).
UPDATE zbb_share_links SET show_roles = true WHERE revoked_at IS NULL AND NOT show_roles;
