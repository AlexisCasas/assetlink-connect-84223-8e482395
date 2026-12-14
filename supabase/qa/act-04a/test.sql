-- ACT-04A. Synthetic data, disposable local stack only. Rolled back.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('a4a00000-0000-4000-8000-0000000000a1','pilot-owner-a@example.test'),
 ('a4a00000-0000-4000-8000-0000000000b1','pilot-owner-b@example.test');
insert into public.organizations(id,name,organization_type,status) values
 ('a4a00000-0000-4000-8000-00000000000a','Synthetic pilot A','provider_company','active'),
 ('a4a00000-0000-4000-8000-00000000000b','Synthetic pilot B','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values
 ('a4a00000-0000-4000-8000-00000000000a','a4a00000-0000-4000-8000-0000000000a1','owner',true),
 ('a4a00000-0000-4000-8000-00000000000b','a4a00000-0000-4000-8000-0000000000b1','owner',true);
insert into public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at) values
 ('a4a00000-0000-4000-8000-00000000000a','connected','pa@example.test','synthetic','a4a00000-0000-4000-8000-0000000000a1','2026-01-01T00:00:00Z'),
 ('a4a00000-0000-4000-8000-00000000000b','connected','pb@example.test','synthetic','a4a00000-0000-4000-8000-0000000000b1','2026-01-01T00:00:00Z');
insert into public.romax_gmail_ai_settings(organization_id,auto_actions_enabled) values
 ('a4a00000-0000-4000-8000-00000000000a',true),('a4a00000-0000-4000-8000-00000000000b',true)
 on conflict (organization_id) do update set auto_actions_enabled=true;

-- Each message is its own conversation and subject unless a thread is given.
create function pg_temp.run(p_org text,p_msg text,p_sender text,p_thread text default null,p_authentic boolean default true)
returns text language plpgsql as $$
declare j public.romax_gmail_ai_queue; o uuid:=('a4a00000-0000-4000-8000-00000000000'||p_org)::uuid; r jsonb;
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
$$ select count(*)::text from public.romax_opportunities where organization_id=('a4a00000-0000-4000-8000-00000000000'||p_org)::uuid and source_system='gmail' $$;

-- Business days, Lima. 2026-12-14 is a Monday.
select pg_temp.check('five days from Monday',public.romax_gmail_ai_pilot_expiry('2026-12-14T15:00:00Z',5,'{}')::text,
  '2026-12-22T05:00:00+00:00'::timestamptz::text);
select pg_temp.check('a holiday does not count',public.romax_gmail_ai_pilot_expiry('2026-12-23T15:00:00Z',2,'{2026-12-25}')::text,
  '2026-12-29T05:00:00+00:00'::timestamptz::text);
select pg_temp.check('late Friday in Lima is still Friday',public.romax_gmail_ai_pilot_expiry('2026-12-19T03:00:00Z',1,'{}')::text,
  '2026-12-22T05:00:00+00:00'::timestamptz::text);

-- Fail closed without a pilot.
set local role service_role;
select pg_temp.check('no pilot',pg_temp.run('a','m-0','buyer0@example.test'),'alert:pilot_not_started');
select pg_temp.check('nothing created',pg_temp.created('a'),'0');
reset role;

select public.romax_gmail_ai_pilot_start('a4a00000-0000-4000-8000-00000000000a');
select pg_temp.check('defaults',(select daily_limit||'/'||total_limit||'/'||business_days from public.romax_gmail_ai_pilots
  where organization_id='a4a00000-0000-4000-8000-00000000000a'),'3/10/5');

set local role service_role;
select pg_temp.check('first',pg_temp.run('a','m-1','buyer1@example.test'),'create:verified_new_request');
select pg_temp.check('second',pg_temp.run('a','m-2','buyer2@example.test'),'create:verified_new_request');
select pg_temp.check('third',pg_temp.run('a','m-3','buyer3@example.test'),'create:verified_new_request');
select pg_temp.check('fourth of the day',pg_temp.run('a','m-4','buyer4@example.test'),'alert:pilot_daily_limit');
select pg_temp.check('links continue at the daily limit',split_part(pg_temp.run('a','m-1b','buyer1@example.test','t-m-1'),':',1),'link');
select pg_temp.check('an unauthenticated sender keeps its own reason',pg_temp.run('a','m-5','buyer5@example.test',null,false),'alert:unauthenticated_sender');
select pg_temp.check('three requests',pg_temp.created('a'),'3');
select pg_temp.check('the fourth waits for a person',(select count(*)::text from public.romax_gmail_ai_alerts
  where organization_id='a4a00000-0000-4000-8000-00000000000a' and thread_id='t-m-4' and status='pending'),'1');
select pg_temp.check('the reason is recorded',(select reason||'/'||requested_action from public.romax_gmail_ai_decisions
  where organization_id='a4a00000-0000-4000-8000-00000000000a' and message_id='m-4'),'pilot_daily_limit/create');
