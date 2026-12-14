-- GMAIL-V2-04 (Q01, Q13, Q14, Q15, Q18, Q21). Synthetic data, disposable local stack only. Rolled back.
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

insert into public.romax_gmail_ai_settings(organization_id,auto_actions_enabled) values ('e5f00000-0000-4000-8000-00000000000a',false)
  on conflict (organization_id) do update set auto_actions_enabled=false;
insert into public.romax_opportunities(organization_id,source_system,subject,sender_email,received_at)
  values ('e5f00000-0000-4000-8000-00000000000a','manual','Synthetic earlier request','old@empresa.example','2025-01-01T00:00:00Z');
create temp table before_rows as select to_jsonb(o) j from public.romax_opportunities o where organization_id='e5f00000-0000-4000-8000-00000000000a';

set local role service_role;
do $$ declare o uuid:='e5f00000-0000-4000-8000-00000000000a'; begin
  if pg_temp.run('k-1','tk-1','create','quote_request','compras@empresa.example')->>'reason'<>'automation_disabled'
    or exists(select 1 from public.romax_opportunities where organization_id=o and source_system='gmail')
    then raise exception 'Q21: created with the flag off'; end if;
end $$;
reset role;
update public.romax_gmail_ai_settings set auto_actions_enabled=true where organization_id='e5f00000-0000-4000-8000-00000000000a';
set local role service_role;
do $$ declare o uuid:='e5f00000-0000-4000-8000-00000000000a'; begin
  if pg_temp.run('k-2','tk-2','create','quote_request','compras@empresa.example')->>'action'<>'create' then raise exception 'Q01: not created'; end if;
  if pg_temp.run('k-2b','tk-2','create','quote_request','compras@empresa.example')->>'action'<>'link'
    or (select count(*) from public.romax_opportunities where organization_id=o and source_thread_id='tk-2')<>1
    then raise exception 'duplicated in the same conversation'; end if;
  if public.romax_gmail_ai_sender_feedback(o,'compras@empresa.example')<>'commercial' then raise exception 'feedback'; end if;
end $$;
reset role;
create temp table created as select id from public.romax_opportunities where source_thread_id='tk-2';
grant select on created to authenticated;

-- Another organization's owner cannot correct it.
select pg_temp.as_user('e5f00000-0000-4000-8000-0000000000b1');
set local role authenticated;
do $$ declare id uuid:=(select c.id from created c); begin
  perform pg_temp.fails(format($q$select public.romax_commercial_confirmation_correct('e5f00000-0000-4000-8000-00000000000a',%L,'discard','other','no corresponde')$q$,id),'42501');
  if (select count(*) from public.romax_gmail_ai_corrections)<>0 then raise exception 'cross read'; end if;
end $$;
reset role;
select pg_temp.as_user('e5f00000-0000-4000-8000-0000000000a1');
set local role authenticated;
do $$ declare v_id uuid:=(select c.id from created c); o uuid:='e5f00000-0000-4000-8000-00000000000a'; begin
  if public.romax_commercial_confirmation_correct(o,v_id,'reclassify','follow_up','Era un seguimiento')->>'outcome'<>'corrected' then raise exception 'reclassify'; end if;
  if public.romax_commercial_confirmation_correct(o,v_id,'reclassify','follow_up','Era un seguimiento')->>'outcome'<>'unchanged' then raise exception 'repeat'; end if;
  if public.romax_commercial_confirmation_correct(o,v_id,'discard','other','No era una solicitud')->>'outcome'<>'corrected' then raise exception 'discard'; end if;
  if (select count(*) from public.romax_gmail_ai_corrections)<>2 then raise exception 'history'; end if;
  if (select p.status||'/'||p.classification from public.romax_opportunities p where p.id=v_id)<>'discarded/follow_up' then raise exception 'not applied'; end if;
  if (select d.intent from public.romax_gmail_ai_decisions d where d.opportunity_id=v_id and d.action='create')<>'quote_request'
    then raise exception 'original classification changed'; end if;
  perform pg_temp.fails($q$update public.romax_gmail_ai_corrections set reason='x'$q$,'42501');
  perform pg_temp.fails(format($q$select public.romax_commercial_confirmation_correct(%L,(select p.id from public.romax_opportunities p where p.source_system='manual' and p.organization_id=%L limit 1),'discard','other','manual')$q$,o,o),'22023');
end $$;
reset role;
do $$ begin
  if exists(select j from before_rows except select to_jsonb(o) from public.romax_opportunities o) then raise exception 'Q18: earlier requests changed'; end if;
end $$;
rollback;
\echo ROMAX_GMAIL_V2_CORRECTIONS=PASS
