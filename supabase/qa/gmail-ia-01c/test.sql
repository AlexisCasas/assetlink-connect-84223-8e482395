-- Synthetic data, disposable local stack only. Everything is rolled back.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('e1c00000-0000-4000-8000-0000000000a1','ia-owner-a@example.test'),
 ('e1c00000-0000-4000-8000-0000000000b1','ia-owner-b@example.test');
insert into public.organizations(id,name,organization_type,status) values
 ('e1c00000-0000-4000-8000-00000000000a','Synthetic IA A','provider_company','active'),
 ('e1c00000-0000-4000-8000-00000000000b','Synthetic IA B','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values
 ('e1c00000-0000-4000-8000-00000000000a','e1c00000-0000-4000-8000-0000000000a1','owner',true),
 ('e1c00000-0000-4000-8000-00000000000b','e1c00000-0000-4000-8000-0000000000b1','owner',true);
insert into public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at) values
 ('e1c00000-0000-4000-8000-00000000000a','connected','a@example.test','synthetic','e1c00000-0000-4000-8000-0000000000a1','2026-01-01T00:00:00Z'),
 ('e1c00000-0000-4000-8000-00000000000b','connected','b@example.test','synthetic','e1c00000-0000-4000-8000-0000000000b1','2026-01-01T00:00:00Z');

do $$ begin
  if has_function_privilege('authenticated','public.romax_gmail_ai_apply(uuid,uuid,uuid,jsonb)','execute')
     or has_function_privilege('anon','public.romax_gmail_ai_apply(uuid,uuid,uuid,jsonb)','execute')
     or has_function_privilege('authenticated','public.romax_gmail_ai_requeue(uuid,uuid,uuid)','execute')
     or has_function_privilege('authenticated','public.romax_gmail_ai_match(uuid,text,text[])','execute')
     or has_table_privilege('authenticated','public.romax_gmail_ai_decisions','insert')
     or has_table_privilege('authenticated','public.romax_gmail_ai_alerts','update')
     or has_table_privilege('authenticated','public.romax_gmail_ai_settings','select')
     or has_table_privilege('service_role','public.romax_gmail_ai_settings','update')
     or has_table_privilege('service_role','public.romax_gmail_ai_settings','insert')
     or has_table_privilege('service_role','public.romax_gmail_ai_decisions','update')
     or has_table_privilege('service_role','public.romax_gmail_ai_decisions','delete')
     or has_table_privilege('anon','public.romax_gmail_ai_alerts','select')
  then raise exception 'excess privilege'; end if;
  if exists(select 1 from pg_proc where proname like 'romax_gmail_ai_%' and prosecdef) then raise exception 'security definer'; end if;
  if exists(select 1 from pg_class where relname like 'romax_gmail_ai_%' and relkind='r' and not relrowsecurity) then raise exception 'rls missing'; end if;
end $$;

set local role service_role;

create function pg_temp.lease(p_msg text,p_thread text,p_org uuid default 'e1c00000-0000-4000-8000-00000000000a')
returns public.romax_gmail_ai_queue language plpgsql as $$
declare j public.romax_gmail_ai_queue;
begin
  perform public.romax_gmail_ai_enqueue(p_org,p_msg,p_thread);
  select * into strict j from public.romax_gmail_ai_claim(p_org,1);
  if j.message_id<>p_msg then raise exception 'claimed another job'; end if;
  return j;
end $$;

create function pg_temp.payload(p_msg text,p_action text,p_intent text,p_refs text[] default '{}',p_subject text default null)
returns jsonb language sql as $$
  select jsonb_build_object('action',p_action,'reason','synthetic_reason','intent',p_intent,'classifier_version','mock-1',
    'evidence',jsonb_build_array(jsonb_build_object('messageId',p_msg,'excerpt','Synthetic excerpt')),
    'references',to_jsonb(p_refs),
    'source',jsonb_build_object('subject',coalesce(p_subject,'Synthetic '||p_msg),'sender','buyer@example.test','sender_authenticated',true,
      'received_at','2026-01-15T10:00:00Z','snippet','Synthetic snippet'))
$$;

create function pg_temp.run(p_msg text,p_thread text,p_action text,p_intent text,p_refs text[] default '{}',p_subject text default null)
returns jsonb language plpgsql as $$
declare j public.romax_gmail_ai_queue;
begin
  j:=pg_temp.lease(p_msg,p_thread);
  return public.romax_gmail_ai_apply(j.organization_id,j.id,j.lease_token,pg_temp.payload(p_msg,p_action,p_intent,p_refs,p_subject));
end $$;

