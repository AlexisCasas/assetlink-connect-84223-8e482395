-- ACT-05. Synthetic data, disposable local stack only. Rolled back.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('a5a00000-0000-4000-8000-0000000000a1','auto-owner-a@example.test'),
 ('a5a00000-0000-4000-8000-0000000000b1','auto-owner-b@example.test');
insert into public.organizations(id,name,organization_type,status) values
 ('a5a00000-0000-4000-8000-00000000000a','Synthetic auto A','provider_company','active'),
 ('a5a00000-0000-4000-8000-00000000000b','Synthetic auto B','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values
 ('a5a00000-0000-4000-8000-00000000000a','a5a00000-0000-4000-8000-0000000000a1','owner',true),
 ('a5a00000-0000-4000-8000-00000000000b','a5a00000-0000-4000-8000-0000000000b1','owner',true);
insert into public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at) values
 ('a5a00000-0000-4000-8000-00000000000a','connected','aa@example.test','synthetic','a5a00000-0000-4000-8000-0000000000a1','2026-01-01T00:00:00Z'),
 ('a5a00000-0000-4000-8000-00000000000b','connected','ab@example.test','synthetic','a5a00000-0000-4000-8000-0000000000b1','2026-01-01T00:00:00Z');
insert into public.romax_gmail_ai_settings(organization_id,auto_actions_enabled) values
 ('a5a00000-0000-4000-8000-00000000000a',true),('a5a00000-0000-4000-8000-00000000000b',true)
 on conflict (organization_id) do update set auto_actions_enabled=true;

-- Each message is its own conversation and subject unless a thread is given.
create function pg_temp.run(p_org text,p_msg text,p_sender text,p_thread text default null,p_authentic boolean default true)
returns text language plpgsql as $$
declare j public.romax_gmail_ai_queue; o uuid:=('a5a00000-0000-4000-8000-00000000000'||p_org)::uuid; r jsonb;
begin
  perform public.romax_gmail_ai_enqueue(o,p_msg,coalesce(p_thread,'t-'||p_msg));
  select * into strict j from public.romax_gmail_ai_claim(o,1);
  r:=public.romax_gmail_ai_apply(o,j.id,j.lease_token,jsonb_build_object('action','create','reason','verified_new_request',
    'intent','quote_request','classifier_version','mock-1','references','[]'::jsonb,
    'evidence',jsonb_build_array(jsonb_build_object('messageId',p_msg,'excerpt','Synthetic excerpt')),
    'source',jsonb_build_object('subject','Synthetic '||p_msg,'sender',p_sender,'sender_authenticated',p_authentic,
      'received_at','2026-01-15T10:00:00Z','snippet','Synthetic snippet')));
  return (r->>'action')||':'||(r->>'reason');
