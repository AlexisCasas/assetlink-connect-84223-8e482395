-- Synthetic data, disposable local stack only. Everything is rolled back.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('e3f00000-0000-4000-8000-0000000000a1','f-owner-a@example.test'),
 ('e3f00000-0000-4000-8000-0000000000a2','f-manager-a@example.test'),
 ('e3f00000-0000-4000-8000-0000000000a3','f-inactive-a@example.test'),
 ('e3f00000-0000-4000-8000-0000000000b1','f-owner-b@example.test');
insert into public.organizations(id,name,organization_type,status) values
 ('e3f00000-0000-4000-8000-00000000000a','Synthetic F A','provider_company','active'),
 ('e3f00000-0000-4000-8000-00000000000b','Synthetic F B','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values
 ('e3f00000-0000-4000-8000-00000000000a','e3f00000-0000-4000-8000-0000000000a1','owner',true),
 ('e3f00000-0000-4000-8000-00000000000a','e3f00000-0000-4000-8000-0000000000a2','quote_manager',true),
 ('e3f00000-0000-4000-8000-00000000000a','e3f00000-0000-4000-8000-0000000000a3','owner',false),
 ('e3f00000-0000-4000-8000-00000000000b','e3f00000-0000-4000-8000-0000000000b1','owner',true);
insert into public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at) values
 ('e3f00000-0000-4000-8000-00000000000a','connected','f@example.test','synthetic','e3f00000-0000-4000-8000-0000000000a1','2026-01-01T00:00:00Z');

do $$ begin
  if has_function_privilege('anon','public.romax_commercial_alert_resolve(uuid,uuid,text,text,text,uuid)','execute')
     or has_function_privilege('service_role','public.romax_commercial_alert_resolve(uuid,uuid,text,text,text,uuid)','execute')
     or not has_function_privilege('authenticated','public.romax_commercial_alert_resolve(uuid,uuid,text,text,text,uuid)','execute')
     or has_function_privilege('authenticated','public.romax_gmail_ai_apply(uuid,uuid,uuid,jsonb)','execute')
     or has_function_privilege('authenticated','public.romax_gmail_ai_apply_core(uuid,uuid,uuid,jsonb)','execute')
     or has_table_privilege('authenticated','public.romax_gmail_ai_alert_resolutions','insert')
     or has_table_privilege('authenticated','public.romax_gmail_ai_alerts','update')
     or has_table_privilege('service_role','public.romax_gmail_ai_alert_resolutions','insert')
     or has_table_privilege('anon','public.romax_gmail_ai_alert_resolutions','select')
  then raise exception 'excess or missing privilege'; end if;
end $$;

create function pg_temp.run(p_msg text,p_thread text,p_intent text,p_sender text default 'buyer@example.test',p_action text default 'create')
returns jsonb language plpgsql as $$
declare j public.romax_gmail_ai_queue; o uuid:='e3f00000-0000-4000-8000-00000000000a';
begin
  perform public.romax_gmail_ai_enqueue(o,p_msg,p_thread);
  select * into strict j from public.romax_gmail_ai_claim(o,1);
  return public.romax_gmail_ai_apply(o,j.id,j.lease_token,jsonb_build_object('action',p_action,'reason','synthetic',
    'intent',p_intent,'classifier_version','mock-1','references','[]'::jsonb,
    'evidence',jsonb_build_array(jsonb_build_object('messageId',p_msg,'excerpt','Synthetic excerpt')),
    'source',jsonb_build_object('subject','Synthetic '||p_msg,'sender',p_sender,'sender_authenticated',true,
      'received_at','2026-01-15T10:00:00Z','snippet','Synthetic snippet')));
end $$;
create function pg_temp.alert(p_thread text) returns uuid language sql as
$$ select id from public.romax_gmail_ai_alerts where organization_id='e3f00000-0000-4000-8000-00000000000a' and thread_id=p_thread order by created_at desc limit 1 $$;
create function pg_temp.decide_alert(p_thread text,p_action text,p_intent text,p_opportunity uuid default null,p_reason text default 'Synthetic reason',p_alert uuid default null)
returns jsonb language sql as
$$ select public.romax_commercial_alert_resolve('e3f00000-0000-4000-8000-00000000000a',coalesce(p_alert,pg_temp.alert(p_thread)),p_action,p_intent,p_reason,p_opportunity) $$;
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
  perform pg_temp.run('m-create','th-create','quote_request');
  perform pg_temp.run('m-link','th-link','follow_up');
  perform pg_temp.run('m-spam','th-spam','promotion');
end $$;
reset role;

-- The message that raised the alert is kept for the person; automation stayed off.
do $$ begin
  if (select count(*) from public.romax_gmail_ai_alerts where organization_id='e3f00000-0000-4000-8000-00000000000a'
      and status='pending' and subject like 'Synthetic %' and sender_email='buyer@example.test'
      and received_at is not null and snippet='Synthetic snippet')<>3 then raise exception 'alert source missing'; end if;
  if exists(select 1 from public.romax_opportunities where organization_id='e3f00000-0000-4000-8000-00000000000a') then raise exception 'automation created'; end if;
