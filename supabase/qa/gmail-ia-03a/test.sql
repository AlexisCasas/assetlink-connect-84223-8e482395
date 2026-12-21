-- Shadow evaluation: permissions, tenancy, blind labelling, budget, sampling and retention.
-- Synthetic data, disposable local stack only; rolled back.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('e3a00000-0000-4000-8000-0000000000a1','shadow-owner-a@example.test'),
 ('e3a00000-0000-4000-8000-0000000000a2','shadow-member-a@example.test'),
 ('e3a00000-0000-4000-8000-0000000000b1','shadow-owner-b@example.test');
insert into public.organizations(id,name,organization_type,status) values
 ('e3a00000-0000-4000-8000-00000000000a','Synthetic shadow A','provider_company','active'),
 ('e3a00000-0000-4000-8000-00000000000b','Synthetic shadow B','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values
 ('e3a00000-0000-4000-8000-00000000000a','e3a00000-0000-4000-8000-0000000000a1','owner',true),
 ('e3a00000-0000-4000-8000-00000000000a','e3a00000-0000-4000-8000-0000000000a2','quote_manager',true),
 ('e3a00000-0000-4000-8000-00000000000b','e3a00000-0000-4000-8000-0000000000b1','owner',true);

do $$
declare t text; f regprocedure;
begin
  foreach t in array array['runs','items','labels','predictions','usage','evidence','examples'] loop
    if not (select relrowsecurity from pg_class where oid=('public.romax_ai_shadow_'||t)::regclass) then
      raise exception 'RLS disabled on %',t; end if;
    if has_table_privilege('anon','public.romax_ai_shadow_'||t,'select')
       or has_table_privilege('authenticated','public.romax_ai_shadow_'||t,'insert')
       or has_table_privilege('authenticated','public.romax_ai_shadow_'||t,'update')
       or has_table_privilege('authenticated','public.romax_ai_shadow_'||t,'delete')
    then raise exception 'excess privilege on %',t; end if;
  end loop;
  if has_column_privilege('authenticated','public.romax_ai_shadow_items','stratum','select') then
    raise exception 'preselection group visible to the labeller'; end if;
  for f in select oid::regprocedure from pg_proc where proname like 'romax_ai_shadow%' loop
    if has_function_privilege('anon',f,'execute') or has_function_privilege('authenticated',f,'execute') then
      raise exception 'browser can execute %',f; end if;
    if (select prosecdef from pg_proc where oid=f) then raise exception 'security definer %',f; end if;
  end loop;
end $$;

create temp table commercial_before as
  select (select count(*) from public.romax_opportunities) as opportunities;
grant select on commercial_before to service_role;
create temp table ids(name text primary key, id uuid);
grant select,insert on ids to service_role, authenticated;

set local role service_role;
do $$
declare
  a uuid:='e3a00000-0000-4000-8000-00000000000a'; b uuid:='e3a00000-0000-4000-8000-00000000000b';
  owner uuid:='e3a00000-0000-4000-8000-0000000000a1'; member uuid:='e3a00000-0000-4000-8000-0000000000a2';
  pilot uuid; evaluation uuid; r jsonb; p1 uuid; p2 uuid; e1 uuid; u uuid; pool text:=repeat('a',64);
  quotas jsonb:='{"likely_request":1}';
  item jsonb;
begin
  begin perform public.romax_ai_shadow_create(a,member,'pilot','seed-0001',now()-interval '30 days',now()-interval '1 day',quotas,'m','p');
    raise exception 'non-admin created a run'; exception when insufficient_privilege then null; end;
  begin perform public.romax_ai_shadow_create(b,owner,'pilot','seed-0001',now()-interval '30 days',now()-interval '1 day',quotas,'m','p');
    raise exception 'cross-tenant run'; exception when insufficient_privilege then null; end;
  begin perform public.romax_ai_shadow_create(a,owner,'pilot','seed-0001',now()-interval '30 days',now(),quotas,'m','p');
    raise exception 'open window accepted'; exception when invalid_parameter_value then null; end;

  pilot:=public.romax_ai_shadow_create(a,owner,'pilot','seed-0001',now()-interval '30 days',now()-interval '1 day',quotas,'m','p');
  item:=jsonb_build_object('message_id','m1','thread_id','t1','fingerprint',repeat('1',64),'stratum','likely_request','received_at',now()-interval '2 days');
  r:=public.romax_ai_shadow_add_items(a,owner,pilot,jsonb_build_array(item,
      item||jsonb_build_object('message_id','m1b','fingerprint',repeat('9',64)),
      item||jsonb_build_object('message_id','m2','thread_id','t2','fingerprint',repeat('2',64))),0,3,pool,true);
  if r->>'added'<>'2' then raise exception 'same conversation sampled twice %',r; end if;
  begin perform public.romax_ai_shadow_add_items(a,owner,pilot,'[]',3,4,pool,true);
    raise exception 'sampling after it finished'; exception when object_not_in_prerequisite_state then null; end;

  evaluation:=public.romax_ai_shadow_create(a,owner,'evaluation','seed-0002',now()-interval '30 days',now()-interval '1 day',quotas,'m','p');
  r:=public.romax_ai_shadow_add_items(a,owner,evaluation,jsonb_build_array(
      item||jsonb_build_object('message_id','m1c','fingerprint',repeat('3',64)),
      item||jsonb_build_object('message_id','m4','thread_id','t4'),
      item||jsonb_build_object('message_id','m5','thread_id','t5','fingerprint',repeat('5',64))),0,3,pool,false);
  if r->>'added'<>'1' then raise exception 'pilot conversation or duplicate text reached evaluation %',r; end if;
  begin perform public.romax_ai_shadow_add_items(a,owner,evaluation,'[]',0,9,pool,true);
    raise exception 'stale sampling position'; exception when serialization_failure or sqlstate 'PGRST' then null; end;
  begin perform public.romax_ai_shadow_add_items(a,owner,evaluation,'[]',3,4,repeat('b',64),true);
    raise exception 'changed pool accepted'; exception when object_not_in_prerequisite_state then null; end;
  perform public.romax_ai_shadow_add_items(a,owner,evaluation,'[]',3,3,pool,true);

  select id into p1 from public.romax_ai_shadow_items where thread_id='t1';
  select id into p2 from public.romax_ai_shadow_items where thread_id='t2';
  select id into e1 from public.romax_ai_shadow_items where thread_id='t5';
  insert into ids values ('pilot',pilot),('evaluation',evaluation),('p1',p1),('p2',p2),('e1',e1);

  if not public.romax_ai_shadow_record(a,p1,'{"classifier_called":true,"valid":true,"intent":"quote_request","would_action":"create","would_reason":"verified_new_request","rules_category":"other","sender_status":"authenticated","sender_reason":"dmarc_pass","input_tokens":10,"output_tokens":5,"cost_usd":0.001}','Extracto sintetico')
  then raise exception 'prediction not recorded'; end if;
  if public.romax_ai_shadow_record(a,p1,'{"classifier_called":true,"valid":true,"rules_category":"other","sender_status":"unknown","sender_reason":"x"}',null)
  then raise exception 'prediction overwritten'; end if;

  perform public.romax_ai_shadow_label(a,owner,p1,'follow_up',false,null);
  begin perform public.romax_ai_shadow_reveal(a,owner,pilot);
    raise exception 'revealed with unlabelled items'; exception when object_not_in_prerequisite_state then null; end;
  begin perform public.romax_ai_shadow_label(a,member,p2,'other',false,null);
    raise exception 'non-admin labelled'; exception when insufficient_privilege then null; end;
  begin perform public.romax_ai_shadow_label(a,owner,p2,'not_evaluable',true,null);
    raise exception 'unusable item marked as request'; exception when check_violation then null; end;
  begin perform public.romax_ai_shadow_promote(a,owner,p1,'texto');
    raise exception 'example before review'; exception when check_violation then null; end;
  begin update public.romax_ai_shadow_labels set intent='spam'; raise exception 'label rewritten';
    exception when insufficient_privilege then null; end;

  -- Budget: USD 2 across every run of the organization.
  u:=public.romax_ai_shadow_reserve(a,p1,1.5);
  if u is null then raise exception 'reservation refused'; end if;
  if public.romax_ai_shadow_reserve(a,e1,0.6) is not null then raise exception 'budget exceeded across runs'; end if;
  if not public.romax_ai_shadow_settle(a,u,'ok',100,20,0.5) then raise exception 'settle'; end if;
  if public.romax_ai_shadow_reserve(a,e1,0.6) is null then raise exception 'unused reservation not returned'; end if;
end $$;
reset role;

-- Blind labelling as the browser sees it: no prediction while labelling.
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"e3a00000-0000-4000-8000-0000000000a1","role":"authenticated"}',true);
do $$ begin
  if (select count(*) from public.romax_ai_shadow_runs)<>2 then raise exception 'owner cannot read runs'; end if;
  if (select count(*) from public.romax_ai_shadow_predictions)<>0 or (select count(*) from public.romax_ai_shadow_evidence)<>0
  then raise exception 'prediction visible before labelling ended'; end if;
