-- Schedules the worker every five minutes. NOT a migration: run by hand, only with authorization.
-- Before running, store two Vault secrets (never write their values in this file or the repository):
--   romax_gmail_worker_url     https://<project-ref>.supabase.co/functions/v1/romax-gmail-ai-worker
--   romax_gmail_worker_secret  the same value as the function secret ROMAX_GMAIL_AI_WORKER_SECRET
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
select cron.schedule('romax-gmail-ai-sync','*/5 * * * *',$job$
  select net.http_post(
    url:=(select decrypted_secret from vault.decrypted_secrets where name='romax_gmail_worker_url'),
    headers:=jsonb_build_object('Content-Type','application/json','x-romax-worker-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='romax_gmail_worker_secret')),
    body:='{}'::jsonb,
    timeout_milliseconds:=150000)
  where exists(select 1 from public.romax_gmail_ai_settings where sync_enabled or classification_enabled)
$job$);
commit;
