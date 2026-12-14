-- GMAIL-V2-02: lets the server read the installed synchronization schedule, so the screen
-- never announces a next run that is not programmed. Reads one cron row; changes nothing.
create function public.romax_gmail_sync_schedule() returns text
language plpgsql stable security definer set search_path='' as $$
declare v_schedule text;
begin
  if to_regclass('cron.job') is null then return null; end if;
  execute 'select schedule from cron.job where jobname=$1 and active' into v_schedule using 'romax-gmail-ai-sync';
  return v_schedule;
end $$;
revoke all on function public.romax_gmail_sync_schedule() from public,anon,authenticated,service_role;
grant execute on function public.romax_gmail_sync_schedule() to service_role;
