-- PRI-01A.2. Disposable stack only; synthetic fixtures, rolled back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(59);

INSERT INTO auth.users(id,email) VALUES
 ('f1a00000-0000-4000-8000-0000000000a1','pri-owner@example.test'),
 ('f1a00000-0000-4000-8000-0000000000a2','pri-admin@example.test'),
 ('f1a00000-0000-4000-8000-0000000000a3','pri-manager@example.test'),
 ('f1a00000-0000-4000-8000-0000000000a4','pri-quote@example.test'),
 ('f1a00000-0000-4000-8000-0000000000a5','pri-viewer@example.test'),
 ('f1a00000-0000-4000-8000-0000000000a6','pri-inactive@example.test'),
 ('f1a00000-0000-4000-8000-0000000000b1','pri-other@example.test');
INSERT INTO public.organizations(id,name,organization_type,status) VALUES
 ('f1a00000-0000-4000-8000-00000000000a','Synthetic priority A','provider_company','active'),
 ('f1a00000-0000-4000-8000-00000000000b','Synthetic priority B','provider_company','active');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES
 ('f1a00000-0000-4000-8000-00000000000a','f1a00000-0000-4000-8000-0000000000a1','owner',true),
 ('f1a00000-0000-4000-8000-00000000000a','f1a00000-0000-4000-8000-0000000000a2','admin',true),
 ('f1a00000-0000-4000-8000-00000000000a','f1a00000-0000-4000-8000-0000000000a3','manager',true),
 ('f1a00000-0000-4000-8000-00000000000a','f1a00000-0000-4000-8000-0000000000a4','quote_manager',true),
 ('f1a00000-0000-4000-8000-00000000000a','f1a00000-0000-4000-8000-0000000000a5','viewer',true),
 ('f1a00000-0000-4000-8000-00000000000a','f1a00000-0000-4000-8000-0000000000a6','owner',false),
 ('f1a00000-0000-4000-8000-00000000000b','f1a00000-0000-4000-8000-0000000000b1','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,source_system,subject,status) VALUES
 ('f1a00000-0000-4000-8000-000000000001','f1a00000-0000-4000-8000-00000000000a','manual','Synthetic one','new'),
 ('f1a00000-0000-4000-8000-000000000002','f1a00000-0000-4000-8000-00000000000a','manual','Synthetic legacy quoted','quoted'),
 ('f1a00000-0000-4000-8000-000000000003','f1a00000-0000-4000-8000-00000000000a','manual','Synthetic discarded','discarded');
INSERT INTO public.romax_opportunity_analyses(id,organization_id,opportunity_id,version_number)
 VALUES ('f1a00000-0000-4000-8000-000000000010','f1a00000-0000-4000-8000-00000000000a','f1a00000-0000-4000-8000-000000000001',1);
INSERT INTO public.romax_opportunity_quote_versions(id,organization_id,opportunity_id,analysis_id,version_number,quote_status,is_simulation,lines)
 VALUES ('f1a00000-0000-4000-8000-000000000021','f1a00000-0000-4000-8000-00000000000a','f1a00000-0000-4000-8000-000000000001','f1a00000-0000-4000-8000-000000000010',1,'approved',false,'[{}]'),
        ('f1a00000-0000-4000-8000-000000000022','f1a00000-0000-4000-8000-00000000000a','f1a00000-0000-4000-8000-000000000001','f1a00000-0000-4000-8000-000000000010',2,'draft',false,'[{}]');
SELECT is((SELECT status FROM public.romax_opportunities WHERE id='f1a00000-0000-4000-8000-000000000001'),'new','an approved quote does not take the request out of the queue');

-- Helpers vanish with the transaction.
CREATE SCHEMA pri_t; GRANT USAGE ON SCHEMA pri_t TO authenticated;
CREATE FUNCTION pri_t.act_as(p uuid) RETURNS void LANGUAGE sql AS
$f$ SELECT set_config('request.jwt.claims',json_build_object('sub',p,'role','authenticated')::text,true); SELECT set_config('request.jwt.claim.sub',p::text,true); $f$;
CREATE FUNCTION pri_t.adjust(p_expected int,p_request int,p_level text,p_reason text DEFAULT 'Synthetic reason',p_opp int DEFAULT 1,p_org text DEFAULT 'a')
RETURNS text LANGUAGE sql AS $f$
 SELECT public.romax_priority_adjust(('f1a00000-0000-4000-8000-00000000000'||p_org)::uuid,('f1a00000-0000-4000-8000-00000000000'||p_opp)::uuid,
  p_expected,('f1a00000-0000-4000-8000-0000000001'||lpad(p_request::text,2,'0'))::uuid,p_level,p_reason,'scheduled','Synthetic','fixture-1','{"deadline":null}')->>'outcome' $f$;
CREATE FUNCTION pri_t.sent(p_expected int,p_request int,p_action text,p_note text,p_version int DEFAULT NULL,p_opp int DEFAULT 1,p_at timestamptz DEFAULT '2026-01-02T12:00:00Z')
RETURNS text LANGUAGE sql AS $f$
 SELECT public.romax_quote_sent_record('f1a00000-0000-4000-8000-00000000000a',('f1a00000-0000-4000-8000-00000000000'||p_opp)::uuid,p_expected,
  ('f1a00000-0000-4000-8000-0000000002'||lpad(p_request::text,2,'0'))::uuid,p_action,CASE WHEN p_action='sent' THEN p_at END,
  CASE WHEN p_version IS NULL THEN NULL ELSE ('f1a00000-0000-4000-8000-0000000000'||p_version)::uuid END,p_note)->>'outcome' $f$;
CREATE FUNCTION pri_t.status_of(p int) RETURNS text LANGUAGE sql AS
$f$ SELECT status FROM public.romax_opportunities WHERE id=('f1a00000-0000-4000-8000-00000000000'||p)::uuid $f$;

CREATE FUNCTION pri_t.critical(p_expected int,p_request int,p_value text) RETURNS text LANGUAGE sql AS $f$
 SELECT public.romax_priority_adjust('f1a00000-0000-4000-8000-00000000000a','f1a00000-0000-4000-8000-000000000001',p_expected,
  ('f1a00000-0000-4000-8000-0000000003'||lpad(p_request::text,2,'0'))::uuid,NULL,'Synthetic criticality','missing','Synthetic','fixture-1','{}',p_value)->>'outcome' $f$;
CREATE FUNCTION pri_t.readjust(p_expected int,p_request int,p_action text,p_reason text DEFAULT 'Synthetic readjustment') RETURNS text LANGUAGE sql AS $f$
 SELECT public.romax_readjustment_record('f1a00000-0000-4000-8000-00000000000a','f1a00000-0000-4000-8000-000000000001',p_expected,
  ('f1a00000-0000-4000-8000-0000000004'||lpad(p_request::text,2,'0'))::uuid,p_action,p_reason)->>'outcome' $f$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pri_t TO authenticated;
SET LOCAL ROLE authenticated;
SELECT pri_t.act_as('f1a00000-0000-4000-8000-0000000000a1');
SELECT is(pri_t.adjust(0,1,'attention'),'saved','owner adjusts');
SELECT is(pri_t.adjust(0,1,'attention'),'unchanged','a retry is idempotent');
SELECT throws_ok($q$SELECT pri_t.adjust(0,1,'overdue')$q$,'22023',NULL,'a request id cannot carry another decision');
SELECT throws_ok($q$SELECT pri_t.adjust(0,2,'overdue')$q$,'40001',NULL,'a stale revision is rejected');
SELECT throws_ok($q$SELECT pri_t.adjust(1,3,'attention','  x ')$q$,'22023',NULL,'a reason is required');
SELECT throws_ok($q$SELECT pri_t.adjust(1,3,'urgent')$q$,'23514',NULL,'unknown level rejected');
SELECT pri_t.act_as('f1a00000-0000-4000-8000-0000000000a2');
SELECT is(pri_t.adjust(1,4,'missing'),'saved','admin adjusts');
SELECT pri_t.act_as('f1a00000-0000-4000-8000-0000000000a3');
SELECT is(pri_t.adjust(2,5,'scheduled'),'saved','manager adjusts');
SELECT pri_t.act_as('f1a00000-0000-4000-8000-0000000000a4');
SELECT is(pri_t.adjust(3,6,NULL,'Back to the calculation'),'saved','quote manager returns to the calculation');
SELECT results_eq($q$SELECT revision,level FROM public.romax_priority_adjustments ORDER BY revision$q$,
 $q$VALUES (1,'attention'),(2,'missing'),(3,'scheduled'),(4,NULL::text)$q$,'history keeps every decision');
SELECT results_eq($q$SELECT revision FROM public.romax_priority_current$q$,$q$VALUES (4)$q$,'current view shows the last one');
SELECT is((SELECT count(DISTINCT actor_name) FROM public.romax_priority_adjustments),4::bigint,'each decision names its author');
SELECT throws_ok($q$INSERT INTO public.romax_priority_adjustments SELECT * FROM public.romax_priority_adjustments$q$,'42501',NULL,'no direct insert');
SELECT throws_ok($q$UPDATE public.romax_priority_adjustments SET reason='changed'$q$,'42501',NULL,'no direct update');
SELECT throws_ok($q$DELETE FROM public.romax_quote_sent_events$q$,'42501',NULL,'no direct delete');

SELECT throws_ok($q$SELECT pri_t.critical(4,1,'urgent')$q$,'23514',NULL,'unknown criticality rejected');
SELECT is(pri_t.critical(4,2,'high'),'saved','criticality without changing the level');
SELECT results_eq($q$SELECT level,criticality FROM public.romax_priority_current$q$,$q$VALUES (NULL::text,'high')$q$,'the current decision carries it');

SELECT pri_t.act_as('f1a00000-0000-4000-8000-0000000000a5');
SELECT throws_ok($q$SELECT pri_t.adjust(5,7,'attention')$q$,'42501',NULL,'viewer cannot adjust');
SELECT throws_ok($q$SELECT pri_t.sent(0,1,'sent','Synthetic')$q$,'42501',NULL,'viewer cannot record a send');
SELECT is((SELECT count(*) FROM public.romax_priority_adjustments),0::bigint,'viewer reads nothing');
SELECT pri_t.act_as('f1a00000-0000-4000-8000-0000000000a6');
SELECT throws_ok($q$SELECT pri_t.adjust(5,8,'attention')$q$,'42501',NULL,'inactive member denied');
SELECT pri_t.act_as('f1a00000-0000-4000-8000-0000000000b1');
SELECT throws_ok($q$SELECT pri_t.adjust(5,9,'attention')$q$,'42501',NULL,'other organization denied');
SELECT throws_ok($q$SELECT pri_t.adjust(0,9,'attention','Synthetic reason',1,'b')$q$,'42501',NULL,'a request of another organization is not reachable');
SELECT is((SELECT count(*) FROM public.romax_priority_current),0::bigint,'other organization reads nothing');

SELECT pri_t.act_as('f1a00000-0000-4000-8000-0000000000a1');
SELECT throws_ok($q$SELECT pri_t.sent(0,1,'sent','')$q$,'22023',NULL,'without a version the person says what was sent');
SELECT throws_ok($q$SELECT pri_t.sent(0,1,'sent','Synthetic',22)$q$,'22023',NULL,'a draft version was not sent from the system');
SELECT throws_ok($q$SELECT pri_t.sent(0,1,'sent','Synthetic',NULL,1,now()+interval '1 day')$q$,'22023',NULL,'no future send date');
SELECT is(pri_t.sent(0,1,'sent','',21),'saved','approved version recorded as sent');
SELECT is(pri_t.status_of(1),'quoted','the request leaves the queue');
SELECT is(pri_t.sent(0,1,'sent','',21),'unchanged','send retry is idempotent');
SELECT is(pri_t.sent(1,2,'sent','Synthetic again'),'status_locked','already sent');
SELECT is(pri_t.adjust(5,10,'attention'),'status_locked','a closed request is not reprioritized');
SELECT is((SELECT previous_status||'/'||actor_name FROM public.romax_quote_sent_current),'new/pri-owner','who and from which state');
SELECT is(pri_t.sent(1,3,'reopened','Synthetic readjustment'),'saved','a person reopens it');
SELECT is(pri_t.status_of(1),'new','previous state restored');
SELECT is(pri_t.sent(2,4,'reopened','Synthetic twice'),'status_locked','nothing left to reopen');
SELECT is(pri_t.sent(0,5,'reopened','Synthetic legacy',NULL,2),'status_locked','a state set without a record is not reopened here');
SELECT is(pri_t.sent(0,6,'sent','Synthetic',NULL,3),'status_locked','discarded stays discarded');

-- Readjustment: confirmed by a person, reversible, and never written by the mail pipeline.
SELECT pri_t.act_as('f1a00000-0000-4000-8000-0000000000a1');
SELECT is(pri_t.readjust(0,1,'reverted'),'status_locked','nothing to revert');
SELECT is(pri_t.readjust(0,2,'confirmed'),'saved','confirmed on an open request');
SELECT is(pri_t.readjust(0,2,'confirmed'),'unchanged','a confirmation retry is idempotent');
SELECT throws_ok($q$SELECT pri_t.readjust(0,3,'confirmed')$q$,'40001',NULL,'stale readjustment revision rejected');
SELECT throws_ok($q$SELECT pri_t.readjust(1,3,'confirmed',' x')$q$,'22023',NULL,'a reason or reference is required');
SELECT is(pri_t.readjust(1,4,'reverted'),'saved','reverted');
SELECT is(pri_t.sent(2,7,'sent','Synthetic send'),'saved','sent again');
SELECT is(pri_t.readjust(2,5,'confirmed'),'saved','confirming after the send');
SELECT is(pri_t.status_of(1),'new','reopens the request');
SELECT is(pri_t.readjust(3,6,'reverted'),'saved','reverting it');
SELECT is(pri_t.status_of(1),'quoted','closes it again');
SELECT is(pri_t.readjust(4,7,'confirmed'),'saved','confirmed once more');
SELECT is(pri_t.sent(6,8,'sent','Synthetic new version'),'saved','the new quote is sent');
SELECT is((SELECT action FROM public.romax_readjustment_current),'answered','the send answers the readjustment');
SELECT pri_t.act_as('f1a00000-0000-4000-8000-0000000000a5');
SELECT throws_ok($q$SELECT pri_t.readjust(6,9,'confirmed')$q$,'42501',NULL,'viewer cannot confirm');
RESET ROLE;
SELECT ok(NOT has_table_privilege('service_role','public.romax_readjustment_events','INSERT')
  AND NOT has_table_privilege('service_role','public.romax_priority_adjustments','INSERT')
  AND NOT has_function_privilege('service_role','public.romax_readjustment_record(uuid,uuid,integer,uuid,text,text)','EXECUTE'),
  'the automated pipeline cannot write human decisions');

SELECT throws_ok($q$UPDATE public.romax_quote_sent_events SET note='changed'$q$,'42501',NULL,'records are immutable even for the owner of the table');
UPDATE public.organizations SET status='suspended' WHERE id='f1a00000-0000-4000-8000-00000000000a';
SET LOCAL ROLE authenticated;
SELECT throws_ok($q$SELECT pri_t.adjust(5,11,'attention')$q$,'42501',NULL,'suspended provider denied');
RESET ROLE;
SELECT ok(NOT has_table_privilege('anon','public.romax_priority_adjustments','SELECT')
  AND NOT has_function_privilege('anon','public.romax_quote_sent_record(uuid,uuid,integer,uuid,text,timestamptz,uuid,text)','EXECUTE'),'nothing for anonymous');
SELECT * FROM finish();
ROLLBACK;
