-- GMAIL-V2-03 (Q05, Q15, Q19). Synthetic data, disposable local stack only. Everything is rolled back.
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
do $$ declare o uuid:='e5f00000-0000-4000-8000-00000000000a'; begin
  if pg_temp.run('c-1','tc-1','alert','other','cliente@empresa.example')->>'action'<>'alert' then raise exception 'no alert'; end if;
  perform pg_temp.run('c-2','tc-1','alert','quote_request','cliente@empresa.example');
  if (select count(*) from public.romax_gmail_ai_alerts where organization_id=o and thread_id='tc-1')<>1
    then raise exception 'a second alert for the same conversation'; end if;
  if (select count(*) from public.romax_gmail_ai_messages where organization_id=o and thread_id='tc-1')<>2
    or not exists(select 1 from public.romax_gmail_ai_messages where organization_id=o and message_id='c-2' and intent='quote_request')
    then raise exception 'the later message is not visible'; end if;
  if (select count(*) from public.romax_opportunities where organization_id=o)<>0 then raise exception 'unexpected opportunity'; end if;
end $$;
reset role;
select pg_temp.as_user('e5f00000-0000-4000-8000-0000000000a1');
set local role authenticated;
do $$ begin
  if (select count(*) from public.romax_gmail_ai_messages)<>2 then raise exception 'member cannot read the conversation'; end if;
  perform pg_temp.fails($q$insert into public.romax_gmail_ai_messages(organization_id,thread_id,message_id,action,reason) values('e5f00000-0000-4000-8000-00000000000a','x','y','alert','ambiguous')$q$,'42501');
end $$;
reset role;
select pg_temp.as_user('e5f00000-0000-4000-8000-0000000000b1');
set local role authenticated;
do $$ begin
  if (select count(*) from public.romax_gmail_ai_messages)<>0 then raise exception 'cross-organization read'; end if;
end $$;
rollback;
\echo ROMAX_GMAIL_V2_CONVERSATIONS=PASS
