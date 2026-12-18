-- ROMAX-RESP-01A. Disposable stack only; synthetic fixtures, rolled back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(26);

INSERT INTO auth.users(id,email) VALUES
 ('f1d00000-0000-4000-8000-0000000000a1','resp-owner@example.test'),
 ('f1d00000-0000-4000-8000-0000000000a4','resp-quote@example.test'),
 ('f1d00000-0000-4000-8000-0000000000a5','resp-viewer@example.test'),
 ('f1d00000-0000-4000-8000-0000000000a6','resp-inactive@example.test'),
 ('f1d00000-0000-4000-8000-0000000000b1','resp-other@example.test');
INSERT INTO public.organizations(id,name,organization_type,status) VALUES
 ('f1d00000-0000-4000-8000-00000000000a','Synthetic responsible A','provider_company','active'),
 ('f1d00000-0000-4000-8000-00000000000b','Synthetic responsible B','provider_company','active');
INSERT INTO public.organization_members(id,organization_id,user_id,role,is_active) VALUES
 ('f1d00000-0000-4000-8000-0000000001a1','f1d00000-0000-4000-8000-00000000000a','f1d00000-0000-4000-8000-0000000000a1','owner',true),
 ('f1d00000-0000-4000-8000-0000000001a4','f1d00000-0000-4000-8000-00000000000a','f1d00000-0000-4000-8000-0000000000a4','quote_manager',true),
 ('f1d00000-0000-4000-8000-0000000001a5','f1d00000-0000-4000-8000-00000000000a','f1d00000-0000-4000-8000-0000000000a5','viewer',true),
 ('f1d00000-0000-4000-8000-0000000001a6','f1d00000-0000-4000-8000-00000000000a','f1d00000-0000-4000-8000-0000000000a6','manager',false),
 ('f1d00000-0000-4000-8000-0000000001b1','f1d00000-0000-4000-8000-00000000000b','f1d00000-0000-4000-8000-0000000000b1','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,source_system,subject,status) VALUES
 ('f1d00000-0000-4000-8000-000000000001','f1d00000-0000-4000-8000-00000000000a','manual','Synthetic expired','new'),
 ('f1d00000-0000-4000-8000-000000000002','f1d00000-0000-4000-8000-00000000000a','manual','Synthetic future','new'),
 ('f1d00000-0000-4000-8000-000000000003','f1d00000-0000-4000-8000-00000000000a','manual','Synthetic quoted','quoted'),
 ('f1d00000-0000-4000-8000-000000000004','f1d00000-0000-4000-8000-00000000000a','manual','Synthetic no deadline','new');
INSERT INTO public.romax_request_revisions(organization_id,opportunity_id,revision,actor_id,snapshot) VALUES
 ('f1d00000-0000-4000-8000-00000000000a','f1d00000-0000-4000-8000-000000000001',1,'f1d00000-0000-4000-8000-0000000000a1','{"deadline_date":"2020-01-02","deadline_time":null}'),
 ('f1d00000-0000-4000-8000-00000000000a','f1d00000-0000-4000-8000-000000000002',1,'f1d00000-0000-4000-8000-0000000000a1','{"deadline_date":"2099-01-02","deadline_time":"10:00"}'),
 ('f1d00000-0000-4000-8000-00000000000a','f1d00000-0000-4000-8000-000000000003',1,'f1d00000-0000-4000-8000-0000000000a1','{"deadline_date":"2020-01-02","deadline_time":null}');

CREATE SCHEMA resp_t; GRANT USAGE ON SCHEMA resp_t TO authenticated;
CREATE FUNCTION resp_t.act_as(p uuid) RETURNS void LANGUAGE sql AS
$f$ SELECT set_config('request.jwt.claims',json_build_object('sub',p,'role','authenticated')::text,true); SELECT set_config('request.jwt.claim.sub',p::text,true); $f$;
CREATE FUNCTION resp_t.assign(p_expected int,p_request int,p_member text,p_opp int DEFAULT 1,p_org text DEFAULT 'a') RETURNS text LANGUAGE sql AS $f$
 SELECT public.romax_responsible_assign(('f1d00000-0000-4000-8000-00000000000'||p_org)::uuid,('f1d00000-0000-4000-8000-00000000000'||p_opp)::uuid,p_expected,
  ('f1d00000-0000-4000-8000-0000000002'||lpad(p_request::text,2,'0'))::uuid,('f1d00000-0000-4000-8000-0000000001'||p_member)::uuid,'')->>'outcome' $f$;
CREATE FUNCTION resp_t.explain(p_expected int,p_request int,p_action text,p_opp int DEFAULT 1,p_reason text DEFAULT 'Synthetic reason') RETURNS text LANGUAGE sql AS $f$
 SELECT public.romax_not_quoted_record('f1d00000-0000-4000-8000-00000000000a',('f1d00000-0000-4000-8000-00000000000'||p_opp)::uuid,p_expected,
  ('f1d00000-0000-4000-8000-0000000003'||lpad(p_request::text,2,'0'))::uuid,p_action,p_reason)->>'outcome' $f$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA resp_t TO authenticated;
SET LOCAL ROLE authenticated;
SELECT resp_t.act_as('f1d00000-0000-4000-8000-0000000000a1');
SELECT is((SELECT count(*) FROM public.romax_responsible_candidates('f1d00000-0000-4000-8000-00000000000a')),2::bigint,'only active commercial members are offered');
SELECT is(resp_t.assign(0,1,'a4'),'saved','assigned');
SELECT is(resp_t.assign(0,1,'a4'),'unchanged','a retry is idempotent');
SELECT throws_ok($q$SELECT resp_t.assign(0,2,'a1')$q$,'40001',NULL,'stale revision rejected');
SELECT throws_ok($q$SELECT resp_t.assign(1,3,'a5')$q$,'22023',NULL,'a viewer cannot be responsible');
SELECT throws_ok($q$SELECT resp_t.assign(1,4,'a6')$q$,'22023',NULL,'an inactive member cannot be responsible');
SELECT throws_ok($q$SELECT resp_t.assign(1,5,'b1')$q$,'22023',NULL,'a member of another organization cannot be responsible');
SELECT is(resp_t.assign(1,6,NULL),'saved','can be left without responsible');
SELECT results_eq($q$SELECT revision,member_name IS NULL FROM public.romax_responsible_events ORDER BY revision$q$,
 $q$VALUES (1,false),(2,true)$q$,'history keeps both decisions');
SELECT throws_ok($q$UPDATE public.romax_responsible_events SET note='changed'$q$,'42501',NULL,'history cannot be rewritten');
SELECT is(resp_t.explain(0,1,'cleared'),'status_locked','nothing to clear');
SELECT is(resp_t.explain(0,2,'recorded',2),'status_locked','a future deadline has not expired');
SELECT is(resp_t.explain(0,3,'recorded',3),'status_locked','a quoted request needs no reason');
SELECT is(resp_t.explain(0,4,'recorded',4),'status_locked','without a reviewed deadline nothing expired');
SELECT is(resp_t.explain(0,5,'recorded'),'saved','reason recorded on an expired request');
SELECT is((SELECT status FROM public.romax_opportunities WHERE id='f1d00000-0000-4000-8000-000000000001'),'new','the status does not change');
SELECT is((SELECT deadline_date::text FROM public.romax_not_quoted_current),'2020-01-02','the deadline it refers to is kept');
SELECT throws_ok($q$SELECT resp_t.explain(1,6,'recorded',1,' x ')$q$,'22023',NULL,'a reason is required');
SELECT is(resp_t.explain(1,7,'cleared'),'saved','the record can be annulled');
SELECT resp_t.act_as('f1d00000-0000-4000-8000-0000000000a4');
SELECT is(resp_t.explain(2,8,'recorded'),'saved','quote manager records');
SELECT resp_t.act_as('f1d00000-0000-4000-8000-0000000000a5');
SELECT throws_ok($q$SELECT resp_t.assign(2,9,'a1')$q$,'42501',NULL,'viewer cannot assign');
SELECT is((SELECT count(*) FROM public.romax_responsible_events),0::bigint,'viewer reads nothing');
SELECT resp_t.act_as('f1d00000-0000-4000-8000-0000000000b1');
SELECT throws_ok($q$SELECT * FROM public.romax_responsible_candidates('f1d00000-0000-4000-8000-00000000000a')$q$,'42501',NULL,'no members of another organization');
SELECT throws_ok($q$SELECT resp_t.assign(0,10,'b1',1,'b')$q$,'42501',NULL,'no request of another organization');
SELECT is((SELECT count(*) FROM public.romax_not_quoted_events),0::bigint,'no reasons of another organization');
RESET ROLE;
SELECT ok(NOT has_function_privilege('service_role','public.romax_responsible_assign(uuid,uuid,integer,uuid,uuid,text)','EXECUTE')
  AND NOT has_table_privilege('service_role','public.romax_not_quoted_events','INSERT'),'the automated pipeline cannot write these decisions');
SELECT * FROM finish();
ROLLBACK;
