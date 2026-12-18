-- ID-01. Synthetic data, disposable local stack only. Everything is rolled back.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values
 ('1d000000-0000-4000-8000-0000000000a1','id-owner-a@example.test'),
 ('1d000000-0000-4000-8000-0000000000a2','id-viewer-a@example.test'),
 ('1d000000-0000-4000-8000-0000000000b1','id-owner-b@example.test');
insert into public.organizations(id,name,organization_type,status) values
 ('1d000000-0000-4000-8000-00000000000a','Synthetic ID A','provider_company','active'),
 ('1d000000-0000-4000-8000-00000000000b','Synthetic ID B','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values
 ('1d000000-0000-4000-8000-00000000000a','1d000000-0000-4000-8000-0000000000a1','owner',true),
 ('1d000000-0000-4000-8000-00000000000a','1d000000-0000-4000-8000-0000000000a2','technician',true),
 ('1d000000-0000-4000-8000-00000000000b','1d000000-0000-4000-8000-0000000000b1','owner',true);
insert into public.commercial_clients(id,organization_id,business_name,legal_name,aliases) values
 ('1d000000-0000-4000-8000-0000000000c1','1d000000-0000-4000-8000-00000000000a','Andina Retail','Comercial Andina S.A.C.','{Grupo Cóndor}'),
 ('1d000000-0000-4000-8000-0000000000c2','1d000000-0000-4000-8000-00000000000a','Pacifico Foods','Alimentos del Pacifico S.A.','{}'),
 ('1d000000-0000-4000-8000-0000000000c3','1d000000-0000-4000-8000-00000000000b','Andina Retail','Comercial Andina S.A.C.','{}');
insert into public.commercial_client_sites(id,organization_id,commercial_client_id,site_name,site_code) values
 ('1d000000-0000-4000-8000-0000000000d1','1d000000-0000-4000-8000-00000000000a','1d000000-0000-4000-8000-0000000000c1','Tienda Miraflores','AR-014'),
 ('1d000000-0000-4000-8000-0000000000d2','1d000000-0000-4000-8000-00000000000a','1d000000-0000-4000-8000-0000000000c1','Almacen Callao','AR-020'),
 ('1d000000-0000-4000-8000-0000000000d3','1d000000-0000-4000-8000-00000000000a','1d000000-0000-4000-8000-0000000000c2','Planta Lurin','PF-001');
insert into public.commercial_client_contacts(id,organization_id,commercial_client_id,full_name,email) values
 ('1d000000-0000-4000-8000-0000000000e1','1d000000-0000-4000-8000-00000000000a','1d000000-0000-4000-8000-0000000000c1','Ana Prueba','ana@andina.example'),
 ('1d000000-0000-4000-8000-0000000000e2','1d000000-0000-4000-8000-00000000000a','1d000000-0000-4000-8000-0000000000c2','Luis Ensayo','luis@pacifico.example'),
 ('1d000000-0000-4000-8000-0000000000e3','1d000000-0000-4000-8000-00000000000a','1d000000-0000-4000-8000-0000000000c2','Eva Publica','eva@gmail.com'),
 ('1d000000-0000-4000-8000-0000000000e4','1d000000-0000-4000-8000-00000000000b','1d000000-0000-4000-8000-0000000000c3','Otra Organizacion','ana@andina.example');
insert into public.commercial_client_contacts(id,organization_id,commercial_client_id,commercial_site_id,full_name,email) values
 ('1d000000-0000-4000-8000-0000000000e5','1d000000-0000-4000-8000-00000000000a','1d000000-0000-4000-8000-0000000000c1','1d000000-0000-4000-8000-0000000000d1','Contacto sede','sede@andina.example');
insert into public.commercial_client_contact_sites(organization_id,commercial_client_id,commercial_contact_id,commercial_site_id) values
 ('1d000000-0000-4000-8000-00000000000a','1d000000-0000-4000-8000-0000000000c1','1d000000-0000-4000-8000-0000000000e1','1d000000-0000-4000-8000-0000000000d1');

create function pg_temp.opp(p_sender text,p_subject text,p_reason text default 'gmail_ai:verified_new_request')
returns uuid language plpgsql as $$
declare v uuid:=gen_random_uuid();
begin
  insert into public.romax_opportunities(id,organization_id,source_system,source_thread_id,source_message_id,
    sender_email,subject,classification_reason,created_by)
  values(v,'1d000000-0000-4000-8000-00000000000a','gmail','t-'||v,'m-'||v,p_sender,p_subject,p_reason,null);
  return v;
end $$;
-- p_expect is "status|method|client|site|contact" with the last two hex digits of each id.
create function pg_temp.check_match(p_id uuid,p_expect text,p_label text) returns void language plpgsql as $$
declare m jsonb; got text;
begin
  select suggested_match into m from public.romax_opportunities where id=p_id;
  got:=coalesce(m->>'status','none')||'|'||coalesce(m->>'method','')||'|'||coalesce(right(m->>'client_id',2),'')
    ||'|'||coalesce(right(m->>'site_id',2),'')||'|'||coalesce(right(m->>'contact_id',2),'');
  if got<>p_expect then raise exception '%: expected % got % %',p_label,p_expect,got,m; end if;
end $$;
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

do $$ declare v uuid; a jsonb; u timestamptz;
begin
  v:=pg_temp.opp('ANA@Andina.example','Cotizacion');
  perform pg_temp.check_match(v,'proposed|contact_email|c1||e1','1 contact does not identify work site');
  if (select match_status from public.romax_opportunities where id=v)<>'suggested' then raise exception 'status'; end if;
  if (select commercial_client_id from public.romax_opportunities where id=v) is not null then raise exception 'linked by itself'; end if;
  perform pg_temp.check_match(pg_temp.opp('sede@andina.example','Pedido en otra ciudad'),'proposed|contact_email|c1||','legacy contact site must not become work site');
  perform pg_temp.check_match(pg_temp.opp('nuevo@pacifico.example','Cotizacion'),'proposed|corporate_domain|c2||','2 corporate domain');
  perform pg_temp.check_match(pg_temp.opp('otra@gmail.com','Cotizacion'),'none||||','public domain proves nothing');
  perform pg_temp.check_match(pg_temp.opp('eva@gmail.com','Cotizacion'),'proposed|contact_email|c2||e3','exact public address is a person');
  perform pg_temp.check_match(pg_temp.opp('x@tercero.example','Obra en COMERCIAL ANDINA'),'proposed|legal_name|c1||','3 legal name without suffix');
  perform pg_temp.check_match(pg_temp.opp('x@tercero.example','Para Grupo Condor'),'proposed|alias|c1||','3 alias without accents');
  perform pg_temp.check_match(pg_temp.opp('x@tercero.example','Pintado en AR-020'),'proposed|site_code|c1|d2|','4 site code');
  perform pg_temp.check_match(pg_temp.opp('x@tercero.example','Grupo Condor, atencion Ana Prueba, Tienda Miraflores'),'proposed|alias|c1|d1|e1','5 contact of client and site');
  perform pg_temp.check_match(pg_temp.opp('x@tercero.example','Andina Retail: AR-014 y AR-020'),'proposed|business_name|c1||','two sites are not guessed');
  perform pg_temp.check_match(pg_temp.opp('x@tercero.example','Andina Retail y Pacifico Foods'),'ambiguous||||','two clients');
  perform pg_temp.check_match(pg_temp.opp('nuevo@andina.example','Trabajo para Pacifico Foods'),'ambiguous||||','domain against another name');
  perform pg_temp.check_match(pg_temp.opp('ana@andina.example','Visita con Pacifico Foods'),'proposed|contact_email|c1||e1','exact contact outranks a mention');
  perform pg_temp.check_match(pg_temp.opp('x@tercero.example','Sin datos'),'none||||','nothing to propose');

  v:=pg_temp.opp('ana@andina.example','Sin verificar','human_alert_resolution');
  if (select suggested_match->>'sender_verified' from public.romax_opportunities where id=v)<>'false' then raise exception 'verification overstated'; end if;

  -- Idempotent: the same input writes nothing again.
  v:=pg_temp.opp('ana@andina.example','Repetida');
  select suggested_match,updated_at into a,u from public.romax_opportunities where id=v;
  perform pg_temp.as_user('1d000000-0000-4000-8000-0000000000a1');
  perform public.romax_opportunity_identify('1d000000-0000-4000-8000-00000000000a',v);
  if (select suggested_match from public.romax_opportunities where id=v) is distinct from a then raise exception 'not idempotent'; end if;

  -- Rejection is remembered.
  perform public.romax_opportunity_reject_identification('1d000000-0000-4000-8000-00000000000a',v);
  perform public.romax_opportunity_reject_identification('1d000000-0000-4000-8000-00000000000a',v);
  perform public.romax_opportunity_identify('1d000000-0000-4000-8000-00000000000a',v);
  perform pg_temp.check_match(v,'rejected||||','rejected client is not proposed again');

  -- A confirmed association is never overwritten.
  v:=pg_temp.opp('ana@andina.example','Confirmada');
  update public.romax_opportunities set commercial_client_id='1d000000-0000-4000-8000-0000000000c2',match_status='confirmed' where id=v;
  select suggested_match into a from public.romax_opportunities where id=v;
  perform public.romax_opportunity_identify('1d000000-0000-4000-8000-00000000000a',v);
  if (select commercial_client_id::text||match_status from public.romax_opportunities where id=v)
     <>'1d000000-0000-4000-8000-0000000000c2confirmed' or (select suggested_match from public.romax_opportunities where id=v) is distinct from a
    then raise exception 'confirmed association changed'; end if;
  perform pg_temp.fails(format('select public.romax_opportunity_reject_identification(%L,%L)','1d000000-0000-4000-8000-00000000000a',v),'22023');

  -- Tenant isolation and roles.
  perform pg_temp.as_user('1d000000-0000-4000-8000-0000000000b1');
  perform pg_temp.fails(format('select public.romax_opportunity_identify(%L,%L)','1d000000-0000-4000-8000-00000000000a',v),'42501');
  perform pg_temp.fails(format('select public.romax_opportunity_identify(%L,%L)','1d000000-0000-4000-8000-00000000000b',v),'42501');
  perform pg_temp.fails(format('select public.romax_opportunity_reject_identification(%L,%L)','1d000000-0000-4000-8000-00000000000b',v),'42501');
  perform pg_temp.as_user('1d000000-0000-4000-8000-0000000000a2');
  perform pg_temp.fails(format('select public.romax_opportunity_identify(%L,%L)','1d000000-0000-4000-8000-00000000000a',v),'42501');
  if exists(select 1 from public.romax_opportunities o where o.organization_id='1d000000-0000-4000-8000-00000000000a'
      and o.suggested_match::text like '%0000000000c3%') then raise exception 'other tenant in a proposal'; end if;

  if (select count(*) from public.commercial_clients where organization_id='1d000000-0000-4000-8000-00000000000a')<>2
    then raise exception 'a client was created'; end if;
  if has_function_privilege('anon','public.romax_opportunity_identify(uuid,uuid)','execute')
     or has_function_privilege('service_role','public.romax_opportunity_identify(uuid,uuid)','execute')
     or not has_function_privilege('authenticated','public.romax_opportunity_identify(uuid,uuid)','execute')
     or has_schema_privilege('authenticated','romax_identity_private','usage')
     or not has_column_privilege('authenticated','public.commercial_clients','aliases','update')
    then raise exception 'privileges'; end if;
end $$;

-- Worker-role inserts exercise the real trigger, not a direct private function call.
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $worker_qa$
declare v uuid; r public.romax_opportunities%rowtype;
begin
  v:=pg_temp.opp('ana@andina.example','Automatic exact contact');
  select * into strict r from public.romax_opportunities where id=v;
  if r.match_status<>'confirmed' or r.commercial_client_id is distinct from '1d000000-0000-4000-8000-0000000000c1'::uuid
    or r.commercial_site_id is not null
    or r.commercial_contact_id is distinct from '1d000000-0000-4000-8000-0000000000e1'::uuid
    or r.suggested_match->>'assignment' is distinct from 'automatic'
    or r.suggested_match->>'assigned_at' is null then raise exception 'verified automatic exact association failed: status=%, creator=%, role=%, match=%', r.match_status,r.created_by,current_setting('role',true),r.suggested_match; end if;
  v:=pg_temp.opp('ana@andina.example','Automatic AR-014');
  select * into strict r from public.romax_opportunities where id=v;
  if r.commercial_site_id is distinct from '1d000000-0000-4000-8000-0000000000d1'::uuid then raise exception 'explicit site not linked'; end if;
  v:=pg_temp.opp('nuevo@pacifico.example','Automatic domain');
  select * into strict r from public.romax_opportunities where id=v;
  if r.commercial_client_id is distinct from '1d000000-0000-4000-8000-0000000000c2'::uuid
    or r.commercial_contact_id is not null or r.match_status<>'confirmed' then raise exception 'domain auto failed'; end if;
  v:=pg_temp.opp('x@tercero.example','Sin datos');
  select * into strict r from public.romax_opportunities where id=v;
  if r.commercial_client_id is not null or r.match_status<>'unmatched' then raise exception 'unknown must stay unlinked'; end if;
  v:=pg_temp.opp('ana@andina.example','Pacifico Foods');
  select * into strict r from public.romax_opportunities where id=v;
  if r.commercial_client_id is not null or r.match_status='confirmed' then raise exception 'conflict auto linked'; end if;
  v:=pg_temp.opp('ana@andina.example','AR-014 y AR-020');
  select * into strict r from public.romax_opportunities where id=v;
  if r.commercial_client_id is not null then raise exception 'multiple sites auto linked'; end if;
  v:=pg_temp.opp('ana@andina.example','Sin verificar','human_alert_resolution');
  select * into strict r from public.romax_opportunities where id=v;
  if r.commercial_client_id is not null or r.match_status<>'suggested' then raise exception 'unverified auto linked'; end if;
end $worker_qa$;
reset role;

-- The browser path: a manual opportunity gets its proposal, and links still only change by review.
set local role authenticated;
select pg_temp.as_user('1d000000-0000-4000-8000-0000000000a1');
insert into public.romax_opportunities(id,organization_id,source_system,sender_email,subject)
 values('1d000000-0000-4000-8000-0000000000f1','1d000000-0000-4000-8000-00000000000a','manual','ana@andina.example','Manual');
do $$ begin
  if (select match_status from public.romax_opportunities where id='1d000000-0000-4000-8000-0000000000f1')<>'suggested'
    then raise exception 'manual insert not identified'; end if;
  begin
    update public.romax_opportunities set match_status='confirmed' where id='1d000000-0000-4000-8000-0000000000f1';
    raise exception 'direct confirmation accepted';
  exception when insufficient_privilege then null; end;
end $$;
select public.romax_save_request_review('1d000000-0000-4000-8000-00000000000a','1d000000-0000-4000-8000-0000000000f1',0,
  '1d000000-0000-4000-8000-0000000000f2',
  '{"title":null,"summary":null,"scope":null,"restrictions":null,"reference":null,"reference_kind":null,"specialty":null,"deadline_date":null,"deadline_time":null,"deadline_note":null,"client_id":"1d000000-0000-4000-8000-0000000000c1","site_id":"1d000000-0000-4000-8000-0000000000d1","contact_id":"1d000000-0000-4000-8000-0000000000e1","additional_contacts":[],"deadline_observations":[],"provenance":{}}'::jsonb);
do $$ begin
  if (select match_status||(suggested_match->>'status') from public.romax_opportunities where id='1d000000-0000-4000-8000-0000000000f1')
     <>'confirmedproposed' then raise exception 'confirmation through review failed'; end if;
end $$;
rollback;
\echo ID_01_SQL=PASS
