-- Disposable database only: a permanent period exists before supabase/ops/act-05/rollback.sql runs.
\set ON_ERROR_STOP on
insert into public.organizations(id,name,organization_type,status) values
 ('a5a00000-0000-4000-8000-00000000000c','Synthetic auto rollback','provider_company','active');
select public.romax_gmail_ai_automation_start('a5a00000-0000-4000-8000-00000000000c',2);
\ir ../../ops/act-05/rollback.sql
do $$
begin
  if exists(select 1 from pg_proc where proname='romax_gmail_ai_automation_start') then raise exception 'function left'; end if;
  if not exists(select 1 from public.romax_gmail_ai_pilots where organization_id='a5a00000-0000-4000-8000-00000000000c'
      and stopped_at is not null and total_limit=0) then raise exception 'history not kept or not stopped'; end if;
  if exists(select 1 from information_schema.columns where table_name='romax_gmail_ai_pilots'
      and column_name in ('business_days','expires_at','total_limit') and is_nullable='YES') then
    raise exception 'pilot rules not restored'; end if;
end $$;
delete from public.romax_gmail_ai_pilots where organization_id='a5a00000-0000-4000-8000-00000000000c';
delete from public.organizations where id='a5a00000-0000-4000-8000-00000000000c';
\echo ROMAX_ACT_05_ROLLBACK=PASS
