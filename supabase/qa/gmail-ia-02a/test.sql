-- Spending limits and pausing. Synthetic data, disposable local stack only; rolled back.
\set ON_ERROR_STOP on
begin;
insert into public.organizations(id,name,organization_type,status) values
 ('e2a00000-0000-4000-8000-00000000000a','Synthetic budget A','provider_company','active'),
 ('e2a00000-0000-4000-8000-00000000000b','Synthetic budget B','provider_company','active');

do $$ begin
  if has_function_privilege('authenticated','public.romax_gmail_ai_reserve(uuid,uuid,text,text,numeric,numeric,numeric)','execute')
     or has_function_privilege('anon','public.romax_gmail_ai_release(uuid,uuid,uuid,integer)','execute')
     or has_function_privilege('authenticated','public.romax_gmail_ai_settle(uuid,uuid,text,text,integer,integer,numeric)','execute')
     or has_table_privilege('authenticated','public.romax_gmail_ai_usage','select')
     or has_table_privilege('service_role','public.romax_gmail_ai_usage','delete')
  then raise exception 'excess privilege'; end if;
end $$;

set local role service_role;
do $$
declare
  a uuid:='e2a00000-0000-4000-8000-00000000000a'; b uuid:='e2a00000-0000-4000-8000-00000000000b';
  j public.romax_gmail_ai_queue; r1 uuid; r2 uuid;
begin
  perform public.romax_gmail_ai_enqueue(a,'u-1','ut-1');
  select * into strict j from public.romax_gmail_ai_claim(a,1);

  r1:=public.romax_gmail_ai_reserve(a,j.id,'mock','mock-small',0.40,1,10);
  r2:=public.romax_gmail_ai_reserve(a,j.id,'mock','mock-small',0.40,1,10);
  if r1 is null or r2 is null then raise exception 'reservation refused'; end if;
  if public.romax_gmail_ai_reserve(a,j.id,'mock','mock-small',0.40,1,10) is not null then raise exception 'daily limit ignored'; end if;
  if public.romax_gmail_ai_reserve(a,j.id,'mock','mock-small',0.10,5,0.85) is not null then raise exception 'monthly limit ignored'; end if;
  if public.romax_gmail_ai_reserve(a,j.id,'mock','mock-small',0.01,0,10) is not null then raise exception 'zero budget spent'; end if;

  -- The real cost replaces the estimate and frees budget; unknown cost keeps it.
  if not public.romax_gmail_ai_settle(a,r1,'ok',null,100,10,0.001) then raise exception 'settle'; end if;
  if public.romax_gmail_ai_settle(a,r1,'ok',null,100,10,0) then raise exception 'settled twice'; end if;
  if not public.romax_gmail_ai_settle(a,r2,'error','timeout',null,null,null) then raise exception 'settle unknown'; end if;
  if (select sum(cost_usd) from public.romax_gmail_ai_usage where organization_id=a)<>0.401 then raise exception 'cost total'; end if;
  if public.romax_gmail_ai_settle(b,r2,'ok',null,0,0,0) then raise exception 'cross-tenant settle'; end if;

  begin
    perform public.romax_gmail_ai_reserve(b,j.id,'mock','mock-small',0.1,1,10);
    raise exception 'job of another organization accepted';
  exception when foreign_key_violation then null;
  end;

  if public.romax_gmail_ai_release(b,j.id,j.lease_token,60) then raise exception 'cross-tenant release'; end if;
  if public.romax_gmail_ai_release(a,j.id,gen_random_uuid(),60) then raise exception 'stale token release'; end if;
  if not public.romax_gmail_ai_release(a,j.id,j.lease_token,60) then raise exception 'release'; end if;
  select * into strict j from public.romax_gmail_ai_queue where id=j.id;
  if j.state<>'retry' or j.attempts<>0 or j.available_at<=clock_timestamp() then raise exception 'released shape %',j; end if;
end $$;
rollback;
\echo ROMAX_GMAIL_IA_02A_SQL=PASS
