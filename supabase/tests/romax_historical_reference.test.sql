-- HIST-REF-01. Disposable stack only; synthetic fixtures, rolled back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(37);

INSERT INTO auth.users(id,email) VALUES
 ('f6a00000-0000-4000-8000-0000000000a1','hr-owner@example.test'),
 ('f6a00000-0000-4000-8000-0000000000a4','hr-quote@example.test'),
 ('f6a00000-0000-4000-8000-0000000000a5','hr-viewer@example.test'),
 ('f6a00000-0000-4000-8000-0000000000b1','hr-other@example.test');
INSERT INTO public.organizations(id,name,organization_type,status) VALUES
 ('f6a00000-0000-4000-8000-00000000000a','Synthetic reference A','provider_company','active'),
 ('f6a00000-0000-4000-8000-00000000000b','Synthetic reference B','provider_company','active');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES
 ('f6a00000-0000-4000-8000-00000000000a','f6a00000-0000-4000-8000-0000000000a1','owner',true),
 ('f6a00000-0000-4000-8000-00000000000a','f6a00000-0000-4000-8000-0000000000a4','quote_manager',true),
 ('f6a00000-0000-4000-8000-00000000000a','f6a00000-0000-4000-8000-0000000000a5','viewer',true),
 ('f6a00000-0000-4000-8000-00000000000b','f6a00000-0000-4000-8000-0000000000b1','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,source_system,subject,status) VALUES
 ('f6a00000-0000-4000-8000-000000000001','f6a00000-0000-4000-8000-00000000000a','manual','Synthetic new request','new'),
 ('f6a00000-0000-4000-8000-000000000002','f6a00000-0000-4000-8000-00000000000a','manual','Synthetic finished work','new'),
 ('f6a00000-0000-4000-8000-000000000003','f6a00000-0000-4000-8000-00000000000b','manual','Synthetic other org work','new');
-- History of each organization, each with one line.
INSERT INTO public.commercial_quote_history(id,organization_id,service_title,import_batch,import_source_key) VALUES
 ('f6a00000-0000-4000-8000-000000000101','f6a00000-0000-4000-8000-00000000000a','Synthetic historical roof','synthetic','a1'),
 ('f6a00000-0000-4000-8000-000000000102','f6a00000-0000-4000-8000-00000000000b','Synthetic foreign history','synthetic','b1');
INSERT INTO public.commercial_quote_history_line_items(id,organization_id,history_id,section_kind,line_order,description,quantity,unit_price,line_total,source_page) VALUES
 ('f6a00000-0000-4000-8000-000000000111','f6a00000-0000-4000-8000-00000000000a','f6a00000-0000-4000-8000-000000000101','service',1,'Synthetic roof sheet',10,100,1000,1),
 ('f6a00000-0000-4000-8000-000000000112','f6a00000-0000-4000-8000-00000000000b','f6a00000-0000-4000-8000-000000000102','service',1,'Synthetic foreign line',10,100,1000,1);
-- Quotations of the "finished work": approved real, draft, approved simulation is impossible by constraint.
INSERT INTO public.romax_opportunity_analyses(id,organization_id,opportunity_id,version_number) VALUES
 ('f6a00000-0000-4000-8000-000000000201','f6a00000-0000-4000-8000-00000000000a','f6a00000-0000-4000-8000-000000000002',1);
INSERT INTO public.romax_opportunity_quote_versions(id,organization_id,opportunity_id,analysis_id,version_number,quote_status,is_simulation,lines) VALUES
 ('f6a00000-0000-4000-8000-000000000301','f6a00000-0000-4000-8000-00000000000a','f6a00000-0000-4000-8000-000000000002','f6a00000-0000-4000-8000-000000000201',1,'approved',false,'[{"analysis_item_id":"x","description":"Synthetic painted wall","quantity":5,"unit_code":"m2","unit_price":30,"line_total":150}]'),
 ('f6a00000-0000-4000-8000-000000000302','f6a00000-0000-4000-8000-00000000000a','f6a00000-0000-4000-8000-000000000002','f6a00000-0000-4000-8000-000000000201',2,'draft',false,'[{}]'),
 ('f6a00000-0000-4000-8000-000000000303','f6a00000-0000-4000-8000-00000000000a','f6a00000-0000-4000-8000-000000000002','f6a00000-0000-4000-8000-000000000201',3,'draft',true,'[{}]');

CREATE SCHEMA hr_t; GRANT USAGE ON SCHEMA hr_t TO authenticated;
CREATE FUNCTION hr_t.act_as(p uuid) RETURNS void LANGUAGE sql AS
$f$ SELECT set_config('request.jwt.claims',json_build_object('sub',p,'role','authenticated')::text,true); SELECT set_config('request.jwt.claim.sub',p::text,true); $f$;
CREATE FUNCTION hr_t.decide(p_version int,p_expected int,p_request int,p_decision text,p_reason text DEFAULT 'Synthetic reason for the decision',p_org text DEFAULT 'a') RETURNS text LANGUAGE sql AS $f$
 SELECT public.romax_quote_reference_decide(('f6a00000-0000-4000-8000-00000000000'||p_org)::uuid,('f6a00000-0000-4000-8000-000000000'||p_version)::uuid,p_expected,
  ('f6a00000-0000-4000-8000-0000000004'||lpad(p_request::text,2,'0'))::uuid,p_decision,p_reason)->>'outcome' $f$;
CREATE FUNCTION hr_t.save(p_opp int,p_ref jsonb,p_desc text DEFAULT 'Synthetic referenced item') RETURNS integer LANGUAGE sql AS $f$
 SELECT version_number FROM public.romax_save_opportunity_analysis_v3(('f6a00000-0000-4000-8000-00000000000'||p_opp)::uuid,'Synthetic service','Synthetic scope','[]','[]','[]',
  jsonb_build_array(jsonb_build_object('item_type','service','description',p_desc,'source_reference',p_ref))) $f$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA hr_t TO authenticated;

SELECT ok(to_regprocedure('public.romax_save_opportunity_analysis_v3(uuid,text,text,jsonb,jsonb,jsonb,jsonb)') IS NOT NULL,'v3 save exists');
SELECT ok(NOT has_function_privilege('anon','public.romax_save_opportunity_analysis_v3(uuid,text,text,jsonb,jsonb,jsonb,jsonb)','EXECUTE'),'anon cannot call v3');
SELECT ok(NOT has_function_privilege('anon','public.romax_quote_reference_decide(uuid,uuid,integer,uuid,text,text)','EXECUTE'),'anon cannot decide references');
SELECT ok(to_regprocedure('public.romax_save_opportunity_analysis_v2(uuid,text,text,jsonb,jsonb,jsonb,jsonb)') IS NOT NULL,'v2 save is still there');

SET LOCAL ROLE authenticated;
SELECT hr_t.act_as('f6a00000-0000-4000-8000-0000000000a4');

-- Historical origin.
SELECT is(hr_t.save(1,'{"type":"historical_quote_line","history_id":"f6a00000-0000-4000-8000-000000000101","line_id":"f6a00000-0000-4000-8000-000000000111","antecedent":{"unit_price":100}}'),1,'a quote manager saves an item with a historical origin');
SELECT is((SELECT source_reference->>'line_id' FROM public.romax_opportunity_analysis_items WHERE description='Synthetic referenced item'),'f6a00000-0000-4000-8000-000000000111','the origin is kept with the item');
SELECT is((SELECT quantity IS NULL AND unit_code IS NULL FROM public.romax_opportunity_analysis_items WHERE description='Synthetic referenced item'),true,'no quantity or unit came from the history');
SELECT is((SELECT count(*) FROM public.romax_item_price_decisions),0::bigint,'no price decision was created');
SELECT is((SELECT count(*) FROM public.romax_opportunity_quote_versions WHERE opportunity_id='f6a00000-0000-4000-8000-000000000001'),0::bigint,'no quotation was created');
SELECT is(hr_t.save(1,'{"type":"historical_quote_line","history_id":"f6a00000-0000-4000-8000-000000000101","line_id":"f6a00000-0000-4000-8000-000000000111","antecedent":{"unit_price":100}}'),1,'saving the same thing again is a no-op');
SELECT throws_ok($q$SELECT hr_t.save(1,'{"type":"historical_quote_line","history_id":"f6a00000-0000-4000-8000-000000000102","line_id":"f6a00000-0000-4000-8000-000000000112"}','Forged')$q$,'22023',NULL,'a history line of another organization cannot be used as origin');
SELECT throws_ok($q$SELECT hr_t.save(1,'{"type":"historical_quote_line","history_id":"f6a00000-0000-4000-8000-000000000101","line_id":"f6a00000-0000-4000-8000-0000000009ff"}','Invented')$q$,'22023',NULL,'an invented line is rejected');
SELECT throws_ok($q$SELECT hr_t.save(1,'{"type":"somewhere_else"}','Odd')$q$,'22023',NULL,'an unknown kind of origin is rejected');
SELECT throws_ok($q$SELECT hr_t.save(1,'[1]','Array')$q$,'22023',NULL,'an origin must be an object');
SELECT throws_ok($q$SELECT hr_t.save(1,jsonb_build_object('type','historical_quote_line','history_id','f6a00000-0000-4000-8000-000000000101','line_id','f6a00000-0000-4000-8000-000000000111','x',repeat('a',7000)),'Big')$q$,'22023',NULL,'an oversized origin is rejected');
SELECT is(hr_t.save(1,NULL,'Synthetic item without origin'),2,'an item without origin still saves, as before');

-- Finished quotation as reference: only after a person decides.
SELECT throws_ok($q$SELECT hr_t.save(1,'{"type":"finished_quote_line","quote_version_id":"f6a00000-0000-4000-8000-000000000301"}','Not yet')$q$,'22023',NULL,'a finished quotation is not a reference until a person decides');
SELECT is(hr_t.decide(302,0,1,'include'),'not_finished','a draft cannot be offered as reference');
SELECT is(hr_t.decide(303,0,2,'include'),'not_finished','a simulation cannot be offered as reference');
SELECT is(hr_t.decide(301,0,3,'include'),'saved','a person offers the approved, real quotation as reference');
SELECT is(hr_t.decide(301,0,3,'include'),'unchanged','a retry is idempotent');
SELECT throws_ok($q$SELECT hr_t.decide(301,0,3,'exclude')$q$,'22023',NULL,'a request id cannot carry another decision');
SELECT throws_ok($q$SELECT hr_t.decide(301,0,4,'exclude')$q$,'40001',NULL,'a stale revision is rejected');
SELECT throws_ok($q$SELECT hr_t.decide(301,1,5,'exclude','short')$q$,'22023',NULL,'a reason is required');
SELECT is((SELECT actor_name IS NOT NULL AND created_at IS NOT NULL FROM public.romax_quote_reference_decisions WHERE revision=1),true,'the decision keeps who and when');
SELECT is(hr_t.save(1,'{"type":"finished_quote_line","quote_version_id":"f6a00000-0000-4000-8000-000000000301","analysis_item_id":"x"}','From finished quote'),3,'an item can now point at the finished quotation');
SELECT is(hr_t.decide(301,1,6,'exclude'),'saved','a person withdraws the reference');
SELECT throws_ok($q$SELECT hr_t.save(1,'{"type":"finished_quote_line","quote_version_id":"f6a00000-0000-4000-8000-000000000301"}','After withdrawal')$q$,'22023',NULL,'after withdrawal it cannot be referenced again');
SELECT results_eq($q$SELECT decision FROM public.romax_quote_reference_current$q$,$q$VALUES ('exclude')$q$,'the current view shows the last decision');
SELECT is((SELECT count(*) FROM public.romax_quote_reference_decisions),2::bigint,'history keeps both decisions');
SELECT throws_ok($q$UPDATE public.romax_quote_reference_decisions SET reason='changed'$q$,'42501',NULL,'no direct update');
SELECT throws_ok($q$INSERT INTO public.romax_quote_reference_decisions SELECT * FROM public.romax_quote_reference_decisions$q$,'42501',NULL,'no direct insert');
SELECT is((SELECT quote_status FROM public.romax_opportunity_quote_versions WHERE id='f6a00000-0000-4000-8000-000000000301'),'approved','the quotation itself never changed');

-- Roles and organizations.
SELECT hr_t.act_as('f6a00000-0000-4000-8000-0000000000a5');
SELECT throws_ok($q$SELECT hr_t.decide(301,2,7,'include')$q$,'42501',NULL,'a viewer cannot decide');
SELECT throws_ok($q$SELECT hr_t.save(1,NULL,'Viewer')$q$,'42501',NULL,'a viewer cannot save an analysis');
SELECT hr_t.act_as('f6a00000-0000-4000-8000-0000000000b1');
SELECT throws_ok($q$SELECT hr_t.decide(301,2,8,'include')$q$,'42501',NULL,'another organization cannot decide on this quotation');
SELECT is((SELECT count(*) FROM public.romax_quote_reference_decisions),0::bigint,'another organization sees no decisions');

SELECT * FROM finish();
ROLLBACK;
