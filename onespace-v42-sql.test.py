import pgserver, tempfile, re
srv = pgserver.get_server(tempfile.mkdtemp())
run = srv.psql
setup = """
create schema auth; create table auth.users(id uuid primary key, email text);
create schema vault; create table vault.secrets(id serial, name text, secret text);
create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
create schema net; create table net.calls(url text, headers jsonb, body jsonb, t int);
create function net.http_post(url text, body jsonb default null, params jsonb default null, headers jsonb default null, timeout_milliseconds int default 5000) returns bigint language sql as $$ insert into net.calls values(url, headers, body, timeout_milliseconds); select 1::bigint $$;
create table public.connected_accounts(id uuid primary key default gen_random_uuid(), user_id uuid, provider text, connection_status text, email text, updated_at timestamptz default now());
create table public.integration_sync_state(user_id uuid, provider text, account_email text, sync_status text, last_synced_at timestamptz, updated_at timestamptz);
insert into vault.secrets(name,secret) values('onespace_cron_secret','s3cr3t-s3cr3t-s3cr3t-s3cr3t-s3cr3t!');
-- A: two accounts, one matches login -> pick matching
insert into auth.users values('00000000-0000-0000-0000-00000000000a','a@gmail.com');
insert into public.connected_accounts(user_id,provider,connection_status,email) values('00000000-0000-0000-0000-00000000000a','google','connected','a@gmail.com'),('00000000-0000-0000-0000-00000000000a','google','connected','other@gmail.com');
-- B: two accounts, none match -> nothing
insert into auth.users values('00000000-0000-0000-0000-00000000000b','b@gmail.com');
insert into public.connected_accounts(user_id,provider,connection_status,email) values('00000000-0000-0000-0000-00000000000b','google','connected','x@gmail.com'),('00000000-0000-0000-0000-00000000000b','google','connected','y@gmail.com');
-- C: single non-matching account -> picked (app fallback)
insert into auth.users values('00000000-0000-0000-0000-00000000000c','c@gmail.com');
insert into public.connected_accounts(user_id,provider,connection_status,email) values('00000000-0000-0000-0000-00000000000c','google','connected','c2@gmail.com');
-- D: matching but synced 30s ago -> skipped
insert into auth.users values('00000000-0000-0000-0000-00000000000d','d@gmail.com');
insert into public.connected_accounts(user_id,provider,connection_status,email) values('00000000-0000-0000-0000-00000000000d','google','connected','d@gmail.com');
insert into public.integration_sync_state values('00000000-0000-0000-0000-00000000000d','google','d@gmail.com','success',now()-interval '30 seconds',now());
-- E: running 1 min ago -> skipped ; F: running 10 min ago (stale) -> picked
insert into auth.users values('00000000-0000-0000-0000-00000000000e','e@gmail.com'),('00000000-0000-0000-0000-00000000000f','f@gmail.com');
insert into public.connected_accounts(user_id,provider,connection_status,email) values('00000000-0000-0000-0000-00000000000e','google','connected','e@gmail.com'),('00000000-0000-0000-0000-00000000000f','google','connected','f@gmail.com');
insert into public.integration_sync_state values('00000000-0000-0000-0000-00000000000e','google','e@gmail.com','running',now()-interval '1 hour',now()-interval '1 minute'),('00000000-0000-0000-0000-00000000000f','google','f@gmail.com','running',now()-interval '1 hour',now()-interval '10 minutes');
-- G: disconnected -> ignored
insert into auth.users values('00000000-0000-0000-0000-000000000011','g@gmail.com');
insert into public.connected_accounts(user_id,provider,connection_status,email) values('00000000-0000-0000-0000-000000000011','google','disconnected','g@gmail.com');
"""
run(setup)
sql = open('/home/claude/os/SUPABASE_V42_SERVER_SYNC.sql').read()
m = re.search(r"(create or replace function public\.onespace_cron_sync_google\(\).*?end \$\$;)", sql, re.S)
run(m.group(1))
print(run("select public.onespace_cron_sync_google() as calls;"))
print(run("select right(body->>'userId',2) as user, body->>'mode' as mode, headers->>'x-onespace-cron-secret' is not null as has_secret, t from net.calls order by 1;"))
print(run("select (select count(*) from net.calls where body->>'accountId' = (select id::text from public.connected_accounts where email='other@gmail.com')) as other_account_calls;"))
