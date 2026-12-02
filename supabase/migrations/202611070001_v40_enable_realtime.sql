-- OneSpace V40 — enable Supabase Realtime for the tables the website listens to.
-- Run once in the Supabase SQL editor. Safe to re-run. Row Level Security still decides who sees what.
-- connected_accounts is deliberately NOT included: the browser may only read some of its columns (V23),
-- and Realtime cannot authorise column-limited tables.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['email_messages','calendar_events','tasks','drive_files','contacts','daily_notes'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE NOTICE 'skipped % (table not found)', t;
    ELSIF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename=t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      RAISE NOTICE 'added %', t;
    END IF;
  END LOOP;
END $$;

-- Verification: all six rows should appear.
SELECT tablename FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public'
  AND tablename IN ('email_messages','calendar_events','tasks','drive_files','contacts','daily_notes') ORDER BY 1;