end $$;

-- Who may not resolve, and what is not a valid resolution.
create temp table ids as select pg_temp.alert('th-create') as create_alert;
grant select on ids to authenticated;
set local role authenticated;
do $$ declare a uuid; begin
  select create_alert into a from ids;
  perform pg_temp.as_user('e3f00000-0000-4000-8000-0000000000b1');
  perform pg_temp.fails(format('select pg_temp.decide_alert(null,''dismiss'',''spam'',null,''Synthetic reason'',%L)',a),'42501');
  perform pg_temp.fails(format('select public.romax_commercial_alert_resolve(''e3f00000-0000-4000-8000-00000000000b'',%L,''dismiss'',''spam'',''Synthetic reason'')',a),'P0002');
  if exists(select 1 from public.romax_gmail_ai_alerts where organization_id='e3f00000-0000-4000-8000-00000000000a') then raise exception 'cross-tenant read'; end if;
  perform pg_temp.as_user('e3f00000-0000-4000-8000-0000000000a3');
  perform pg_temp.fails(format('select pg_temp.decide_alert(null,''dismiss'',''spam'',null,''Synthetic reason'',%L)',a),'42501');
  perform pg_temp.as_user('e3f00000-0000-4000-8000-0000000000a1');
  perform pg_temp.fails($q$select pg_temp.decide_alert('th-create','dismiss','spam',null,'x')$q$,'22023');
  perform pg_temp.fails($q$select pg_temp.decide_alert('th-create','create','spam')$q$,'22023');
  perform pg_temp.fails($q$select pg_temp.decide_alert('th-create','link','follow_up')$q$,'22023');
  perform pg_temp.fails($q$select pg_temp.decide_alert('th-create','link','follow_up','00000000-0000-4000-8000-000000000001')$q$,'22023');
end $$;

-- Create, repeat (idempotent) and contradict.
do $$ declare first jsonb; again jsonb; other jsonb; o uuid; begin
  first:=pg_temp.decide_alert('th-create','create','quote_request');
  o:=(first->>'opportunity_id')::uuid;
  again:=pg_temp.decide_alert('th-create','create','quote_request');
  perform pg_temp.as_user('e3f00000-0000-4000-8000-0000000000a2');
  other:=pg_temp.decide_alert('th-create','dismiss','spam');
  if first->>'outcome'<>'resolved' or again->>'outcome'<>'unchanged' or (again->>'opportunity_id')::uuid<>o
     or other->>'outcome'<>'already_resolved' then raise exception 'idempotency: % % %',first,again,other; end if;
  if (select count(*) from public.romax_opportunities where source_thread_id='th-create')<>1 then raise exception 'duplicated'; end if;
  if (select status from public.romax_gmail_ai_alerts where thread_id='th-create')<>'confirmed' then raise exception 'status'; end if;
  if not exists(select 1 from public.romax_gmail_ai_alert_resolutions r where r.opportunity_id=o and r.original_intent='quote_request'
     and r.original_reason='automation_disabled' and r.corrected_intent='quote_request' and r.reason='Synthetic reason'
     and r.actor_id='e3f00000-0000-4000-8000-0000000000a1' and r.created_at is not null) then raise exception 'audit'; end if;
  -- A quote manager links the follow-up; another one is discarded with its corrected classification.
  if pg_temp.decide_alert('th-link','link','adjustment',o)->>'outcome'<>'resolved' then raise exception 'link'; end if;
  if pg_temp.decide_alert('th-spam','dismiss','spam')->>'outcome'<>'resolved' then raise exception 'dismiss'; end if;
  if (select string_agg(status,',' order by thread_id) from public.romax_gmail_ai_alerts)<>'confirmed,linked,dismissed' then raise exception 'statuses'; end if;
  if (select count(*) from public.romax_opportunities)<>1 then raise exception 'unexpected opportunity'; end if;
  if (select count(*) from public.romax_gmail_ai_decisions where action='alert' and intent in ('quote_request','follow_up','promotion'))<>3 then raise exception 'original classification changed'; end if;
  perform pg_temp.as_user('e3f00000-0000-4000-8000-0000000000b1');
  if exists(select 1 from public.romax_gmail_ai_alert_resolutions) then raise exception 'cross-tenant resolutions'; end if;
end $$;
reset role;
select pg_temp.fails($q$update public.romax_gmail_ai_alert_resolutions set reason='changed'$q$,(select '42501'));

-- Once automation is on, a later message in a conversation a person linked joins the same opportunity.
insert into public.romax_gmail_ai_settings values ('e3f00000-0000-4000-8000-00000000000a',true);
set local role service_role;
do $$ declare r jsonb; begin
  r:=pg_temp.run('m-link-2','th-link','follow_up','colleague@another.example','link');
  if r->>'action'<>'link' or (r->>'opportunity_id')::uuid<>(select opportunity_id from public.romax_gmail_ai_alert_resolutions where action='link')
    then raise exception 'follow-up of a linked conversation: %',r; end if;
end $$;
reset role;
rollback;
\echo 'ROMAX_GMAIL_IA_03F=PASS'
