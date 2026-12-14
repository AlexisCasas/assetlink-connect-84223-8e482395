-- Disposable stack only. Synthetic fixtures, rollback after assertions.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('e3b00000-0000-4000-8000-0000000000a1','held-owner@example.test'),
 ('e3b00000-0000-4000-8000-0000000000b1','held-other@example.test'),
 ('e3b00000-0000-4000-8000-0000000000a2','held-inactive@example.test');
insert into public.organizations(id,name,organization_type,status) values
 ('e3b00000-0000-4000-8000-00000000000a','Synthetic held A','provider_company','active'),
 ('e3b00000-0000-4000-8000-00000000000b','Synthetic held B','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values
 ('e3b00000-0000-4000-8000-00000000000a','e3b00000-0000-4000-8000-0000000000a1','owner',true),
 ('e3b00000-0000-4000-8000-00000000000a','e3b00000-0000-4000-8000-0000000000a2','owner',false),
 ('e3b00000-0000-4000-8000-00000000000b','e3b00000-0000-4000-8000-0000000000b1','owner',true);
insert into public.romax_gmail_ai_settings(organization_id,sync_enabled,classification_enabled,auto_actions_enabled) values
 ('e3b00000-0000-4000-8000-00000000000a',true,false,false);
insert into public.romax_gmail_ai_queue(id,organization_id,message_id,thread_id,available_at) values
 ('e3b00000-0000-4000-8000-000000000011','e3b00000-0000-4000-8000-00000000000a','held-1','thread-1','infinity'),
 ('e3b00000-0000-4000-8000-000000000012','e3b00000-0000-4000-8000-00000000000a','held-2','thread-2','infinity'),
 ('e3b00000-0000-4000-8000-000000000013','e3b00000-0000-4000-8000-00000000000a','held-3','thread-3','infinity'),
 ('e3b00000-0000-4000-8000-000000000014','e3b00000-0000-4000-8000-00000000000a','held-4','thread-4','infinity'),
 ('e3b00000-0000-4000-8000-000000000015','e3b00000-0000-4000-8000-00000000000b','held-5','thread-5','infinity');
insert into public.romax_opportunities(id,organization_id,source_system,subject) values
 ('e3b00000-0000-4000-8000-000000000021','e3b00000-0000-4000-8000-00000000000a','manual','Synthetic A'),
 ('e3b00000-0000-4000-8000-000000000022','e3b00000-0000-4000-8000-00000000000b','manual','Synthetic B');
create function pg_temp.fails(p_sql text,p_state text) returns void language plpgsql as $$
begin
 begin execute p_sql; exception when others then
 if sqlstate=p_state then return; end if;
 raise exception 'expected % got % %',p_state,sqlstate,sqlerrm; end;
 raise exception 'expected failure %',p_state;
end $$;
create function pg_temp.as_user(p_user text) returns void language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',p_user,'role','authenticated')::text,true)::text
$$;
do $$ begin
 if has_schema_privilege('authenticated','romax_reconciliation_private','usage')
 or has_function_privilege('anon','public.romax_held_mail_list(uuid,integer,uuid)','execute')
 or has_function_privilege('service_role','public.romax_held_mail_resolve(uuid,uuid,text,text,uuid)','execute')
 then raise exception 'excess privilege'; end if;
end $$;
set local role service_role;
do $$ begin
 if exists(select 1 from public.romax_gmail_ai_claim('e3b00000-0000-4000-8000-00000000000a',10)) then
 raise exception 'claimed held jobs'; end if;
end $$;
reset role;
set local role authenticated;
do $$ declare a uuid:='e3b00000-0000-4000-8000-00000000000a'; begin
 perform pg_temp.as_user('e3b00000-0000-4000-8000-0000000000b1');
 perform pg_temp.fails(format('select public.romax_held_mail_list(%L)',a),'42501');
 perform pg_temp.as_user('e3b00000-0000-4000-8000-0000000000a2');
 perform pg_temp.fails(format('select public.romax_held_mail_list(%L)',a),'42501');
 perform pg_temp.as_user('e3b00000-0000-4000-8000-0000000000a1');
 if (select count(*) from public.romax_held_mail_list(a))<>4 then raise exception 'tenant list'; end if;
 if (select count(*) from public.romax_held_mail_list(a,2,'e3b00000-0000-4000-8000-000000000011'))<>2 then raise exception 'pagination'; end if;
 perform pg_temp.fails($q$select public.romax_held_mail_resolve('e3b00000-0000-4000-8000-00000000000a','e3b00000-0000-4000-8000-000000000015','noncommercial','Synthetic reason',null)$q$,'P0002');
 perform pg_temp.fails($q$select public.romax_held_mail_resolve('e3b00000-0000-4000-8000-00000000000a','e3b00000-0000-4000-8000-000000000011','handled_link','Synthetic reason','e3b00000-0000-4000-8000-000000000022')$q$,'22023');
 perform pg_temp.fails($q$select public.romax_held_mail_resolve('e3b00000-0000-4000-8000-00000000000a','e3b00000-0000-4000-8000-000000000014','release','Synthetic reason',null)$q$,'22023');
 if public.romax_held_mail_resolve('e3b00000-0000-4000-8000-00000000000a','e3b00000-0000-4000-8000-000000000011','handled_link','Synthetic reason','e3b00000-0000-4000-8000-000000000021')->>'outcome'<>'resolved' then raise exception 'link'; end if;
 if public.romax_held_mail_resolve('e3b00000-0000-4000-8000-00000000000a','e3b00000-0000-4000-8000-000000000011','handled_link','Synthetic reason','e3b00000-0000-4000-8000-000000000021')->>'outcome'<>'unchanged' then raise exception 'idempotency'; end if;
 if public.romax_held_mail_resolve('e3b00000-0000-4000-8000-00000000000a','e3b00000-0000-4000-8000-000000000011','noncommercial','Synthetic reason',null)->>'outcome'<>'already_resolved' then raise exception 'contradiction'; end if;
 if public.romax_held_mail_resolve('e3b00000-0000-4000-8000-00000000000a','e3b00000-0000-4000-8000-000000000012','handled_no_opportunity','Synthetic reason',null)->>'outcome'<>'resolved' then raise exception 'handled'; end if;
 if public.romax_held_mail_resolve('e3b00000-0000-4000-8000-00000000000a','e3b00000-0000-4000-8000-000000000013','noncommercial','Synthetic reason',null)->>'outcome'<>'resolved' then raise exception 'noncommercial'; end if;
end $$;
reset role;
update public.romax_gmail_ai_settings set classification_enabled=true where organization_id='e3b00000-0000-4000-8000-00000000000a';
set local role authenticated;
do $$ begin
 if public.romax_held_mail_resolve('e3b00000-0000-4000-8000-00000000000a','e3b00000-0000-4000-8000-000000000014','release','Synthetic reason',null)->>'outcome'<>'resolved' then raise exception 'release'; end if;
 if exists(select 1 from public.romax_held_mail_list('e3b00000-0000-4000-8000-00000000000a')) then raise exception 'held remaining'; end if;
end $$;
reset role;
do $$ begin
 if (select count(*) from romax_reconciliation_private.resolutions)<>4 then raise exception 'audit count'; end if;
 if (select count(*) from public.romax_gmail_ai_queue where organization_id='e3b00000-0000-4000-8000-00000000000a' and state='done')<>3 then raise exception 'done count'; end if;
 if (select count(*) from public.romax_opportunities where organization_id in ('e3b00000-0000-4000-8000-00000000000a','e3b00000-0000-4000-8000-00000000000b'))<>2 then raise exception 'unexpected creation'; end if;
end $$;
select pg_temp.fails($q$update romax_reconciliation_private.resolutions set reason='changed'$q$,'42501');
set local role service_role;
do $$ begin
 if (select count(*) from public.romax_gmail_ai_claim('e3b00000-0000-4000-8000-00000000000a',10) where id='e3b00000-0000-4000-8000-000000000014')<>1 then raise exception 'released not claimed'; end if;
end $$;
reset role;
rollback;
\echo 'ROMAX_ACT03B_SQL=PASS'
