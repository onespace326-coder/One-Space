-- OneSpace V42 diagnose: ONE read-only query. Shows whether the scheduler is running, what Google answered,
-- which mailbox is synced for each login, and which accounts are stuck on a saved cursor.
with active as (
  select ca.id, ca.user_id, ca.email, ca.updated_at, u.email as login_email, ca.metadata,
         count(*) over (partition by ca.user_id) as active_count
  from public.connected_accounts ca join auth.users u on u.id = ca.user_id
  where ca.provider = 'google' and ca.connection_status = 'connected'
), picked as (
  select distinct on (user_id) id from active
  where lower(coalesce(email, '')) = lower(coalesce(login_email, '')) or active_count = 1
  order by user_id, (lower(coalesce(email, '')) = lower(coalesce(login_email, ''))) desc, updated_at desc
)
select 1 as o, 'scheduler job' as what,
       jobname || ' | ' || schedule || ' | active=' || active::text as detail
from cron.job where jobname = 'onespace-google-sync'
union all
select 2, 'scheduler run', status || ' | ' || coalesce(left(return_message, 100), '') || ' | ' || start_time::text
from (select * from cron.job_run_details where command like '%onespace_cron_sync_google%' order by start_time desc limit 3) r
union all
select 3, 'google-sync answer', coalesce(status_code::text, 'no status') || ' | ' || coalesce(left(content::text, 160), error_msg, '') || ' | ' || created::text
from (select * from net._http_response order by created desc limit 5) h
union all
select 4, case when p.id is not null then 'SYNCED by scheduler' else 'ignored (login uses another mailbox)' end,
       a.email || ' | login ' || a.login_email || ' | ' || coalesce(s.sync_status, 'never synced') || ' | ' || coalesce(left(s.sync_error, 80), 'no error')
       || ' | last ok ' || coalesce(s.last_synced_at::text, 'never')
       || ' | saved cursors: ' || coalesce((select string_agg(k, ', ') from jsonb_each(coalesce(a.metadata::jsonb, '{}'::jsonb)) e(k, v)
            where k in ('gmailFullSyncPageToken', 'gmailHistoryPending', 'driveFullSyncPageToken', 'driveChangesPendingPageToken', 'calendarPending') and v <> 'null'::jsonb and v <> '{}'::jsonb), 'none')
from active a
left join picked p on p.id = a.id
left join public.integration_sync_state s on s.user_id = a.user_id and s.provider = 'google' and s.account_email = a.email
order by 1, 2;
