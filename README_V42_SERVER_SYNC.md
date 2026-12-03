# OneSpace V42 — scheduled server-side Google sync
Mail, calendar and Drive are pulled by the server every 2 minutes (pg_cron -> pg_net -> google-sync, mode "poll"), even when OneSpace is closed. New rows reach an open app instantly through V40 realtime.
Files: SUPABASE_V42_SERVER_SYNC.sql, supabase/functions/google-sync/CRON_PATCH.md.
Order: patch google-sync -> set ONESPACE_CRON_SECRET -> deploy with --no-verify-jwt -> run the SQL.
Picks one mailbox per login (matching login email, else the only connected one); skips accounts synced <90 s ago or running.
Tests: onespace-v42-sql.test.py (account picker on real Postgres), onespace-v42-caller.test.mjs (auth logic). pg_cron/pg_net/Vault and the Deno function itself were not run.
Limits: latency up to ~2 min (Gmail push would be faster); Aries reminders/voice still run only while the app is open.
