-- VISIT-01. Disposable stack only; synthetic fixtures, rolled back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(37);

INSERT INTO auth.users(id,email) VALUES
 ('f2a00000-0000-4000-8000-0000000000a1','vis-owner@example.test'),
 ('f2a00000-0000-4000-8000-0000000000a2','vis-admin@example.test'),
 ('f2a00000-0000-4000-8000-0000000000a3','vis-manager@example.test'),
 ('f2a00000-0000-4000-8000-0000000000a4','vis-quote@example.test'),
 ('f2a00000-0000-4000-8000-0000000000a5','vis-viewer@example.test'),
 ('f2a00000-0000-4000-8000-0000000000a6','vis-inactive@example.test'),
 ('f2a00000-0000-4000-8000-0000000000b1','vis-other@example.test');
INSERT INTO public.organizations(id,name,organization_type,status) VALUES
 ('f2a00000-0000-4000-8000-00000000000a','Synthetic visit A','provider_company','active'),
 ('f2a00000-0000-4000-8000-00000000000b','Synthetic visit B','provider_company','active');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES
 ('f2a00000-0000-4000-8000-00000000000a','f2a00000-0000-4000-8000-0000000000a1','owner',true),
 ('f2a00000-0000-4000-8000-00000000000a','f2a00000-0000-4000-8000-0000000000a2','admin',true),
 ('f2a00000-0000-4000-8000-00000000000a','f2a00000-0000-4000-8000-0000000000a3','manager',true),
 ('f2a00000-0000-4000-8000-00000000000a','f2a00000-0000-4000-8000-0000000000a4','quote_manager',true),
 ('f2a00000-0000-4000-8000-00000000000a','f2a00000-0000-4000-8000-0000000000a5','viewer',true),
 ('f2a00000-0000-4000-8000-00000000000a','f2a00000-0000-4000-8000-0000000000a6','owner',false),
 ('f2a00000-0000-4000-8000-00000000000b','f2a00000-0000-4000-8000-0000000000b1','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,source_system,subject,status) VALUES
 ('f2a00000-0000-4000-8000-000000000001','f2a00000-0000-4000-8000-00000000000a','manual','Synthetic one','new'),
 ('f2a00000-0000-4000-8000-000000000002','f2a00000-0000-4000-8000-00000000000a','manual','Synthetic quoted','quoted'),
 ('f2a00000-0000-4000-8000-000000000003','f2a00000-0000-4000-8000-00000000000a','manual','Synthetic discarded','discarded');

-- Helpers vanish with the transaction.
CREATE SCHEMA vis_t; GRANT USAGE ON SCHEMA vis_t TO authenticated;
CREATE FUNCTION vis_t.act_as(p uuid) RETURNS void LANGUAGE sql AS
$f$ SELECT set_config('request.jwt.claims',json_build_object('sub',p,'role','authenticated')::text,true); SELECT set_config('request.jwt.claim.sub',p::text,true); $f$;
CREATE FUNCTION vis_t.decide(p_expected int,p_request int,p_decision text,p_suggested text DEFAULT 'required',p_reason text DEFAULT '',
  p_opp int DEFAULT 1,p_org text DEFAULT 'a') RETURNS text LANGUAGE sql AS $f$
 SELECT public.romax_visit_decide(('f2a00000-0000-4000-8000-00000000000'||p_org)::uuid,('f2a00000-0000-4000-8000-00000000000'||p_opp)::uuid,
  p_expected,('f2a00000-0000-4000-8000-0000000001'||lpad(p_request::text,2,'0'))::uuid,p_decision,p_suggested,'visit-rules-1',
  '[{"source":"snippet","excerpt":"Synthetic sentence"}]',p_reason)->>'outcome' $f$;
CREATE FUNCTION vis_t.status_of(p int) RETURNS text LANGUAGE sql AS
$f$ SELECT status FROM public.romax_opportunities WHERE id=('f2a00000-0000-4000-8000-00000000000'||p)::uuid $f$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA vis_t TO authenticated;

SET LOCAL ROLE authenticated;
SELECT vis_t.act_as('f2a00000-0000-4000-8000-0000000000a1');
SELECT is(vis_t.decide(0,1,'required','required'),'saved','owner confirms the suggestion without a reason');
SELECT is(vis_t.decide(0,1,'required','required'),'unchanged','a retry is idempotent');
SELECT throws_ok($q$SELECT vis_t.decide(0,1,'not_required','required','Synthetic reason')$q$,'22023',NULL,'a request id cannot carry another decision');
SELECT throws_ok($q$SELECT vis_t.decide(0,2,'undefined','undefined')$q$,'40001',NULL,'a stale revision is rejected');
SELECT throws_ok($q$SELECT vis_t.decide(1,3,'not_required','required')$q$,'22023',NULL,'correcting the suggestion needs a reason');
SELECT throws_ok($q$SELECT vis_t.decide(1,3,'not_required','required','  x ')$q$,'22023',NULL,'a blank reason is not a reason');
SELECT throws_ok($q$SELECT vis_t.decide(1,3,'maybe','required','Synthetic reason')$q$,'22023',NULL,'unknown decision rejected');
SELECT throws_ok($q$SELECT vis_t.decide(1,3,'required','sure','Synthetic reason')$q$,'22023',NULL,'unknown suggestion rejected');
SELECT is(vis_t.decide(1,3,'not_required','required','Synthetic: the site is already known'),'saved','owner corrects the suggestion with a reason');
SELECT is(vis_t.decide(2,4,'not_required','probably_not'),'saved','"probably not" confirmed as "not required"');
SELECT is(vis_t.decide(3,5,'undefined','undefined'),'saved','"to define" confirmed');
SELECT vis_t.act_as('f2a00000-0000-4000-8000-0000000000a2');
SELECT is(vis_t.decide(4,6,'required','undefined','Synthetic reason'),'saved','admin decides');
SELECT vis_t.act_as('f2a00000-0000-4000-8000-0000000000a3');
SELECT is(vis_t.decide(5,7,'required','required'),'saved','manager decides');
SELECT vis_t.act_as('f2a00000-0000-4000-8000-0000000000a4');
SELECT is(vis_t.decide(6,8,'not_required','probably_not'),'saved','quote manager decides');
SELECT results_eq($q$SELECT revision,decision,agreed FROM public.romax_visit_decisions ORDER BY revision$q$,
 $q$VALUES (1,'required',true),(2,'not_required',false),(3,'not_required',true),(4,'undefined',true),(5,'required',false),(6,'required',true),(7,'not_required',true)$q$,
 'history keeps every decision and computes whether it agreed with the suggestion');
SELECT results_eq($q$SELECT revision FROM public.romax_visit_current$q$,$q$VALUES (7)$q$,'current view shows the last one');
SELECT is((SELECT count(DISTINCT actor_name) FROM public.romax_visit_decisions),4::bigint,'each decision names its author');
SELECT is((SELECT count(*) FROM public.romax_visit_decisions WHERE created_at IS NULL OR actor_id IS NULL),0::bigint,'each decision has a date and an author');
SELECT is((SELECT evidence->0->>'excerpt' FROM public.romax_visit_decisions WHERE revision=1),'Synthetic sentence','the evidence shown is kept with the decision');
SELECT throws_ok($q$INSERT INTO public.romax_visit_decisions SELECT * FROM public.romax_visit_decisions$q$,'42501',NULL,'no direct insert');
SELECT throws_ok($q$UPDATE public.romax_visit_decisions SET reason='changed'$q$,'42501',NULL,'no direct update');
SELECT throws_ok($q$DELETE FROM public.romax_visit_decisions$q$,'42501',NULL,'no direct delete');

-- A decision never changes the request: it does not block a quotation or move the status.
SELECT vis_t.act_as('f2a00000-0000-4000-8000-0000000000a1');
SELECT is(vis_t.status_of(1),'new','a decision leaves the status as it was');
SELECT is(vis_t.decide(0,9,'required','required',NULL,2),'saved','a quoted request can also be decided');
SELECT is(vis_t.status_of(2),'quoted','and it stays quoted');
SELECT is(vis_t.decide(0,10,'undefined','undefined',NULL,3),'saved','a discarded request can also be decided');
SELECT is(vis_t.status_of(3),'discarded','and it stays discarded');

SELECT vis_t.act_as('f2a00000-0000-4000-8000-0000000000a5');
SELECT throws_ok($q$SELECT vis_t.decide(7,11,'required','required')$q$,'42501',NULL,'viewer cannot decide');
SELECT is((SELECT count(*) FROM public.romax_visit_decisions),0::bigint,'viewer reads nothing');
SELECT vis_t.act_as('f2a00000-0000-4000-8000-0000000000a6');
SELECT throws_ok($q$SELECT vis_t.decide(7,12,'required','required')$q$,'42501',NULL,'inactive member denied');
SELECT vis_t.act_as('f2a00000-0000-4000-8000-0000000000b1');
SELECT throws_ok($q$SELECT vis_t.decide(7,13,'required','required')$q$,'42501',NULL,'other organization denied');
SELECT throws_ok($q$SELECT vis_t.decide(0,13,'required','required','',1,'b')$q$,'42501',NULL,'a request of another organization is not reachable');
SELECT is((SELECT count(*) FROM public.romax_visit_current),0::bigint,'other organization reads nothing');

RESET ROLE;
SELECT ok(NOT has_table_privilege('service_role','public.romax_visit_decisions','INSERT')
  AND NOT has_function_privilege('service_role','public.romax_visit_decide(uuid,uuid,integer,uuid,text,text,text,jsonb,text)','EXECUTE'),
  'the automated pipeline cannot write human decisions');
SELECT throws_ok($q$UPDATE public.romax_visit_decisions SET reason='changed'$q$,'42501',NULL,'records are immutable even for the owner of the table');
UPDATE public.organizations SET status='suspended' WHERE id='f2a00000-0000-4000-8000-00000000000a';
SET LOCAL ROLE authenticated;
SELECT vis_t.act_as('f2a00000-0000-4000-8000-0000000000a1');
SELECT throws_ok($q$SELECT vis_t.decide(7,14,'required','required')$q$,'42501',NULL,'suspended provider denied');
RESET ROLE;
SELECT ok(NOT has_table_privilege('anon','public.romax_visit_decisions','SELECT')
  AND NOT has_function_privilege('anon','public.romax_visit_decide(uuid,uuid,integer,uuid,text,text,text,jsonb,text)','EXECUTE'),'nothing for anonymous');
SELECT * FROM finish();
ROLLBACK;
