-- VISIT-02. Disposable stack only; synthetic fixtures, rolled back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(34);

INSERT INTO auth.users(id,email) VALUES
 ('f3a00000-0000-4000-8000-0000000000a1','vr-owner@example.test'),
 ('f3a00000-0000-4000-8000-0000000000a4','vr-quote@example.test'),
 ('f3a00000-0000-4000-8000-0000000000a5','vr-viewer@example.test'),
 ('f3a00000-0000-4000-8000-0000000000a6','vr-inactive@example.test'),
 ('f3a00000-0000-4000-8000-0000000000b1','vr-other@example.test');
INSERT INTO public.organizations(id,name,organization_type,status) VALUES
 ('f3a00000-0000-4000-8000-00000000000a','Synthetic results A','provider_company','active'),
 ('f3a00000-0000-4000-8000-00000000000b','Synthetic results B','provider_company','active');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES
 ('f3a00000-0000-4000-8000-00000000000a','f3a00000-0000-4000-8000-0000000000a1','owner',true),
 ('f3a00000-0000-4000-8000-00000000000a','f3a00000-0000-4000-8000-0000000000a4','quote_manager',true),
 ('f3a00000-0000-4000-8000-00000000000a','f3a00000-0000-4000-8000-0000000000a5','viewer',true),
 ('f3a00000-0000-4000-8000-00000000000a','f3a00000-0000-4000-8000-0000000000a6','owner',false),
 ('f3a00000-0000-4000-8000-00000000000b','f3a00000-0000-4000-8000-0000000000b1','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,source_system,subject,status) VALUES
 ('f3a00000-0000-4000-8000-000000000001','f3a00000-0000-4000-8000-00000000000a','manual','Synthetic visit needed','new'),
 ('f3a00000-0000-4000-8000-000000000002','f3a00000-0000-4000-8000-00000000000a','manual','Synthetic no visit','new'),
 ('f3a00000-0000-4000-8000-000000000003','f3a00000-0000-4000-8000-00000000000a','manual','Synthetic undecided','new');

CREATE SCHEMA vr_t; GRANT USAGE ON SCHEMA vr_t TO authenticated;
CREATE FUNCTION vr_t.act_as(p uuid) RETURNS void LANGUAGE sql AS
$f$ SELECT set_config('request.jwt.claims',json_build_object('sub',p,'role','authenticated')::text,true); SELECT set_config('request.jwt.claim.sub',p::text,true); $f$;
CREATE FUNCTION vr_t.decide(p_opp int,p_request int,p_decision text) RETURNS text LANGUAGE sql AS $f$
 SELECT public.romax_visit_decide('f3a00000-0000-4000-8000-00000000000a',('f3a00000-0000-4000-8000-00000000000'||p_opp)::uuid,0,
  ('f3a00000-0000-4000-8000-0000000002'||lpad(p_request::text,2,'0'))::uuid,p_decision,CASE p_decision WHEN 'required' THEN 'required' WHEN 'not_required' THEN 'probably_not' ELSE 'undefined' END,
  'visit-rules-1','[]','')->>'outcome' $f$;
CREATE FUNCTION vr_t.result(p_expected int,p_request int,p_summary text DEFAULT 'Synthetic: switchboard with old wiring',p_opp int DEFAULT 1,
  p_on date DEFAULT '2026-01-02',p_items jsonb DEFAULT '[{"item_type":"material","description":"Synthetic cable","quantity":"40","unit_code":"m","note":"measured"},{"item_type":"labor","description":"Synthetic electrician","quantity":null}]',
  p_org text DEFAULT 'a') RETURNS text LANGUAGE sql AS $f$
 SELECT public.romax_visit_result_record(('f3a00000-0000-4000-8000-00000000000'||p_org)::uuid,('f3a00000-0000-4000-8000-00000000000'||p_opp)::uuid,p_expected,
  ('f3a00000-0000-4000-8000-0000000003'||lpad(p_request::text,2,'0'))::uuid,p_on,'Synthetic technician',p_summary,'Access in the morning','Single-line diagram',p_items)->>'outcome' $f$;
CREATE FUNCTION vr_t.status_of(p int) RETURNS text LANGUAGE sql AS
$f$ SELECT status FROM public.romax_opportunities WHERE id=('f3a00000-0000-4000-8000-00000000000'||p)::uuid $f$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA vr_t TO authenticated;

SET LOCAL ROLE authenticated;
SELECT vr_t.act_as('f3a00000-0000-4000-8000-0000000000a1');
SELECT is(vr_t.result(0,1),'visit_not_required','without a decision there is no visit to report on');
SELECT is(vr_t.decide(2,1,'not_required'),'saved','a person decides "no visit" for request 2');
SELECT is(vr_t.result(0,2,'Synthetic summary',2),'visit_not_required','"no visit" accepts no results: the analysis goes on with the information available');
SELECT is(vr_t.decide(3,2,'undefined'),'saved','a person leaves request 3 to define');
SELECT is(vr_t.result(0,3,'Synthetic summary',3),'visit_not_required','"to define" accepts no results either');
SELECT is(vr_t.decide(1,3,'required'),'saved','a person decides "visit required" for request 1');
SELECT vr_t.act_as('f3a00000-0000-4000-8000-0000000000a4');
SELECT is(vr_t.result(0,4),'saved','a quote manager records the visit results');
SELECT is(vr_t.result(0,4),'unchanged','a retry is idempotent');
SELECT throws_ok($q$SELECT vr_t.result(0,4,'Another summary')$q$,'22023',NULL,'a request id cannot carry other results');
SELECT throws_ok($q$SELECT vr_t.result(0,5)$q$,'40001',NULL,'a stale revision is rejected');
SELECT throws_ok($q$SELECT vr_t.result(1,6,'x')$q$,'22023',NULL,'a summary is required');
SELECT throws_ok($q$SELECT vr_t.result(1,6,'Synthetic summary',1,(now() + interval '3 days')::date)$q$,'22023',NULL,'the visit date cannot be in the future');
SELECT throws_ok($q$SELECT vr_t.result(1,6,'Synthetic summary',1,'2026-01-02','[{"item_type":"unicorn","description":"Synthetic"}]')$q$,'22023',NULL,'unknown item type rejected');
SELECT throws_ok($q$SELECT vr_t.result(1,6,'Synthetic summary',1,'2026-01-02','[{"item_type":"material","description":"Synthetic","quantity":"1,5"}]')$q$,'22023',NULL,'a quantity must be a plain number');
SELECT throws_ok($q$SELECT vr_t.result(1,6,'Synthetic summary',1,'2026-01-02','{"a":1}')$q$,'22023',NULL,'items must be a list');
SELECT is(vr_t.result(1,7,'Synthetic summary, second visit',1,'2026-01-03','[]'),'saved','a second revision keeps the first');
SELECT results_eq($q$SELECT revision,visited_on,technician FROM public.romax_visit_results ORDER BY revision$q$,
 $q$VALUES (1,'2026-01-02'::date,'Synthetic technician'),(2,'2026-01-03'::date,'Synthetic technician')$q$,'history keeps every revision');
SELECT results_eq($q$SELECT revision FROM public.romax_visit_results_current$q$,$q$VALUES (2)$q$,'current view shows the last one');
SELECT is((SELECT jsonb_array_length(items) FROM public.romax_visit_results WHERE revision=1),2,'the typed items are kept');
SELECT is((SELECT (items->1->>'quantity') IS NULL FROM public.romax_visit_results WHERE revision=1),true,'a quantity nobody gave stays empty');
SELECT is((SELECT count(*) FROM public.romax_visit_results WHERE actor_name IS NULL OR created_at IS NULL),0::bigint,'each record names its author and date');
SELECT throws_ok($q$INSERT INTO public.romax_visit_results SELECT * FROM public.romax_visit_results$q$,'42501',NULL,'no direct insert');
SELECT throws_ok($q$UPDATE public.romax_visit_results SET summary='changed'$q$,'42501',NULL,'no direct update');
SELECT throws_ok($q$DELETE FROM public.romax_visit_results$q$,'42501',NULL,'no direct delete');
SELECT is(vr_t.status_of(1),'new','recording results leaves the request status as it was');

SELECT vr_t.act_as('f3a00000-0000-4000-8000-0000000000a5');
SELECT throws_ok($q$SELECT vr_t.result(2,8)$q$,'42501',NULL,'viewer cannot record');
SELECT is((SELECT count(*) FROM public.romax_visit_results),0::bigint,'viewer reads nothing');
SELECT vr_t.act_as('f3a00000-0000-4000-8000-0000000000a6');
SELECT throws_ok($q$SELECT vr_t.result(2,9)$q$,'42501',NULL,'inactive member denied');
SELECT vr_t.act_as('f3a00000-0000-4000-8000-0000000000b1');
SELECT throws_ok($q$SELECT vr_t.result(2,10)$q$,'42501',NULL,'other organization denied');
SELECT throws_ok($q$SELECT vr_t.result(0,10,'Synthetic summary',1,'2026-01-02','[]','b')$q$,'42501',NULL,'a request of another organization is not reachable');
SELECT is((SELECT count(*) FROM public.romax_visit_results_current),0::bigint,'other organization reads nothing');

RESET ROLE;
SELECT ok(NOT has_table_privilege('service_role','public.romax_visit_results','INSERT')
  AND NOT has_function_privilege('service_role','public.romax_visit_result_record(uuid,uuid,integer,uuid,date,text,text,text,text,jsonb)','EXECUTE'),
  'the automated pipeline cannot write visit results');
SELECT throws_ok($q$UPDATE public.romax_visit_results SET summary='changed'$q$,'42501',NULL,'records are immutable even for the owner of the table');
SELECT ok(NOT has_table_privilege('anon','public.romax_visit_results','SELECT')
  AND NOT has_function_privilege('anon','public.romax_visit_result_record(uuid,uuid,integer,uuid,date,text,text,text,text,jsonb)','EXECUTE'),'nothing for anonymous');
SELECT * FROM finish();
ROLLBACK;
