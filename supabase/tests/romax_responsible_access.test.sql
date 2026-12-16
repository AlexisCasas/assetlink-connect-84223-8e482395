-- ROMAX-RESP-01A access matrix. Disposable stack only; synthetic fixtures, rolled back.
-- Readers and writers: owner, admin, manager, quote_manager of an active provider organization. Nobody else.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(71);

INSERT INTO auth.users(id,email) VALUES
 ('f1f00000-0000-4000-8000-000000000001','access-owner@example.test'),
 ('f1f00000-0000-4000-8000-000000000002','access-admin@example.test'),
 ('f1f00000-0000-4000-8000-000000000003','access-manager@example.test'),
 ('f1f00000-0000-4000-8000-000000000004','access-quote-manager@example.test'),
 ('f1f00000-0000-4000-8000-000000000005','access-requester@example.test'),
 ('f1f00000-0000-4000-8000-000000000006','access-technician@example.test'),
 ('f1f00000-0000-4000-8000-000000000007','access-operator@example.test'),
 ('f1f00000-0000-4000-8000-000000000008','access-viewer@example.test'),
 ('f1f00000-0000-4000-8000-000000000010','access-inactive@example.test'),
 ('f1f00000-0000-4000-8000-000000000011','access-outsider@example.test'),
 ('f1f00000-0000-4000-8000-000000000012','access-former@example.test');