create function pg_temp.expect(p_result jsonb,p_action text,p_reason text,p_label text) returns void language plpgsql as $$
begin
  if p_result->>'outcome' is distinct from 'applied' or p_result->>'action' is distinct from p_action
     or (p_reason is not null and p_result->>'reason' is distinct from p_reason) then
    raise exception '%: expected %/% got %',p_label,p_action,p_reason,p_result;
  end if;
end $$;

create function pg_temp.opportunities() returns bigint language sql as
$$ select count(*) from public.romax_opportunities where organization_id='e1c00000-0000-4000-8000-00000000000a' $$;

-- 40: flag is OFF when no row exists.
do $$ begin
  perform pg_temp.expect(pg_temp.run('off-1','th-off','create','quote_request'),'alert','automation_disabled','flag off');
  if pg_temp.opportunities()<>0 then raise exception 'flag off created'; end if;
end $$;

reset role;
insert into public.romax_gmail_ai_settings values ('e1c00000-0000-4000-8000-00000000000a',true);
set local role service_role;

-- 01/03/26: create with unknown client, then replay.
do $$
declare j public.romax_gmail_ai_queue; r jsonb; o public.romax_opportunities;
begin
  j:=pg_temp.lease('m-create','th-create');
  r:=public.romax_gmail_ai_apply(j.organization_id,j.id,j.lease_token,pg_temp.payload('m-create','create','quote_request','{SC-20001}','Pintado de oficinas'));
  perform pg_temp.expect(r,'create',null,'create');
  select * into strict o from public.romax_opportunities where id=(r->>'opportunity_id')::uuid;
  if o.source_system<>'gmail' or o.commercial_client_id is not null or o.match_status<>'unmatched'
     or o.created_by is not null or o.status<>'new' or o.source_message_id<>'m-create' then raise exception 'opportunity shape'; end if;
  if (select state from public.romax_gmail_ai_queue where id=j.id)<>'done' then raise exception 'job not closed'; end if;
  r:=public.romax_gmail_ai_apply(j.organization_id,j.id,j.lease_token,pg_temp.payload('m-create','create','quote_request'));
  if r->>'outcome'<>'noop' or (r->>'opportunity_id')::uuid<>o.id then raise exception 'replay %',r; end if;
  if public.romax_gmail_ai_enqueue(j.organization_id,'m-create','th-create')<>j.id then raise exception 're-enqueue'; end if;
  if (select count(*) from public.romax_gmail_ai_claim(j.organization_id,5))<>0 then raise exception 'done reclaimed'; end if;
  if pg_temp.opportunities()<>1 then raise exception 'duplicate after replay'; end if;
end $$;

-- 04/08/10/12/32: follow-ups and repeated requests link, never duplicate or modify.
do $$
declare before public.romax_opportunities; after public.romax_opportunities;
begin
  select * into strict before from public.romax_opportunities where source_message_id='m-create';
  perform pg_temp.expect(pg_temp.run('m-follow','th-create','link','follow_up'),'link',null,'thread follow-up');
  perform pg_temp.expect(pg_temp.run('m-repeat','th-create','create','quote_request'),'link','existing_opportunity','repeat in thread');
  perform pg_temp.expect(pg_temp.run('m-ref','th-other-1','link','adjustment','{SC-20001}'),'link',null,'reference adjustment');
  perform pg_temp.expect(pg_temp.run('m-cross','th-other-2','create','quote_request','{SC-20001}'),'link','existing_opportunity','cross-thread duplicate');
  perform pg_temp.expect(pg_temp.run('m-award','th-other-3','link','award','{SC-20001}'),'link',null,'award');
  select * into strict after from public.romax_opportunities where id=before.id;
  if after is distinct from before then raise exception 'link modified the opportunity'; end if;
  if pg_temp.opportunities()<>1 then raise exception 'link created rows'; end if;
end $$;

-- 09/20/32: alerts.
do $$ begin
  perform pg_temp.expect(pg_temp.run('m-dup','th-dup','create','quote_request','{}','RE: Pintado de oficinas'),'alert','possible_duplicate','same subject and sender');
  perform pg_temp.expect(pg_temp.run('m-multi','th-multi','link','follow_up','{SC-20001,SC-99999}'),'alert','conflicting_match','several references');
  perform pg_temp.expect(pg_temp.run('m-nomatch','th-nomatch','link','follow_up','{SC-55555}'),'alert','no_unique_match','follow-up without match');
  perform pg_temp.expect(pg_temp.run('m-wait','th-nomatch','create','quote_request'),'alert','pending_alert','no creation while alert is open');
  if (select count(*) from public.romax_gmail_ai_alerts where thread_id='th-nomatch')<>1 then raise exception 'duplicated alert'; end if;
  if pg_temp.opportunities()<>1 then raise exception 'alert created an opportunity'; end if;
end $$;

