-- OneSpace connection check: ONE read-only query. Paste into Supabase > SQL Editor > Run.
-- Every row says OK / WARN / FAIL. Anything that is not OK tells you what to fix.
WITH expected(tbl, cols, live) AS (VALUES
  ('email_messages',      ARRAY['id','user_id','account_id','provider','provider_message_id','thread_id','sender_name','sender_email','to_recipients','cc_recipients','subject','snippet','body_text','body_html','received_at','is_read','is_starred','is_important','folder','category','metadata'], true),
  ('calendar_events',     ARRAY['id','user_id','account_id','provider','title','description','location','starts_at','ends_at','all_day','attendees','is_cancelled'], true),
  ('tasks',               ARRAY['id','user_id','title','description','source','source_mail_id','due_at','priority','status'], true),
  ('drive_files',         ARRAY['id','user_id','account_id','name','mime_type','is_folder','size_bytes','storage_provider','object_path','bucket_id','web_view_link','updated_at'], true),
  ('contacts',            ARRAY['user_id','account_id','full_name','email','organisation','source'], true),
  ('daily_notes',         ARRAY['user_id','note_date','content'], true),
  ('connected_accounts',  ARRAY['id','user_id','provider','provider_account_id','email','display_name','scopes','connection_status','last_synced_at','created_at','updated_at'], false),
  ('aries_profiles',      ARRAY['user_id','preferred_name','role_context','preferred_language','response_style','about_user','goals','interests','memory_enabled','workspace_context_enabled'], false),
  ('aries_memory_entries',ARRAY['id','user_id','entry_type','title','content','entry_date','source','created_at'], false),
  ('aries_action_log',    ARRAY['id','user_id','action_type','action_label','target_type','target_id','status','details','created_at'], false),
  ('scheduled_tasks',     ARRAY['id','user_id','title','instructions','run_at','status'], false),
  ('scheduled_task_runs', ARRAY['id'], false)
), t AS (
  SELECT e.tbl, e.cols, e.live, c.oid, c.relrowsecurity AS rls,
         (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) AS policies,
         EXISTS (SELECT 1 FROM pg_publication_tables pt WHERE pt.pubname = 'supabase_realtime' AND pt.schemaname = 'public' AND pt.tablename = e.tbl) AS in_realtime,
         array_to_string(ARRAY(SELECT x FROM unnest(e.cols) x WHERE NOT EXISTS (
           SELECT 1 FROM information_schema.columns ic WHERE ic.table_schema = 'public' AND ic.table_name = e.tbl AND ic.column_name = x)), ', ') AS missing_cols
  FROM expected e LEFT JOIN pg_class c ON c.relname = e.tbl AND c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
)
SELECT area, item, status, detail FROM (
  SELECT 1 AS o, 'table + columns' AS area, tbl AS item,
         CASE WHEN oid IS NULL THEN 'FAIL' WHEN missing_cols <> '' THEN 'FAIL' ELSE 'OK' END AS status,
         CASE WHEN oid IS NULL THEN 'table does not exist' WHEN missing_cols <> '' THEN 'missing columns: ' || missing_cols ELSE 'all columns the app uses are present' END AS detail
  FROM t
  UNION ALL
  SELECT 2, 'row security', tbl,
         CASE WHEN oid IS NULL THEN 'FAIL' WHEN NOT rls THEN 'FAIL' WHEN policies = 0 THEN 'FAIL' ELSE 'OK' END,
         CASE WHEN oid IS NULL THEN 'table missing' WHEN NOT rls THEN 'RLS is OFF: anyone with the key could read it' WHEN policies = 0 THEN 'RLS on but no policy: app cannot read it' ELSE policies || ' polic' || CASE WHEN policies = 1 THEN 'y' ELSE 'ies' END || ' active' END
  FROM t
  UNION ALL
  SELECT 3, 'realtime (instant updates)', tbl,
         CASE WHEN oid IS NULL THEN 'FAIL' WHEN in_realtime THEN 'OK' ELSE 'WARN' END,
         CASE WHEN oid IS NULL THEN 'table missing' WHEN in_realtime THEN 'changes are pushed to the app instantly' ELSE 'not published: app falls back to 30 s checks. Run SUPABASE_V40_REALTIME.sql' END
  FROM t WHERE live
  UNION ALL
  SELECT 4, 'rows stored (all users)', tbl, CASE WHEN oid IS NULL THEN 'FAIL' ELSE 'OK' END,
         CASE WHEN oid IS NULL THEN 'table missing'
              ELSE (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', tbl), false, true, '')))[1]::text || ' rows' END
  FROM t
  UNION ALL
  SELECT 5, 'upsert keys', 'daily_notes (user_id, note_date)',
         CASE WHEN EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'daily_notes' AND indexdef ILIKE 'CREATE UNIQUE%(user_id, note_date)%') THEN 'OK' ELSE 'FAIL' END,
         'notes are saved with ON CONFLICT (user_id, note_date), so it needs a unique index'
  UNION ALL
  SELECT 5, 'upsert keys', 'aries_profiles (user_id)',
         CASE WHEN EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'aries_profiles' AND indexdef ILIKE 'CREATE UNIQUE%(user_id)%') THEN 'OK' ELSE 'FAIL' END,
         'the Aries profile is saved with ON CONFLICT (user_id), so it needs a unique index'
  UNION ALL
  SELECT 6, 'storage bucket', 'onespace-files',
         CASE WHEN EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'onespace-files') THEN 'OK' ELSE 'FAIL' END,
         'private bucket for uploaded files'
  UNION ALL
  SELECT 7, 'task functions', f,
         CASE WHEN EXISTS (SELECT 1 FROM pg_proc p WHERE p.proname = f AND p.pronamespace = 'public'::regnamespace) THEN 'OK' ELSE 'FAIL' END,
         'used to create, edit and pause scheduled tasks'
  FROM unnest(ARRAY['create_my_scheduled_task','update_my_scheduled_task','set_my_scheduled_task_status']) f
  UNION ALL
  SELECT 8, 'token safety', 'connected_accounts',
         CASE WHEN NOT has_table_privilege('authenticated', 'public.connected_accounts', 'SELECT') THEN 'OK' ELSE 'WARN' END,
         'browser must read only safe columns (not the token vault reference). WARN = run SUPABASE_V23_ENFORCE.sql'
  WHERE to_regclass('public.connected_accounts') IS NOT NULL
  UNION ALL
  SELECT 9, 'data flow', 'Google accounts connected',
         CASE WHEN n > 0 THEN 'OK' ELSE 'WARN' END,
         n || ' connected, last Google sync: ' || coalesce(last_sync, 'never')
  FROM (SELECT (xpath('/row/n/text()', query_to_xml($q$select count(*) as n from public.connected_accounts where provider = 'google' and connection_status = 'connected'$q$, false, true, '')))[1]::text::int AS n,
               (xpath('/row/m/text()', query_to_xml($q$select max(last_synced_at)::text as m from public.connected_accounts$q$, false, true, '')))[1]::text AS last_sync) d
  WHERE to_regclass('public.connected_accounts') IS NOT NULL
  UNION ALL
  SELECT 9, 'data flow', 'newest mail in database',
         CASE WHEN newest IS NOT NULL AND newest::timestamptz > now() - interval '3 days' THEN 'OK' ELSE 'WARN' END,
         coalesce('received ' || newest, 'no mail stored yet') || '  (WARN = Google sync is not delivering new mail)'
  FROM (SELECT nullif((xpath('/row/m/text()', query_to_xml($q$select max(received_at)::text as m from public.email_messages$q$, false, true, '')))[1]::text, '') AS newest) d
  WHERE to_regclass('public.email_messages') IS NOT NULL
) r
ORDER BY o, item;