INSERT INTO public.organizations(id,name,organization_type,status) VALUES
 ('f1f00000-0000-4000-8000-00000000000a','Synthetic access active','provider_company','active'),
 ('f1f00000-0000-4000-8000-00000000000b','Synthetic access other','provider_company','active'),
 ('f1f00000-0000-4000-8000-00000000000c','Synthetic access suspended','provider_company','active'),
 ('f1f00000-0000-4000-8000-00000000000d','Synthetic access archived','provider_company','active'),
 ('f1f00000-0000-4000-8000-00000000000e','Synthetic access not a provider','provider_company','active');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES
 ('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-000000000001','owner',true),
 ('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-000000000002','admin',true),
 ('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-000000000003','manager',true),
 ('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-000000000004','quote_manager',true),
 ('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-000000000005','requester',true),
 ('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-000000000006','technician',true),
 ('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-000000000007','operator',true),
 ('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-000000000008','viewer',true),
 ('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-000000000010','owner',false),
 ('f1f00000-0000-4000-8000-00000000000b','f1f00000-0000-4000-8000-000000000011','owner',true),
 ('f1f00000-0000-4000-8000-00000000000c','f1f00000-0000-4000-8000-000000000012','owner',true),
 ('f1f00000-0000-4000-8000-00000000000d','f1f00000-0000-4000-8000-000000000012','owner',true),
 ('f1f00000-0000-4000-8000-00000000000e','f1f00000-0000-4000-8000-000000000012','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,source_system,subject,status) VALUES
 ('f1f00000-0000-4000-8000-0000000001a0','f1f00000-0000-4000-8000-00000000000a','manual','Synthetic access request','new'),
 ('f1f00000-0000-4000-8000-0000000001b0','f1f00000-0000-4000-8000-00000000000b','manual','Synthetic access request','new'),
 ('f1f00000-0000-4000-8000-0000000001c0','f1f00000-0000-4000-8000-00000000000c','manual','Synthetic access request','new'),
 ('f1f00000-0000-4000-8000-0000000001d0','f1f00000-0000-4000-8000-00000000000d','manual','Synthetic access request','new'),
 ('f1f00000-0000-4000-8000-0000000001e0','f1f00000-0000-4000-8000-00000000000e','manual','Synthetic access request','new');
INSERT INTO public.romax_request_revisions(organization_id,opportunity_id,revision,actor_id,snapshot) VALUES
 ('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000000001','{"deadline_date":"2020-01-02","deadline_time":null}'),
 ('f1f00000-0000-4000-8000-00000000000b','f1f00000-0000-4000-8000-0000000001b0',1,'f1f00000-0000-4000-8000-000000000001','{"deadline_date":"2020-01-02","deadline_time":null}'),
 ('f1f00000-0000-4000-8000-00000000000c','f1f00000-0000-4000-8000-0000000001c0',1,'f1f00000-0000-4000-8000-000000000001','{"deadline_date":"2020-01-02","deadline_time":null}'),
 ('f1f00000-0000-4000-8000-00000000000d','f1f00000-0000-4000-8000-0000000001d0',1,'f1f00000-0000-4000-8000-000000000001','{"deadline_date":"2020-01-02","deadline_time":null}'),
 ('f1f00000-0000-4000-8000-00000000000e','f1f00000-0000-4000-8000-0000000001e0',1,'f1f00000-0000-4000-8000-000000000001','{"deadline_date":"2020-01-02","deadline_time":null}');
INSERT INTO public.romax_responsible_events(organization_id,opportunity_id,revision,note,actor_id,actor_name,request_id) VALUES ('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'','f1f00000-0000-4000-8000-000000000001','Synthetic',gen_random_uuid());
INSERT INTO public.romax_not_quoted_events(organization_id,opportunity_id,revision,action,reason,deadline_date,actor_id,actor_name,request_id) VALUES ('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'recorded','Synthetic seed','2020-01-02','f1f00000-0000-4000-8000-000000000001','Synthetic',gen_random_uuid());
INSERT INTO public.romax_responsible_events(organization_id,opportunity_id,revision,note,actor_id,actor_name,request_id) VALUES ('f1f00000-0000-4000-8000-00000000000b','f1f00000-0000-4000-8000-0000000001b0',1,'','f1f00000-0000-4000-8000-000000000001','Synthetic',gen_random_uuid());
INSERT INTO public.romax_not_quoted_events(organization_id,opportunity_id,revision,action,reason,deadline_date,actor_id,actor_name,request_id) VALUES ('f1f00000-0000-4000-8000-00000000000b','f1f00000-0000-4000-8000-0000000001b0',1,'recorded','Synthetic seed','2020-01-02','f1f00000-0000-4000-8000-000000000001','Synthetic',gen_random_uuid());
INSERT INTO public.romax_responsible_events(organization_id,opportunity_id,revision,note,actor_id,actor_name,request_id) VALUES ('f1f00000-0000-4000-8000-00000000000c','f1f00000-0000-4000-8000-0000000001c0',1,'','f1f00000-0000-4000-8000-000000000001','Synthetic',gen_random_uuid());
INSERT INTO public.romax_not_quoted_events(organization_id,opportunity_id,revision,action,reason,deadline_date,actor_id,actor_name,request_id) VALUES ('f1f00000-0000-4000-8000-00000000000c','f1f00000-0000-4000-8000-0000000001c0',1,'recorded','Synthetic seed','2020-01-02','f1f00000-0000-4000-8000-000000000001','Synthetic',gen_random_uuid());
INSERT INTO public.romax_responsible_events(organization_id,opportunity_id,revision,note,actor_id,actor_name,request_id) VALUES ('f1f00000-0000-4000-8000-00000000000d','f1f00000-0000-4000-8000-0000000001d0',1,'','f1f00000-0000-4000-8000-000000000001','Synthetic',gen_random_uuid());
INSERT INTO public.romax_not_quoted_events(organization_id,opportunity_id,revision,action,reason,deadline_date,actor_id,actor_name,request_id) VALUES ('f1f00000-0000-4000-8000-00000000000d','f1f00000-0000-4000-8000-0000000001d0',1,'recorded','Synthetic seed','2020-01-02','f1f00000-0000-4000-8000-000000000001','Synthetic',gen_random_uuid());
INSERT INTO public.romax_responsible_events(organization_id,opportunity_id,revision,note,actor_id,actor_name,request_id) VALUES ('f1f00000-0000-4000-8000-00000000000e','f1f00000-0000-4000-8000-0000000001e0',1,'','f1f00000-0000-4000-8000-000000000001','Synthetic',gen_random_uuid());
INSERT INTO public.romax_not_quoted_events(organization_id,opportunity_id,revision,action,reason,deadline_date,actor_id,actor_name,request_id) VALUES ('f1f00000-0000-4000-8000-00000000000e','f1f00000-0000-4000-8000-0000000001e0',1,'recorded','Synthetic seed','2020-01-02','f1f00000-0000-4000-8000-000000000001','Synthetic',gen_random_uuid());
-- The organizations change state after their records exist.
UPDATE public.organizations SET status='suspended' WHERE id='f1f00000-0000-4000-8000-00000000000c';
UPDATE public.organizations SET status='archived' WHERE id='f1f00000-0000-4000-8000-00000000000d';
UPDATE public.organizations SET organization_type='client_company' WHERE id='f1f00000-0000-4000-8000-00000000000e';

CREATE SCHEMA resp_a; GRANT USAGE ON SCHEMA resp_a TO authenticated;
CREATE FUNCTION resp_a.act_as(p uuid) RETURNS void LANGUAGE sql AS
$f$ SELECT set_config('request.jwt.claims',json_build_object('sub',p,'role','authenticated')::text,true); SELECT set_config('request.jwt.claim.sub',p::text,true); $f$;
-- Organizations whose rows are visible, for both tables and both views.
CREATE FUNCTION resp_a.sees() RETURNS text LANGUAGE sql AS $f$
 SELECT concat_ws('|',
  (SELECT coalesce(string_agg(DISTINCT right(organization_id::text,1),''),'-') FROM public.romax_responsible_events),
  (SELECT coalesce(string_agg(DISTINCT right(organization_id::text,1),''),'-') FROM public.romax_not_quoted_events),
  (SELECT coalesce(string_agg(DISTINCT right(organization_id::text,1),''),'-') FROM public.romax_responsible_current),
  (SELECT coalesce(string_agg(DISTINCT right(organization_id::text,1),''),'-') FROM public.romax_not_quoted_current)) $f$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA resp_a TO authenticated;
SET LOCAL ROLE authenticated;
SELECT resp_a.act_as('f1f00000-0000-4000-8000-000000000001');
SELECT is(resp_a.sees(), 'a|a|a|a', 'owner reads only its organization');
SELECT lives_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000a')$q$, 'owner: lists members');
SELECT is((SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001001',NULL,'Synthetic')->>'outcome'), 'saved', 'owner: assigns');
SELECT is((SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001002','recorded','Synthetic reason')->>'outcome'), 'saved', 'owner: records a reason');
SELECT resp_a.act_as('f1f00000-0000-4000-8000-000000000002');
SELECT is(resp_a.sees(), 'a|a|a|a', 'admin reads only its organization');
SELECT lives_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000a')$q$, 'admin: lists members');
SELECT is((SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',2,'f1f00000-0000-4000-8000-000000001003',NULL,'Synthetic')->>'outcome'), 'saved', 'admin: assigns');
SELECT is((SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',2,'f1f00000-0000-4000-8000-000000001004','recorded','Synthetic reason')->>'outcome'), 'saved', 'admin: records a reason');
SELECT resp_a.act_as('f1f00000-0000-4000-8000-000000000003');
SELECT is(resp_a.sees(), 'a|a|a|a', 'manager reads only its organization');
SELECT lives_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000a')$q$, 'manager: lists members');
SELECT is((SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',3,'f1f00000-0000-4000-8000-000000001005',NULL,'Synthetic')->>'outcome'), 'saved', 'manager: assigns');
SELECT is((SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',3,'f1f00000-0000-4000-8000-000000001006','recorded','Synthetic reason')->>'outcome'), 'saved', 'manager: records a reason');
SELECT resp_a.act_as('f1f00000-0000-4000-8000-000000000004');
SELECT is(resp_a.sees(), 'a|a|a|a', 'quote_manager reads only its organization');
SELECT lives_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000a')$q$, 'quote_manager: lists members');
SELECT is((SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',4,'f1f00000-0000-4000-8000-000000001007',NULL,'Synthetic')->>'outcome'), 'saved', 'quote_manager: assigns');
SELECT is((SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',4,'f1f00000-0000-4000-8000-000000001008','recorded','Synthetic reason')->>'outcome'), 'saved', 'quote_manager: records a reason');
SELECT resp_a.act_as('f1f00000-0000-4000-8000-000000000005');
SELECT is(resp_a.sees(), '-|-|-|-', 'requester reads nothing');
SELECT throws_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000a')$q$, '42501', NULL, 'requester: no list of members');
SELECT throws_ok($q$SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001009',NULL,'Synthetic')->>'outcome'$q$, '42501', NULL, 'requester: cannot assign');
SELECT throws_ok($q$SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001010','recorded','Synthetic reason')->>'outcome'$q$, '42501', NULL, 'requester: cannot record a reason');
SELECT resp_a.act_as('f1f00000-0000-4000-8000-000000000006');
SELECT is(resp_a.sees(), '-|-|-|-', 'technician reads nothing');
SELECT throws_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000a')$q$, '42501', NULL, 'technician: no list of members');
SELECT throws_ok($q$SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001011',NULL,'Synthetic')->>'outcome'$q$, '42501', NULL, 'technician: cannot assign');
SELECT throws_ok($q$SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001012','recorded','Synthetic reason')->>'outcome'$q$, '42501', NULL, 'technician: cannot record a reason');
SELECT resp_a.act_as('f1f00000-0000-4000-8000-000000000007');
SELECT is(resp_a.sees(), '-|-|-|-', 'operator reads nothing');
SELECT throws_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000a')$q$, '42501', NULL, 'operator: no list of members');
SELECT throws_ok($q$SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001013',NULL,'Synthetic')->>'outcome'$q$, '42501', NULL, 'operator: cannot assign');
SELECT throws_ok($q$SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001014','recorded','Synthetic reason')->>'outcome'$q$, '42501', NULL, 'operator: cannot record a reason');
SELECT resp_a.act_as('f1f00000-0000-4000-8000-000000000008');
SELECT is(resp_a.sees(), '-|-|-|-', 'viewer reads nothing');
SELECT throws_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000a')$q$, '42501', NULL, 'viewer: no list of members');
SELECT throws_ok($q$SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001015',NULL,'Synthetic')->>'outcome'$q$, '42501', NULL, 'viewer: cannot assign');
SELECT throws_ok($q$SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001016','recorded','Synthetic reason')->>'outcome'$q$, '42501', NULL, 'viewer: cannot record a reason');
SELECT resp_a.act_as('f1f00000-0000-4000-8000-000000000010');
SELECT is(resp_a.sees(), '-|-|-|-', 'inactive reads nothing');
SELECT throws_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000a')$q$, '42501', NULL, 'inactive: no list of members');
SELECT throws_ok($q$SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001017',NULL,'Synthetic')->>'outcome'$q$, '42501', NULL, 'inactive: cannot assign');
SELECT throws_ok($q$SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001018','recorded','Synthetic reason')->>'outcome'$q$, '42501', NULL, 'inactive: cannot record a reason');
SELECT resp_a.act_as('f1f00000-0000-4000-8000-000000000011');
SELECT is(resp_a.sees(), 'b|b|b|b', 'another organization reads only its own');
SELECT throws_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000a')$q$, '42501', NULL, 'another organization: no list of members');
SELECT throws_ok($q$SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001019',NULL,'Synthetic')->>'outcome'$q$, '42501', NULL, 'another organization: cannot assign');
SELECT throws_ok($q$SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001020','recorded','Synthetic reason')->>'outcome'$q$, '42501', NULL, 'another organization: cannot record a reason');
SELECT throws_ok($q$SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000b','f1f00000-0000-4000-8000-0000000001a0',1,gen_random_uuid(),NULL,'x')$q$, '42501', NULL, 'own organization with a foreign request');
SELECT resp_a.act_as('f1f00000-0000-4000-8000-000000000012');
SELECT is(resp_a.sees(), '-|-|-|-', 'suspended, archived and non provider organizations read nothing');
SELECT throws_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000c')$q$, '42501', NULL, 'suspended: no list of members');
SELECT throws_ok($q$SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000c','f1f00000-0000-4000-8000-0000000001c0',1,'f1f00000-0000-4000-8000-000000001021',NULL,'Synthetic')->>'outcome'$q$, '42501', NULL, 'suspended: cannot assign');
SELECT throws_ok($q$SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000c','f1f00000-0000-4000-8000-0000000001c0',1,'f1f00000-0000-4000-8000-000000001022','recorded','Synthetic reason')->>'outcome'$q$, '42501', NULL, 'suspended: cannot record a reason');
SELECT throws_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000d')$q$, '42501', NULL, 'archived: no list of members');
SELECT throws_ok($q$SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000d','f1f00000-0000-4000-8000-0000000001d0',1,'f1f00000-0000-4000-8000-000000001023',NULL,'Synthetic')->>'outcome'$q$, '42501', NULL, 'archived: cannot assign');
SELECT throws_ok($q$SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000d','f1f00000-0000-4000-8000-0000000001d0',1,'f1f00000-0000-4000-8000-000000001024','recorded','Synthetic reason')->>'outcome'$q$, '42501', NULL, 'archived: cannot record a reason');
SELECT throws_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000e')$q$, '42501', NULL, 'not a provider: no list of members');
SELECT throws_ok($q$SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000e','f1f00000-0000-4000-8000-0000000001e0',1,'f1f00000-0000-4000-8000-000000001025',NULL,'Synthetic')->>'outcome'$q$, '42501', NULL, 'not a provider: cannot assign');
SELECT throws_ok($q$SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000e','f1f00000-0000-4000-8000-0000000001e0',1,'f1f00000-0000-4000-8000-000000001026','recorded','Synthetic reason')->>'outcome'$q$, '42501', NULL, 'not a provider: cannot record a reason');
SELECT resp_a.act_as('f1f00000-0000-4000-8000-000000000001');
SELECT throws_ok($q$INSERT INTO public.romax_responsible_events SELECT * FROM public.romax_responsible_events$q$, '42501', NULL, 'no direct insert in romax_responsible_events');
SELECT throws_ok($q$UPDATE public.romax_responsible_events SET actor_name='changed'$q$, '42501', NULL, 'no direct update in romax_responsible_events');
SELECT throws_ok($q$DELETE FROM public.romax_responsible_events$q$, '42501', NULL, 'no direct delete in romax_responsible_events');
SELECT throws_ok($q$INSERT INTO public.romax_not_quoted_events SELECT * FROM public.romax_not_quoted_events$q$, '42501', NULL, 'no direct insert in romax_not_quoted_events');
SELECT throws_ok($q$UPDATE public.romax_not_quoted_events SET actor_name='changed'$q$, '42501', NULL, 'no direct update in romax_not_quoted_events');
SELECT throws_ok($q$DELETE FROM public.romax_not_quoted_events$q$, '42501', NULL, 'no direct delete in romax_not_quoted_events');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok($q$SELECT * FROM public.romax_responsible_events$q$, '42501', NULL, 'anon cannot read romax_responsible_events');
SELECT throws_ok($q$SELECT * FROM public.romax_not_quoted_events$q$, '42501', NULL, 'anon cannot read romax_not_quoted_events');
SELECT throws_ok($q$SELECT * FROM public.romax_responsible_current$q$, '42501', NULL, 'anon cannot read romax_responsible_current');
SELECT throws_ok($q$SELECT * FROM public.romax_not_quoted_current$q$, '42501', NULL, 'anon cannot read romax_not_quoted_current');
SELECT throws_ok($q$SELECT * FROM public.romax_responsible_candidates('f1f00000-0000-4000-8000-00000000000a')$q$, '42501', NULL, 'anon cannot list members');
SELECT throws_ok($q$SELECT public.romax_responsible_assign('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001027',NULL,'Synthetic')->>'outcome'$q$, '42501', NULL, 'anon cannot assign');
SELECT throws_ok($q$SELECT public.romax_not_quoted_record('f1f00000-0000-4000-8000-00000000000a','f1f00000-0000-4000-8000-0000000001a0',1,'f1f00000-0000-4000-8000-000000001028','recorded','Synthetic reason')->>'outcome'$q$, '42501', NULL, 'anon cannot record a reason');
RESET ROLE;
-- Append only even for the table owner.
SELECT throws_ok($q$UPDATE public.romax_responsible_events SET actor_name='changed'$q$, '42501', NULL, 'history of romax_responsible_events cannot be rewritten');
SELECT throws_ok($q$DELETE FROM public.romax_responsible_events$q$, '42501', NULL, 'history of romax_responsible_events cannot be deleted');
SELECT ok(NOT has_table_privilege('service_role','public.romax_responsible_events','INSERT,UPDATE,DELETE,TRUNCATE'), 'service_role cannot write romax_responsible_events');
SELECT throws_ok($q$UPDATE public.romax_not_quoted_events SET actor_name='changed'$q$, '42501', NULL, 'history of romax_not_quoted_events cannot be rewritten');
SELECT throws_ok($q$DELETE FROM public.romax_not_quoted_events$q$, '42501', NULL, 'history of romax_not_quoted_events cannot be deleted');
SELECT ok(NOT has_table_privilege('service_role','public.romax_not_quoted_events','INSERT,UPDATE,DELETE,TRUNCATE'), 'service_role cannot write romax_not_quoted_events');
SELECT ok(NOT has_function_privilege('service_role','public.romax_not_quoted_record(uuid,uuid,integer,uuid,text,text)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.romax_responsible_candidates(uuid)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.romax_commercial_actor(uuid)','EXECUTE'), 'no service writes and no direct use of the internal helper');
SELECT * FROM finish();
ROLLBACK;