-- 14/15: exclusions are audited; an exclusion that matches an opportunity is escalated.
do $$ begin
  perform pg_temp.expect(pg_temp.run('m-ads','th-ads','exclude','promotion'),'exclude',null,'exclude');
  perform pg_temp.expect(pg_temp.run('m-ads2','th-create','exclude','other'),'alert','exclusion_matches_opportunity','exclusion with match');
  if pg_temp.opportunities()<>1 then raise exception 'exclude created'; end if;
  if not exists(select 1 from public.romax_gmail_ai_decisions where message_id='m-ads' and action='exclude' and opportunity_id is null)
  then raise exception 'exclusion not audited'; end if;
end $$;

-- Evidence must come from the processed message.
do $$
declare j public.romax_gmail_ai_queue;
begin
  j:=pg_temp.lease('m-evidence','th-evidence');
  perform pg_temp.expect(public.romax_gmail_ai_apply(j.organization_id,j.id,j.lease_token,pg_temp.payload('some-other-message','create','quote_request')),
    'alert','evidence_not_from_message','foreign evidence');
end $$;

-- gmail-ia-03a: the database refuses commercial effects from an unauthenticated sender,
-- whether the server says so or says nothing.
do $$
declare j public.romax_gmail_ai_queue; before bigint:=pg_temp.opportunities();
begin
  j:=pg_temp.lease('m-spoof','th-spoof');
  perform pg_temp.expect(public.romax_gmail_ai_apply(j.organization_id,j.id,j.lease_token,
    jsonb_set(pg_temp.payload('m-spoof','create','quote_request'),'{source,sender_authenticated}','false')),
    'alert','unauthenticated_sender','spoofed sender');
  j:=pg_temp.lease('m-unsaid','th-unsaid');
  perform pg_temp.expect(public.romax_gmail_ai_apply(j.organization_id,j.id,j.lease_token,
    pg_temp.payload('m-unsaid','create','quote_request') #- '{source,sender_authenticated}'),
    'alert','unauthenticated_sender','authentication not stated');
  if pg_temp.opportunities()<>before then raise exception 'unauthenticated sender created an opportunity'; end if;
end $$;

-- 24/28/29/31: retry, wrong tenant, stale token, expired lease.
do $$
declare j public.romax_gmail_ai_queue; r jsonb; n bigint:=pg_temp.opportunities();
begin
  j:=pg_temp.lease('m-stale','th-stale');
  r:=public.romax_gmail_ai_apply('e1c00000-0000-4000-8000-00000000000b',j.id,j.lease_token,pg_temp.payload('m-stale','create','quote_request'));
  if r->>'outcome'<>'lease_lost' then raise exception 'wrong tenant %',r; end if;
  r:=public.romax_gmail_ai_apply(j.organization_id,j.id,gen_random_uuid(),pg_temp.payload('m-stale','create','quote_request'));
  if r->>'outcome'<>'lease_lost' then raise exception 'stale token %',r; end if;
  update public.romax_gmail_ai_queue set lease_until=clock_timestamp()-interval '1 second' where id=j.id;
  r:=public.romax_gmail_ai_apply(j.organization_id,j.id,j.lease_token,pg_temp.payload('m-stale','create','quote_request'));
  if r->>'outcome'<>'lease_lost' then raise exception 'expired lease %',r; end if;
  select * into strict j from public.romax_gmail_ai_claim(j.organization_id,1);
  r:=public.romax_gmail_ai_apply(j.organization_id,j.id,j.lease_token,'{"action":"retry","error_code":"provider"}');
  if r->>'outcome'<>'retry' or r->>'state'<>'retry' then raise exception 'retry %',r; end if;
  if pg_temp.opportunities()<>n or exists(select 1 from public.romax_gmail_ai_decisions where queue_id=j.id)
  then raise exception 'rejected calls left effects'; end if;
  if (public.romax_gmail_ai_match('e1c00000-0000-4000-8000-00000000000b','th-create','{SC-20001}'))->>'status'<>'none'
  then raise exception 'cross-tenant match'; end if;
end $$;

-- 30/34: a failing audit write rolls back the opportunity and leaves the job recoverable.
reset role;
create function public.qa_fail_decision() returns trigger language plpgsql as $$
begin raise exception 'synthetic write failure'; end $$;
create trigger qa_fail before insert on public.romax_gmail_ai_decisions for each row execute function public.qa_fail_decision();
set local role service_role;
do $$
declare j public.romax_gmail_ai_queue; n bigint:=pg_temp.opportunities();
begin
  j:=pg_temp.lease('m-rollback','th-rollback');
  begin
    perform public.romax_gmail_ai_apply(j.organization_id,j.id,j.lease_token,pg_temp.payload('m-rollback','create','quote_request'));
    raise exception 'expected failure missing';
  exception when others then
    if sqlerrm<>'synthetic write failure' then raise; end if;
  end;
  if pg_temp.opportunities()<>n then raise exception 'partial opportunity'; end if;
  if (select state from public.romax_gmail_ai_queue where id=j.id)<>'processing' then raise exception 'false completion'; end if;
end $$;
reset role;
drop trigger qa_fail on public.romax_gmail_ai_decisions;

-- A lease that expires while the transaction is working also rolls everything back.
create or replace function public.qa_fail_decision() returns trigger language plpgsql as $$
begin perform pg_sleep(1.5); return new; end $$;
create trigger qa_slow before insert on public.romax_gmail_ai_decisions for each row execute function public.qa_fail_decision();
set local role service_role;
do $$
declare j public.romax_gmail_ai_queue; n bigint:=pg_temp.opportunities();
begin
  j:=pg_temp.lease('m-slow','th-slow');
  update public.romax_gmail_ai_queue set lease_until=clock_timestamp()+interval '1 second' where id=j.id;
  begin
    perform public.romax_gmail_ai_apply(j.organization_id,j.id,j.lease_token,pg_temp.payload('m-slow','create','quote_request'));
    raise exception 'expected failure missing';
  exception when serialization_failure or sqlstate 'PGRST' then null;
  end;
  if pg_temp.opportunities()<>n then raise exception 'effects after lease expiry'; end if;
end $$;
reset role;
drop trigger qa_slow on public.romax_gmail_ai_decisions;
drop function public.qa_fail_decision();
-- Park the two jobs left in processing so later claims are deterministic.
update public.romax_gmail_ai_queue set state='done',lease_token=null,lease_until=null
 where message_id in ('m-rollback','m-slow');
update public.romax_gmail_ai_queue set available_at=now()+interval '1 day' where message_id='m-stale';
set local role service_role;

-- 38/39: exhausted retries become dead-letter; only an owner or admin recovers them.
do $$
declare j public.romax_gmail_ai_queue; r jsonb; a uuid:='e1c00000-0000-4000-8000-00000000000a';
begin
  j:=pg_temp.lease('m-dead','th-dead');
  for i in 1..5 loop
    r:=public.romax_gmail_ai_apply(a,j.id,j.lease_token,'{"action":"retry","error_code":"timeout"}');
    if i<5 then
      update public.romax_gmail_ai_queue set available_at=clock_timestamp()-interval '1 second' where id=j.id;
      select * into strict j from public.romax_gmail_ai_claim(a,1);
    end if;
  end loop;
  if r->>'state'<>'dead' then raise exception 'not dead %',r; end if;
  begin
    perform public.romax_gmail_ai_requeue(a,j.id,'e1c00000-0000-4000-8000-0000000000b1');
    raise exception 'foreign owner recovered';
  exception when insufficient_privilege then null;
  end;
  if not public.romax_gmail_ai_requeue(a,j.id,'e1c00000-0000-4000-8000-0000000000a1') then raise exception 'recovery'; end if;
  if public.romax_gmail_ai_requeue(a,j.id,'e1c00000-0000-4000-8000-0000000000a1') then raise exception 'double recovery'; end if;
  select * into strict j from public.romax_gmail_ai_claim(a,1);
  if j.message_id<>'m-dead' or j.attempts<>1 then raise exception 'recovered claim'; end if;
  if (select count(*) from public.romax_gmail_ai_recoveries where queue_id=j.id and previous_error='timeout')<>1
  then raise exception 'recovery not audited'; end if;
end $$;

-- Audit is immutable even for the owner of the table.
reset role;
do $$ begin
  begin
    delete from public.romax_gmail_ai_decisions;
    raise exception 'audit deleted';
  exception when insufficient_privilege then null;
  end;
end $$;

-- 31/35: RLS by organization; manual workflow unchanged.
set local role authenticated;
select set_config('request.jwt.claim.sub','e1c00000-0000-4000-8000-0000000000b1',true);
do $$ begin
  if (select count(*) from public.romax_gmail_ai_alerts)<>0 or (select count(*) from public.romax_gmail_ai_decisions)<>0
  then raise exception 'organization B can read organization A'; end if;
end $$;
select set_config('request.jwt.claim.sub','e1c00000-0000-4000-8000-0000000000a1',true);
do $$ begin
  if (select count(*) from public.romax_gmail_ai_alerts)=0 or (select count(*) from public.romax_gmail_ai_decisions)=0
  then raise exception 'owner cannot read own audit'; end if;
  insert into public.romax_opportunities(organization_id,source_system,subject)
    values('e1c00000-0000-4000-8000-00000000000a','manual','Synthetic manual');
end $$;
reset role;
rollback;
select 'ROMAX_GMAIL_IA_01C_SQL=PASS' as result;