end $$;
reset role;

set local role service_role;
do $$
declare a uuid:='e3a00000-0000-4000-8000-00000000000a'; owner uuid:='e3a00000-0000-4000-8000-0000000000a1';
begin
  perform public.romax_ai_shadow_label(a,owner,(select id from ids where name='p2'),'other',false,'sin pedido');
  perform public.romax_ai_shadow_reveal(a,owner,(select id from ids where name='pilot'));
end $$;
reset role;

set local role authenticated;
do $$ begin
  if (select count(*) from public.romax_ai_shadow_predictions)<>1 or (select count(*) from public.romax_ai_shadow_evidence)<>1
  then raise exception 'prediction hidden after review'; end if;
end $$;
-- Another organization and a non-admin member see nothing.
select set_config('request.jwt.claims','{"sub":"e3a00000-0000-4000-8000-0000000000b1","role":"authenticated"}',true);
do $$ begin
  if (select count(*) from public.romax_ai_shadow_runs)+(select count(*) from public.romax_ai_shadow_labels)
    +(select count(*) from public.romax_ai_shadow_predictions)<>0 then raise exception 'cross-tenant read'; end if;
end $$;
select set_config('request.jwt.claims','{"sub":"e3a00000-0000-4000-8000-0000000000a2","role":"authenticated"}',true);
do $$ begin
  if (select count(*) from public.romax_ai_shadow_runs)+(select count(*) from public.romax_ai_shadow_predictions)<>0
  then raise exception 'non-admin read'; end if;