end $$;
create function pg_temp.check(p_label text,p_got text,p_want text) returns void language plpgsql as $$
begin if p_got is distinct from p_want then raise exception '%: expected %, got %',p_label,p_want,p_got; end if; end $$;
create function pg_temp.fails(p_sql text,p_state text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlstate=p_state then return; end if;
    raise exception 'expected % got % %',p_state,sqlstate,sqlerrm;
  end;
  raise exception 'expected % but succeeded: %',p_state,p_sql;
end $$;
create function pg_temp.created(p_org text) returns text language sql as
$$ select count(*)::text from public.romax_opportunities where organization_id=('a5a00000-0000-4000-8000-00000000000'||p_org)::uuid and source_system='gmail' $$;

create function pg_temp.new_day() returns void language plpgsql as $$
begin
  alter table public.romax_gmail_ai_decisions disable trigger user;
  update public.romax_gmail_ai_decisions set created_at=created_at-interval '1 day'
    where organization_id in ('a5a00000-0000-4000-8000-00000000000a','a5a00000-0000-4000-8000-00000000000b') and action='create';
  alter table public.romax_gmail_ai_decisions enable trigger user;
end $$;

-- Only the operator starts it, and only with a daily limit.
set local role service_role;
select pg_temp.fails($q$select public.romax_gmail_ai_automation_start('a5a00000-0000-4000-8000-00000000000a',2)$q$,'42501');
reset role;
set local role authenticated;
select pg_temp.fails($q$select public.romax_gmail_ai_automation_start('a5a00000-0000-4000-8000-00000000000a',2)$q$,'42501');
reset role;
select pg_temp.fails($q$select public.romax_gmail_ai_automation_start('a5a00000-0000-4000-8000-00000000000a',null)$q$,'22023');
select pg_temp.fails($q$select public.romax_gmail_ai_automation_start('a5a00000-0000-4000-8000-00000000000a',21)$q$,'23514');
select pg_temp.fails($q$insert into public.romax_gmail_ai_pilots(organization_id,daily_limit,total_limit,starts_at)
  values('a5a00000-0000-4000-8000-00000000000a',2,10,now())$q$,'23514');

select public.romax_gmail_ai_automation_start('a5a00000-0000-4000-8000-00000000000a',2);
select pg_temp.check('no expiry and no total',(select daily_limit||'/'||num_nulls(business_days,expires_at,total_limit)
  from public.romax_gmail_ai_pilots where organization_id='a5a00000-0000-4000-8000-00000000000a'),'2/3');

set local role service_role;
select pg_temp.check('first',pg_temp.run('a','m-1','buyer1@example.test'),'create:verified_new_request');
select pg_temp.check('second',pg_temp.run('a','m-2','buyer2@example.test'),'create:verified_new_request');
select pg_temp.check('daily limit',pg_temp.run('a','m-3','buyer3@example.test'),'alert:pilot_daily_limit');
select pg_temp.check('links have no limit',split_part(pg_temp.run('a','m-1b','buyer1@example.test','t-m-1'),':',1),'link');
select pg_temp.check('unauthenticated sender',pg_temp.run('a','m-4','buyer4@example.test',null,false),'alert:unauthenticated_sender');
select pg_temp.check('isolation',pg_temp.run('b','m-b1','buyer1@example.test'),'alert:pilot_not_started');
reset role;

-- Months later it is still in force and nothing accumulates against it.
update public.romax_gmail_ai_pilots set starts_at=starts_at-interval '200 days'
  where organization_id='a5a00000-0000-4000-8000-00000000000a';
do $$
begin
  for i in 1..6 loop
    perform pg_temp.new_day();
    set local role service_role;
    perform pg_temp.check('day '||i||' first',pg_temp.run('a','d'||i||'-1','d'||i||'a@example.test'),'create:verified_new_request');
    perform pg_temp.check('day '||i||' second',pg_temp.run('a','d'||i||'-2','d'||i||'b@example.test'),'create:verified_new_request');
    reset role;
  end loop;
end $$;
select pg_temp.check('fourteen requests',pg_temp.created('a'),'14');

-- Changing the limit on the same day does not restart today's count.
select public.romax_gmail_ai_automation_start('a5a00000-0000-4000-8000-00000000000a',3);
set local role service_role;
select pg_temp.check('one more',pg_temp.run('a','m-5','buyer5@example.test'),'create:verified_new_request');
select pg_temp.check('then the new limit',pg_temp.run('a','m-6','buyer6@example.test'),'alert:pilot_daily_limit');
reset role;
select pg_temp.check('one period open, both kept',(select count(*)||'/'||count(*) filter (where stopped_at is null)
  from public.romax_gmail_ai_pilots where organization_id='a5a00000-0000-4000-8000-00000000000a'),'2/1');

select pg_temp.new_day();
update public.romax_opportunities set status='discarded'
  where organization_id='a5a00000-0000-4000-8000-00000000000a' and sender_email='buyer2@example.test';
set local role service_role;
select pg_temp.check('discarded sender',pg_temp.run('a','m-7','buyer2@example.test'),'alert:pilot_dismissed_sender');
reset role;

-- Immediate stop, and starting again.
select public.romax_gmail_ai_pilot_stop('a5a00000-0000-4000-8000-00000000000a');
set local role service_role;
select pg_temp.check('switched off',pg_temp.run('a','m-8','buyer8@example.test'),'alert:automation_disabled');
reset role;
update public.romax_gmail_ai_settings set auto_actions_enabled=true where organization_id='a5a00000-0000-4000-8000-00000000000a';
set local role service_role;
select pg_temp.check('stays stopped',pg_temp.run('a','m-9','buyer9@example.test'),'alert:pilot_stopped');
reset role;
select public.romax_gmail_ai_automation_start('a5a00000-0000-4000-8000-00000000000a',2);
set local role service_role;
select pg_temp.check('resumed',pg_temp.run('a','m-10','buyer10@example.test'),'create:verified_new_request');
reset role;
-- A bounded pilot replaces it and still expires.
select public.romax_gmail_ai_pilot_start('a5a00000-0000-4000-8000-00000000000a');
update public.romax_gmail_ai_pilots set starts_at=clock_timestamp()-interval '10 days',expires_at=clock_timestamp()-interval '1 second'
  where organization_id='a5a00000-0000-4000-8000-00000000000a' and stopped_at is null;
set local role service_role;
select pg_temp.check('a pilot still expires',pg_temp.run('a','m-11','buyer11@example.test'),'alert:pilot_expired');

-- A message deleted before it was read closes with no source: audited, no alert, nothing kept.
select public.romax_gmail_ai_enqueue('a5a00000-0000-4000-8000-00000000000a','gone-1','t-gone-1');
do $$
declare j public.romax_gmail_ai_queue; r jsonb; o uuid:='a5a00000-0000-4000-8000-00000000000a';
begin
  select * into strict j from public.romax_gmail_ai_claim(o,1);
  perform pg_temp.check('gone claimed',j.message_id,'gone-1');
  r:=public.romax_gmail_ai_apply(o,j.id,j.lease_token,jsonb_build_object('action','exclude','reason','message_not_found',
    'intent',null,'classifier_version','mock-1','evidence','[]'::jsonb,'references','[]'::jsonb,'policy_version','gmail-v2-p1'));
  perform pg_temp.check('gone closes',(r->>'outcome')||':'||(r->>'action')||':'||(r->>'reason'),'applied:exclude:message_not_found');
  perform pg_temp.check('gone job done',(select state from public.romax_gmail_ai_queue where id=j.id),'done');
  perform pg_temp.check('gone is audited',(select count(*)::text from public.romax_gmail_ai_decisions where queue_id=j.id),'1');
  perform pg_temp.check('gone keeps nothing',(
    (select count(*) from public.romax_gmail_ai_alerts where thread_id='t-gone-1')+
    (select count(*) from public.romax_gmail_ai_exclusions where thread_id='t-gone-1')+
    (select count(*) from public.romax_gmail_ai_messages where thread_id='t-gone-1'))::text,'0');
end $$;
reset role;
rollback;
\echo ROMAX_ACT_05_AUTOMATION=PASS
