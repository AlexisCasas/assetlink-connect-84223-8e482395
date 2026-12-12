-- Synthetic data, disposable local stack only. Everything is rolled back.
\set ON_ERROR_STOP on
begin;
insert into public.organizations(id,name,organization_type,status) values
 ('e4000000-0000-4000-8000-00000000000a','Synthetic S A','provider_company','active'),
 ('e4000000-0000-4000-8000-00000000000b','Synthetic S B','provider_company','active');
insert into public.romax_gmail_ai_settings(organization_id) values ('e4000000-0000-4000-8000-00000000000a');

do $$ begin
  if (select sync_enabled or classification_enabled or auto_actions_enabled from public.romax_gmail_ai_settings
      where organization_id='e4000000-0000-4000-8000-00000000000a') then raise exception 'a switch is on by default'; end if;
  if has_function_privilege('authenticated','public.romax_gmail_ai_run_begin(uuid)','execute')
     or has_function_privilege('anon','public.romax_gmail_ai_run_begin(uuid)','execute')
     or has_table_privilege('authenticated','public.romax_gmail_ai_runs','insert')
     or has_table_privilege('authenticated','public.romax_gmail_ai_runs','update')
     or has_table_privilege('anon','public.romax_gmail_ai_runs','select')
     or has_table_privilege('service_role','public.romax_gmail_ai_settings','update')
  then raise exception 'excess privilege'; end if;
end $$;

set local role service_role;
do $$
declare a uuid:='e4000000-0000-4000-8000-00000000000a'; b uuid:='e4000000-0000-4000-8000-00000000000b';
  first uuid; second uuid; other uuid; third uuid;
begin
  first:=public.romax_gmail_ai_run_begin(a);
  second:=public.romax_gmail_ai_run_begin(a);
  other:=public.romax_gmail_ai_run_begin(b);
  if first is null or second is not null or other is null then raise exception 'lock: % % %',first,second,other; end if;
  if public.romax_gmail_ai_run_end(b,first,'ok',null,0,1,false,false,'{}') then raise exception 'closed another tenant run'; end if;
  if not public.romax_gmail_ai_run_end(a,first,'failed','gmail_429',0,1,false,false,'{"applied":1}') then raise exception 'end'; end if;
  if public.romax_gmail_ai_run_end(a,first,'ok',null,0,1,false,false,'{}') then raise exception 'closed twice'; end if;
  -- A run that died is taken over once its lease expires, and its late close changes nothing.
  second:=public.romax_gmail_ai_run_begin(a);
  update public.romax_gmail_ai_runs set lease_until=clock_timestamp()-interval '1 second' where id=second;
  third:=public.romax_gmail_ai_run_begin(a);
  if third is null or third=second then raise exception 'not recovered'; end if;
  if (select status from public.romax_gmail_ai_runs where id=second)<>'abandoned'
     or public.romax_gmail_ai_run_end(a,second,'ok',null,0,1,false,false,'{}') then raise exception 'straggler'; end if;
  update public.romax_gmail_ai_runs set started_at=clock_timestamp()-interval '31 days' where id=first;
  perform public.romax_gmail_ai_run_end(a,third,'ok',null,0,1,false,false,'{}');
  perform public.romax_gmail_ai_run_begin(a);
  if exists(select 1 from public.romax_gmail_ai_runs where id=first) then raise exception 'retention'; end if;
  begin
    update public.romax_gmail_ai_runs set code='Mail subject leaked' where organization_id=a;
    raise exception 'free text accepted';
  exception when check_violation then null;
  end;
end $$;
rollback;
\echo 'ROMAX_GMAIL_IA_04=PASS'
