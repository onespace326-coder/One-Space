-- OneSpace V42 — scheduled server-side Google sync (mail arrives even when OneSpace is closed).
-- Run ONCE in Supabase > SQL Editor, AFTER you have (1) patched + redeployed google-sync and
-- (2) set the Edge Function secret ONESPACE_CRON_SECRET to the SAME value you paste below.
-- Replace PASTE_YOUR_SECRET_HERE (32+ random characters, e.g. from: openssl rand -hex 32).

-- 1) Extensions (no-ops if already on)
create extension if not exists pg_net  with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- 2) Store the shared secret in Vault (re-running replaces it)
do $$
begin
  if 'PASTE_YOUR_SECRET_HERE' = 'PASTE_YOUR_SECRET_HERE' then
    raise exception 'Replace PASTE_YOUR_SECRET_HERE with your own 32+ character secret first.';
  end if;
end $$;
delete from vault.secrets where name = 'onespace_cron_secret';
select vault.create_secret('PASTE_YOUR_SECRET_HERE', 'onespace_cron_secret', 'OneSpace scheduled Google sync');

-- 3) The job: for every login, pick the ONE mailbox OneSpace uses (same rule as the app:
--    the Google account matching the login email, or the only connected one) and ask google-sync to poll it.
--    Skips accounts synced in the last 90 s and syncs that look currently running.
create or replace function public.onespace_cron_sync_google()
returns integer
language plpgsql
security definer
set search_path = public, vault, pg_temp
as $$
declare
  v_secret text;
  r record;
  n integer := 0;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'onespace_cron_secret' limit 1;
  if v_secret is null then raise exception 'Vault secret onespace_cron_secret is missing'; end if;

  for r in
    with active as (
      select ca.id, ca.user_id, ca.email, ca.updated_at, u.email as login_email,
             count(*) over (partition by ca.user_id) as active_count
      from public.connected_accounts ca
      join auth.users u on u.id = ca.user_id
      where ca.provider = 'google' and ca.connection_status = 'connected'
    ), picked as (
      select distinct on (user_id) *
      from active
      where lower(coalesce(email, '')) = lower(coalesce(login_email, '')) or active_count = 1
      order by user_id, (lower(coalesce(email, '')) = lower(coalesce(login_email, ''))) desc, updated_at desc
    )
    select p.id, p.user_id
    from picked p
    left join public.integration_sync_state s
      on s.user_id = p.user_id and s.provider = 'google' and s.account_email = p.email
    where coalesce(s.last_synced_at, 'epoch'::timestamptz) < now() - interval '90 seconds'
      and not coalesce(s.sync_status = 'running' and s.updated_at > now() - interval '3 minutes', false)
  loop
    perform net.http_post(
      url := 'https://kvdbxfqznnmioecfczzx.supabase.co/functions/v1/google-sync',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-onespace-cron-secret', v_secret),
      body := jsonb_build_object('accountId', r.id, 'userId', r.user_id, 'mode', 'poll'),
      timeout_milliseconds := 55000
    );
    n := n + 1;
  end loop;
  return n;
end $$;

-- Nobody but the database itself may run it (it is callable through the API otherwise).
revoke all on function public.onespace_cron_sync_google() from public, anon, authenticated;

-- 4) Schedule: every 2 minutes (re-running replaces the job)
do $$
begin
  if exists (select 1 from cron.job where jobname = 'onespace-google-sync') then
    perform cron.unschedule('onespace-google-sync');
  end if;
  perform cron.schedule('onespace-google-sync', '*/2 * * * *', 'select public.onespace_cron_sync_google()');
end $$;

-- 5) Check it works (run these afterwards, 3-4 minutes later):
--   select jobname, schedule, active from cron.job where jobname = 'onespace-google-sync';
--   select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
--   select status_code, left(content::text, 200) as answer, created from net._http_response order by created desc limit 5;
--   select account_email, sync_status, sync_error, last_synced_at from integration_sync_state order by updated_at desc;
