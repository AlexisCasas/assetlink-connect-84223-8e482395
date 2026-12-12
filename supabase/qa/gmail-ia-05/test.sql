-- Synthetic data, disposable local stack only. Everything is rolled back.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('e5f00000-0000-4000-8000-0000000000a1','g-owner-a@example.test'),
 ('e5f00000-0000-4000-8000-0000000000b1','g-owner-b@example.test');
insert into public.organizations(id,name,organization_type,status) values
 ('e5f00000-0000-4000-8000-00000000000a','Synthetic G A','provider_company','active'),
 ('e5f00000-0000-4000-8000-00000000000b','Synthetic G B','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values
 ('e5f00000-0000-4000-8000-00000000000a','e5f00000-0000-4000-8000-0000000000a1','quote_manager',true),
 ('e5f00000-0000-4000-8000-00000000000b','e5f00000-0000-4000-8000-0000000000b1','owner',true);
insert into public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at) values
 ('e5f00000-0000-4000-8000-00000000000a','connected','g@example.test','synthetic','e5f00000-0000-4000-8000-0000000000a1','2026-01-01T00:00:00Z');

do $$ begin
  if has_function_privilege('anon','public.romax_commercial_exclusion_recover(uuid,uuid)','execute')
     or has_function_privilege('service_role','public.romax_commercial_exclusion_recover(uuid,uuid)','execute')
     or not has_function_privilege('authenticated','public.romax_commercial_exclusion_recover(uuid,uuid)','execute')
     or has_function_privilege('authenticated','public.romax_gmail_ai_sender_feedback(uuid,text)','execute')
     or has_function_privilege('authenticated','public.romax_gmail_ai_apply(uuid,uuid,uuid,jsonb)','execute')
     or has_table_privilege('authenticated','public.romax_gmail_ai_exclusions','insert')
     or has_table_privilege('authenticated','public.romax_gmail_ai_exclusions','update')
     or has_table_privilege('service_role','public.romax_gmail_ai_exclusions','update')
     or has_table_privilege('anon','public.romax_gmail_ai_exclusions','select')
  then raise exception 'excess or missing privilege'; end if;
end $$;

create function pg_temp.run(p_msg text,p_thread text,p_action text,p_intent text,p_sender text)
returns jsonb language plpgsql as $$
declare j public.romax_gmail_ai_queue; o uuid:='e5f00000-0000-4000-8000-00000000000a';
begin
  perform public.romax_gmail_ai_enqueue(o,p_msg,p_thread);
  select * into strict j from public.romax_gmail_ai_claim(o,1);
  return public.romax_gmail_ai_apply(o,j.id,j.lease_token,jsonb_build_object('action',p_action,'reason','verified_noncommercial',
    'intent',p_intent,'classifier_version','mock-1','references','[]'::jsonb,
    'evidence',jsonb_build_array(jsonb_build_object('messageId',p_msg,'excerpt','Synthetic excerpt')),
    'source',jsonb_build_object('subject','Synthetic '||p_msg,'sender',p_sender,'sender_authenticated',true,
      'received_at','2026-01-15T10:00:00Z','snippet','Synthetic snippet')));
