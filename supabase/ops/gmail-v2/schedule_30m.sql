-- GMAIL-V2-02: moves the existing worker job to every 30 minutes. NOT a migration: run by hand,
-- only with authorization. cron.schedule replaces the job with the same name, so there is never
-- a second one. Rollback: supabase/ops/gmail-ia-04/schedule.sql puts it back to every 5 minutes.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if (select count(*) from vault.decrypted_secrets
      where name in ('romax_gmail_worker_url','romax_gmail_worker_secret') and length(decrypted_secret)>0)<>2 then
    raise exception 'Vault secrets romax_gmail_worker_url and romax_gmail_worker_secret are required';
  end if;
end $$;
create extension if not exists pg_cron;
create extension if not exists pg_net;
-- Re-running replaces the job. With every switch off, the tick sends nothing.
select cron.schedule('romax-gmail-ai-sync','*/30 * * * *',$job$
  select net.http_post(
    url:=(select decrypted_secret from vault.decrypted_secrets where name='romax_gmail_worker_url'),
    headers:=jsonb_build_object('Content-Type','application/json','x-romax-worker-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='romax_gmail_worker_secret')),
    body:='{}'::jsonb,
    timeout_milliseconds:=150000)
  where exists(select 1 from public.romax_gmail_ai_settings where sync_enabled or classification_enabled)
$job$);
commit;