-- Another organization has its own pilot and counts.
select pg_temp.check('isolation: no pilot for B',pg_temp.run('b','m-b0','buyer1@example.test'),'alert:pilot_not_started');
reset role;

-- Yesterday's creations do not count today, but still count for the phase.
alter table public.romax_gmail_ai_decisions disable trigger user;
update public.romax_gmail_ai_pilots set starts_at=starts_at-interval '3 days' where organization_id='a4a00000-0000-4000-8000-00000000000a';
update public.romax_gmail_ai_decisions set created_at=created_at-interval '1 day'
  where organization_id='a4a00000-0000-4000-8000-00000000000a' and action='create';
alter table public.romax_gmail_ai_decisions enable trigger user;
update public.romax_gmail_ai_pilots set total_limit=4 where organization_id='a4a00000-0000-4000-8000-00000000000a';
set local role service_role;
select pg_temp.check('a new day',pg_temp.run('a','m-6','buyer6@example.test'),'create:verified_new_request');
select pg_temp.check('phase total',pg_temp.run('a','m-7','buyer7@example.test'),'alert:pilot_total_limit');
reset role;

-- A sender a person discarded goes to a person, for creating and linking.
update public.romax_opportunities set status='discarded'
  where organization_id='a4a00000-0000-4000-8000-00000000000a' and sender_email='buyer2@example.test';
select public.romax_gmail_ai_pilot_start('a4a00000-0000-4000-8000-00000000000a',5,3,10);
set local role service_role;
select pg_temp.check('discarded sender',pg_temp.run('a','m-8','Buyer2@example.test'),'alert:pilot_dismissed_sender');
reset role;

-- Expiry closes both effects.
update public.romax_gmail_ai_pilots set starts_at=clock_timestamp()-interval '10 days',expires_at=clock_timestamp()-interval '1 second'
  where organization_id='a4a00000-0000-4000-8000-00000000000a' and stopped_at is null;
set local role service_role;
select pg_temp.check('expired: no creation',pg_temp.run('a','m-9','buyer9@example.test'),'alert:pilot_expired');
select pg_temp.check('expired: no link',pg_temp.run('a','m-3b','buyer3@example.test','t-m-3'),'alert:pilot_expired');
reset role;

-- Stop: switch off and close, immediately.
select public.romax_gmail_ai_pilot_start('a4a00000-0000-4000-8000-00000000000a');
select public.romax_gmail_ai_pilot_stop('a4a00000-0000-4000-8000-00000000000a');
set local role service_role;
select pg_temp.check('switched off',pg_temp.run('a','m-10','buyer10@example.test'),'alert:automation_disabled');
reset role;
update public.romax_gmail_ai_settings set auto_actions_enabled=true where organization_id='a4a00000-0000-4000-8000-00000000000a';
set local role service_role;
select pg_temp.check('a stopped pilot stays closed',pg_temp.run('a','m-11','buyer11@example.test'),'alert:pilot_stopped');
reset role;

-- Permissions: only the operator starts or stops; nobody writes the table from the application.
set local role service_role;
select pg_temp.fails($q$select public.romax_gmail_ai_pilot_start('a4a00000-0000-4000-8000-00000000000a')$q$,'42501');
select pg_temp.fails($q$update public.romax_gmail_ai_pilots set daily_limit=20$q$,'42501');
reset role;
set local role anon;
select pg_temp.fails($q$select * from public.romax_gmail_ai_pilots$q$,'42501');
select pg_temp.fails($q$select public.romax_gmail_ai_pilot_stop('a4a00000-0000-4000-8000-00000000000a')$q$,'42501');
reset role;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a4a00000-0000-4000-8000-0000000000b1","role":"authenticated"}',true);
select pg_temp.check('owner B sees nothing of A',(select count(*)::text from public.romax_gmail_ai_pilots),'0');
select pg_temp.fails($q$select public.romax_gmail_ai_pilot_start('a4a00000-0000-4000-8000-00000000000b')$q$,'42501');
select pg_temp.fails($q$insert into public.romax_gmail_ai_pilots(organization_id,daily_limit,total_limit,business_days,starts_at,expires_at)
  values('a4a00000-0000-4000-8000-00000000000b',3,10,5,now(),now()+interval '1 day')$q$,'42501');
select set_config('request.jwt.claims','{"sub":"a4a00000-0000-4000-8000-0000000000a1","role":"authenticated"}',true);
select pg_temp.check('owner A reads its pilots',(select (count(*)>0)::text from public.romax_gmail_ai_pilots),'true');
reset role;
select pg_temp.fails($q$select public.romax_gmail_ai_pilot_start('a4a00000-0000-4000-8000-00000000000a',5,21,10)$q$,'23514');
rollback;
\echo ROMAX_ACT_04A_PILOT=PASS