end $$;
create function pg_temp.feedback(p_sender text) returns text language sql as
$$ select public.romax_gmail_ai_sender_feedback('e5f00000-0000-4000-8000-00000000000a',p_sender) $$;
create function pg_temp.as_user(p_user text) returns void language sql as
$$ select set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated')::text,true)::text $$;
create function pg_temp.fails(p_sql text,p_state text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlstate=p_state then return; end if;
    raise exception 'expected % got % %',p_state,sqlstate,sqlerrm;
  end;
  raise exception 'expected % but succeeded: %',p_state,p_sql;
end $$;

set local role service_role;
do $$ begin
  if pg_temp.run('x-1','tx-1','exclude','promotion','news@vendor.example')->>'action'<>'exclude' then raise exception 'not excluded'; end if;
  if pg_temp.run('x-2','tx-2','exclude','promotion','ventas@proveedor.example')->>'action'<>'exclude' then raise exception 'not excluded'; end if;
  perform pg_temp.run('a-1','ta-1','alert','other','boletin@otro.example');
  perform pg_temp.run('a-2','ta-2','alert','other','boletin@otro.example');
  if (select count(*) from public.romax_gmail_ai_exclusions where organization_id='e5f00000-0000-4000-8000-00000000000a'
      and subject like 'Synthetic x-%' and intent='promotion' and reason='verified_noncommercial' and recovered_at is null)<>2
    then raise exception 'exclusion history missing'; end if;
  if pg_temp.feedback('boletin@otro.example')<>'none' or pg_temp.feedback('')<>'none' then raise exception 'feedback before any decision'; end if;
end $$;
reset role;

create temp table ids as select
  (select id from public.romax_gmail_ai_exclusions where message_id='x-1') as first,
  (select id from public.romax_gmail_ai_alerts where thread_id='ta-1') as a1,
  (select id from public.romax_gmail_ai_alerts where thread_id='ta-2') as a2;
grant select on ids to authenticated;

-- Another organization sees nothing and recovers nothing.
set local role authenticated;
do $$ declare x uuid; begin
  select first into x from ids;
  perform pg_temp.as_user('e5f00000-0000-4000-8000-0000000000b1');
  if exists(select 1 from public.romax_gmail_ai_exclusions) then raise exception 'cross-tenant read'; end if;
  perform pg_temp.fails(format('select public.romax_commercial_exclusion_recover(''e5f00000-0000-4000-8000-00000000000a'',%L)',x),'42501');
  perform pg_temp.fails(format('select public.romax_commercial_exclusion_recover(''e5f00000-0000-4000-8000-00000000000b'',%L)',x),'P0002');
end $$;

-- Recovery is idempotent and ends in "Por evaluar", where a person decides as usual.
do $$ declare x uuid; a1 uuid; a2 uuid; first jsonb; again jsonb; begin
  select ids.first,ids.a1,ids.a2 into x,a1,a2 from ids;
  perform pg_temp.as_user('e5f00000-0000-4000-8000-0000000000a1');
  first:=public.romax_commercial_exclusion_recover('e5f00000-0000-4000-8000-00000000000a',x);
  again:=public.romax_commercial_exclusion_recover('e5f00000-0000-4000-8000-00000000000a',x);
  if first->>'outcome'<>'recovered' or again->>'outcome'<>'unchanged' or first->>'alert_id'<>again->>'alert_id' then raise exception 'recover: % %',first,again; end if;
  if not exists(select 1 from public.romax_gmail_ai_alerts a where a.id=(first->>'alert_id')::uuid and a.status='pending'
      and a.reason='recovered_from_exclusion' and a.subject='Synthetic x-1' and a.first_message_id='x-1') then raise exception 'recovered alert'; end if;
  -- Two dismissals as publicity teach the rule about that exact sender.
  perform public.romax_commercial_alert_resolve('e5f00000-0000-4000-8000-00000000000a',a1,'dismiss','promotion','Synthetic reason');
  perform public.romax_commercial_alert_resolve('e5f00000-0000-4000-8000-00000000000a',a2,'dismiss','other','Synthetic reason');
end $$;
reset role;

set local role service_role;
do $$ begin
  if pg_temp.feedback('Boletin@Otro.example')<>'noncommercial' then raise exception 'two dismissals'; end if;
  if pg_temp.feedback('news@vendor.example')<>'commercial' then raise exception 'recovered sender'; end if;
  if public.romax_gmail_ai_sender_feedback('e5f00000-0000-4000-8000-00000000000b','boletin@otro.example')<>'none' then raise exception 'feedback crossed tenants'; end if;
end $$;
reset role;
-- A client with an opportunity is commercial even after dismissals.
insert into public.romax_opportunities(organization_id,source_system,source_thread_id,source_message_id,subject,sender_email,received_at,status,match_status)
 values ('e5f00000-0000-4000-8000-00000000000a','gmail','t-client','m-client','Synthetic client','boletin@otro.example',now(),'new','unmatched');
do $$ begin
  if pg_temp.feedback('boletin@otro.example')<>'commercial' then raise exception 'client with opportunity'; end if;
end $$;
rollback;
\echo 'ROMAX_GMAIL_IA_05=PASS'