end $$;
reset role;

set local role service_role;
do $$
declare
  a uuid:='e3a00000-0000-4000-8000-00000000000a'; owner uuid:='e3a00000-0000-4000-8000-0000000000a1';
  p1 uuid:=(select id from ids where name='p1'); e1 uuid:=(select id from ids where name='e1');
begin
  if public.romax_ai_shadow_promote(a,owner,p1,'Texto enmascarado 1')<>1 then raise exception 'first example'; end if;
  if public.romax_ai_shadow_promote(a,owner,p1,'Texto enmascarado 1')<>1 then raise exception 'promotion not idempotent'; end if;
  -- A correction is a new version, marked as made after seeing the answer.
  if public.romax_ai_shadow_label(a,owner,p1,'quote_request',true,'correccion')<>2 then raise exception 'version'; end if;
  if not (select after_reveal from public.romax_ai_shadow_labels where item_id=p1 and version=2)
     or (select after_reveal from public.romax_ai_shadow_labels where item_id=p1 and version=1)
  then raise exception 'blind flag wrong'; end if;
  if public.romax_ai_shadow_promote(a,owner,p1,'Texto enmascarado 2')<>2 then raise exception 'second version'; end if;
  if (select count(*) from public.romax_ai_shadow_examples where item_id=p1 and retired_at is null)<>1
  then raise exception 'old example still active'; end if;

  -- Evaluation items never become examples, even after review.
  perform public.romax_ai_shadow_label(a,owner,e1,'quote_request',true,null);
  perform public.romax_ai_shadow_reveal(a,owner,(select id from ids where name='evaluation'));
  begin perform public.romax_ai_shadow_promote(a,owner,e1,'texto');
    raise exception 'evaluation sample contaminated'; exception when check_violation then null; end;

  perform public.romax_ai_shadow_close(a,owner,(select id from ids where name='pilot'));
  begin perform public.romax_ai_shadow_label(a,owner,p1,'other',false,null);
    raise exception 'closed run relabelled'; exception when object_not_in_prerequisite_state then null; end;
  if (public.romax_ai_shadow_purge(a)->>'evidence')<>'0' then raise exception 'purged too early'; end if;
  update public.romax_ai_shadow_runs set closed_at=now()-interval '31 days' where id=(select id from ids where name='pilot');
  if (public.romax_ai_shadow_purge(a)->>'evidence')<>'1' then raise exception 'retention not applied'; end if;
  if (select count(*) from public.romax_ai_shadow_predictions)<>1 then raise exception 'results deleted'; end if;

  if (select count(*) from public.romax_opportunities)<>(select opportunities from commercial_before)
  then raise exception 'shadow evaluation changed commercial data'; end if;
end $$;
reset role;
rollback;
\echo ROMAX_GMAIL_IA_03A_SQL=PASS
