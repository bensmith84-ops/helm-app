-- Tickets closed per month in Gorgias, cached for Support > cost per ticket.
-- Past months are fetched once; the current and previous month are refreshed.
CREATE TABLE IF NOT EXISTS cx_ticket_stats (
  org_id         uuid NOT NULL,
  month          text NOT NULL,          -- YYYY-MM
  tickets_closed integer NOT NULL,
  source         text,
  fetched_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, month)
);
REVOKE ALL ON cx_ticket_stats FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON cx_ticket_stats FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON cx_ticket_stats FROM authenticated; END IF;
END $$;
