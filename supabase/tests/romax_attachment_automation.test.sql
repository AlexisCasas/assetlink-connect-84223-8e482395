BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT plan(66);

-- Two providers. Only the first is made eligible. Synthetic rows only.
INSERT INTO auth.users(id,email) VALUES
 ('a0700000-0000-4000-8000-000000000002','auto-owner@qa.invalid'),
 ('a0700000-0000-4000-8000-000000000003','auto-other@qa.invalid');
INSERT INTO public.organizations(id,name,organization_type,status) VALUES
 ('a0700000-0000-4000-8000-000000000001','Synthetic automation','provider_company','active'),
 ('a0700000-0000-4000-8000-000000000011','Synthetic other','provider_company','active');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES
 ('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000002','owner',true),
 ('a0700000-0000-4000-8000-000000000011','a0700000-0000-4000-8000-000000000003','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,subject,source_system,source_thread_id,source_message_id) VALUES
 ('a0700000-0000-4000-8000-000000000004','a0700000-0000-4000-8000-000000000001','Synthetic auto','gmail','thread-auto','source-auto');

-- n: 10 new xlsx, 11 historical xlsx, 12 new image, 13 new outgoing pdf, 14 new, only detected
CREATE FUNCTION pg_temp.doc(n integer,mime text,received timestamptz,direction text,stored boolean,
 org uuid DEFAULT 'a0700000-0000-4000-8000-000000000001',op uuid DEFAULT 'a0700000-0000-4000-8000-000000000004',
 who uuid DEFAULT 'a0700000-0000-4000-8000-000000000002') RETURNS void LANGUAGE plpgsql AS $f$
DECLARE d uuid:=('a0700000-0000-4000-8000-0000000000'||n)::uuid; a uuid:=('a0700000-0000-4000-8000-0000000001'||n)::uuid;
 h text:=encode(sha256(convert_to('synthetic '||n,'UTF8')),'hex'); path text;
BEGIN
 path:='quarantine/'||org||'/'||op||'/'||d||'/'||a;
 INSERT INTO public.romax_opportunity_attachments(id,organization_id,opportunity_id,source_system,source_message_id,source_attachment_id,source_locator_kind,source_received_at,source_direction,discovered_by,filename,mime_type,size_bytes,availability_status,processing_status,scan_status,checksum_sha256)
 VALUES(d,org,op,'gmail','message-'||n,'attachment-'||n,'attachment_id',received,direction,who,'synthetic-'||n,mime,1024,
  CASE WHEN stored THEN 'quarantined' ELSE 'metadata_only' END,CASE WHEN stored THEN 'downloaded' ELSE 'detected' END,CASE WHEN stored THEN 'pending' ELSE 'not_scanned' END,CASE WHEN stored THEN h END);
 IF stored THEN
  INSERT INTO romax_docs_private.download_attempts(id,organization_id,opportunity_id,attachment_id,actor_id,connection_at,lease_until,object_path,state,checksum_sha256,size_bytes,finished_at)
  VALUES(a,org,op,d,who,'2026-01-01T00:00:00Z',now()+interval '180 seconds',path,'quarantined',h,1024,now());
  INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('romax-request-attachments',path,jsonb_build_object('size',1024));
 END IF;
END $f$;
SELECT pg_temp.doc(10,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',now()+interval '1 minute','incoming',true);
SELECT pg_temp.doc(11,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','2026-01-01T00:00:00Z','incoming',true);
SELECT pg_temp.doc(12,'image/png',now()+interval '1 minute','incoming',true);
SELECT pg_temp.doc(13,'application/pdf',now()+interval '1 minute','outgoing',true);
SELECT pg_temp.doc(14,'application/pdf',now()+interval '1 minute','incoming',false);

SELECT ok(NOT has_function_privilege('anon','public.romax_automation_set(uuid,boolean)','EXECUTE'),'anon cannot switch reading');
SELECT ok(NOT has_function_privilege('service_role','public.romax_automation_set(uuid,boolean)','EXECUTE'),'service_role cannot switch reading');
SELECT ok(NOT has_function_privilege('authenticated','public.romax_svc_sweep()','EXECUTE'),'people cannot run the sweep');
SELECT ok(NOT has_function_privilege('service_role','public.romax_svc_sweep()','EXECUTE'),'service_role cannot run the sweep');
SELECT ok(NOT has_function_privilege('authenticated','public.romax_automation_mail_targets(uuid,integer)','EXECUTE'),'people cannot read mail targets');
SELECT ok(NOT has_table_privilege('service_role','romax_automation_private.eligible_organizations','INSERT'),'only the operator makes an organization eligible');
SELECT ok(NOT has_table_privilege('romax_work_api','romax_automation_private.admissions','INSERT'),'the worker cannot admit files');
SELECT is((SELECT count(*)::int FROM romax_runtime_private.permanent_marker),0,'no permanent marker is written');
SELECT is((SELECT count(*)::int FROM romax_automation_private.eligible_organizations),0,'no organization is eligible by itself');

SELECT set_config('request.jwt.claims','{"sub":"a0700000-0000-4000-8000-000000000002","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.romax_automation_set('a0700000-0000-4000-8000-000000000001',true)$$,'55000',NULL,'owner cannot turn on a non-eligible organization');
RESET ROLE;
INSERT INTO romax_automation_private.eligible_organizations(organization_id,reference) VALUES('a0700000-0000-4000-8000-000000000001','synthetic');
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.romax_automation_set('a0700000-0000-4000-8000-000000000011',true)$$,'42501',NULL,'not the owner of the other organization');
SELECT lives_ok($$SELECT public.romax_automation_set('a0700000-0000-4000-8000-000000000001',true)$$,'owner turns it on');
RESET ROLE;

SELECT is((romax_automation_private.download_candidates('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000004')),'["a0700000-0000-4000-8000-000000000014"]'::jsonb,'only the new, supported, incoming, not yet stored file is downloaded');
SELECT is((romax_automation_private.sweep()->>'queued')::int,1,'only the new incoming xlsx is queued');
SELECT is((SELECT attachment_id::text FROM romax_extract_private.jobs WHERE organization_id='a0700000-0000-4000-8000-000000000001'),'a0700000-0000-4000-8000-000000000010','the queued file is the new one');
SELECT is((romax_automation_private.sweep()->>'queued')::int,0,'a repeated sweep queues nothing');
SELECT is((SELECT count(*)::int FROM romax_extract_private.jobs WHERE organization_id='a0700000-0000-4000-8000-000000000001'),1,'still one job');

-- The whole database route of an automatic job, with the roles the services sign in as.
SELECT is(jsonb_array_length(romax_extract_private.pending(10)),1,'the queued job is offered to the worker');
-- pgTAP lives in the extensions schema and this role has no access to it; granted only inside this rolled-back test.
GRANT USAGE ON SCHEMA extensions TO romax_work_api;
SET LOCAL ROLE romax_work_api;
SET LOCAL search_path = public, extensions;
SELECT lives_ok($$SELECT public.romax_svc_sweep()$$,'the worker identity can sweep');
SELECT lives_ok($$SELECT public.romax_automation_heartbeat('worker','{"parked":0,"guard_blocked":0,"mem_available_mib":5000}')$$,'the worker identity can report');
SELECT throws_ok($$SELECT public.romax_automation_heartbeat('worker','{"filename":1}')$$,'22023',NULL,'a heartbeat cannot carry other data');
SELECT is(public.romax_runtime_permanent_marker(),NULL,'without the operator row the services refuse to start');
RESET ROLE;
CREATE TEMP TABLE qa_job AS SELECT organization_id o,opportunity_id p,id j,attachment_id d,source_hash h FROM romax_extract_private.jobs WHERE organization_id='a0700000-0000-4000-8000-000000000001';
SELECT lives_ok($$SELECT romax_scan_private.source_for_scan(o,p,j) FROM qa_job$$,'the scanner may see the admitted file');
SELECT lives_ok($$SELECT romax_scan_private.record(o,p,d,h,1024,'clean','qa','1',now()) FROM qa_job$$,'a clean receipt is recorded');
CREATE TEMP TABLE qa_claim AS SELECT romax_extract_private.claim(o,p,j) v FROM qa_job;
SELECT is((SELECT v->>'status' FROM qa_claim),'running','the job is taken without a per-document authorization');
SELECT is((SELECT romax_extract_private.finish(o,p,j,(SELECT (v->>'lease')::uuid FROM qa_claim),h,'succeeded',NULL,
 '[{"location":{"sheet":"Hoja1","sheet_index":1,"cells":"A1"},"excerpt":"synthetic"}]'::jsonb,
 '[{"kind":"item","evidence_ordinal":1,"proposal":{"description":"synthetic"}}]'::jsonb)->>'status' FROM qa_job),'succeeded','the reading is published for human review');

SET LOCAL ROLE authenticated;
SELECT is((SELECT d->>'state' FROM jsonb_array_elements(public.romax_automation_status('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000004')->'documents') d WHERE d->>'attachment_id'='a0700000-0000-4000-8000-000000000012'),'unsupported_format','an image stops with a clear state');
SELECT is((SELECT d->>'state' FROM jsonb_array_elements(public.romax_automation_status('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000004')->'documents') d WHERE d->>'attachment_id'='a0700000-0000-4000-8000-000000000011'),'not_admitted','an earlier file waits for its own approval');
SELECT throws_ok($$SELECT public.romax_automation_admit('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000004','a0700000-0000-4000-8000-000000000011',repeat('0',64))$$,'22023',NULL,'a different hash is refused');
SELECT ok(public.romax_automation_status('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000004')->'alerts' ? 'mail_down','a silent mail side is reported');
RESET ROLE;

SELECT set_config('request.jwt.claims','{"sub":"a0700000-0000-4000-8000-000000000003","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($$SELECT public.romax_automation_status('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000004')$$,'42501',NULL,'another organization sees nothing');
SELECT throws_ok($$SELECT public.romax_automation_admit('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000004','a0700000-0000-4000-8000-000000000011',repeat('0',64))$$,'42501',NULL,'another organization admits nothing');
SELECT throws_ok($$SELECT public.romax_automation_set('a0700000-0000-4000-8000-000000000001',false)$$,'42501',NULL,'another organization cannot switch it');
RESET ROLE;

-- Off: nothing is queued, offered, claimed or scanned.
SELECT set_config('request.jwt.claims','{"sub":"a0700000-0000-4000-8000-000000000002","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT public.romax_automation_set('a0700000-0000-4000-8000-000000000001',false)$$,'owner turns it off');
RESET ROLE;
SELECT is(romax_extract_private.pending(10),'[]'::jsonb,'off: the queue offers nothing');
SELECT is((romax_automation_private.sweep()->>'queued')::int,0,'off: nothing is queued');
SELECT is(romax_automation_private.download_candidates('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000004'),'[]'::jsonb,'off: nothing is downloaded');
SELECT throws_ok($$SELECT romax_extract_private.require_authorization('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000010',encode(sha256(convert_to('synthetic 10','UTF8')),'hex'),false)$$,'55000',NULL,'off: the gate is closed again');

-- On again: the starting point moves to now, an approved earlier file goes in once.
SET LOCAL ROLE authenticated;
SELECT public.romax_automation_set('a0700000-0000-4000-8000-000000000001',true);
SELECT lives_ok($$SELECT public.romax_automation_admit('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000004','a0700000-0000-4000-8000-000000000011',encode(sha256(convert_to('synthetic 11','UTF8')),'hex'))$$,'owner approves one earlier file with its hash');
RESET ROLE;
SELECT is((romax_automation_private.sweep()->>'queued')::int,1,'the approved file is queued');
SELECT is((SELECT count(*)::int FROM romax_extract_private.jobs WHERE organization_id='a0700000-0000-4000-8000-000000000001'),2,'two jobs, no duplicates');
UPDATE romax_automation_private.policies SET enabled=false WHERE organization_id='a0700000-0000-4000-8000-000000000001';
SELECT throws_ok($$SELECT romax_scan_private.source_for_scan(organization_id,opportunity_id,id) FROM romax_extract_private.jobs WHERE organization_id='a0700000-0000-4000-8000-000000000001' AND status='queued'$$,'55000',NULL,'off: the scanner is refused a queued file');
UPDATE romax_automation_private.policies SET enabled=true WHERE organization_id='a0700000-0000-4000-8000-000000000001';

-- The owner who turned it on stops being owner: nothing more is taken.
UPDATE public.organization_members SET is_active=false WHERE organization_id='a0700000-0000-4000-8000-000000000001';
SELECT is(romax_automation_private.mail_targets('a0700000-0000-4000-8000-000000000001',5)->>'enabled','false','without an active owner the mail side stops');

UPDATE public.organization_members SET is_active=true WHERE organization_id='a0700000-0000-4000-8000-000000000001';

-- Permanent activation: it remains on after the first month, with no timed shutdown.
UPDATE romax_automation_private.policies SET enabled_since=statement_timestamp()-interval '31 days'
 WHERE organization_id='a0700000-0000-4000-8000-000000000001';
SELECT ok(romax_automation_private.is_on('a0700000-0000-4000-8000-000000000001'),'activation remains on after 30 days');
SELECT is(romax_automation_private.mail_targets('a0700000-0000-4000-8000-000000000001',5)->>'enabled','true','Gmail discovery remains enabled after 30 days');
SELECT is((romax_automation_private.sweep()->>'queued')::int,0,'permanent automation does not duplicate completed work');
SELECT pg_temp.doc(15,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',now()+interval '2 minutes','incoming',true);
SELECT is((romax_automation_private.sweep()->>'queued')::int,1,'a file arriving after 30 days is still queued');
SELECT is((romax_automation_private.sweep()->>'queued')::int,0,'and only once');

-- Turning it on again while on, or approving the same file twice, changes nothing.
CREATE TEMP TABLE qa_before AS SELECT enabled_since s FROM romax_automation_private.policies WHERE organization_id='a0700000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
SELECT public.romax_automation_set('a0700000-0000-4000-8000-000000000001',true);
SELECT public.romax_automation_admit('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000004','a0700000-0000-4000-8000-000000000011',encode(sha256(convert_to('synthetic 11','UTF8')),'hex'));
RESET ROLE;
SELECT is((SELECT enabled_since FROM romax_automation_private.policies WHERE organization_id='a0700000-0000-4000-8000-000000000001'),(SELECT s FROM qa_before),'turning it on while on keeps the starting point');
SELECT is((SELECT count(*)::int FROM romax_automation_private.policy_events WHERE action='admitted'),1,'one approval is recorded once');

-- Another organization with an identical new file, even with a stray policy row, is never taken.
INSERT INTO public.romax_opportunities(id,organization_id,subject,source_system,source_thread_id,source_message_id) VALUES
 ('a0700000-0000-4000-8000-000000000014','a0700000-0000-4000-8000-000000000011','Synthetic other','gmail','thread-other','source-other');
SELECT pg_temp.doc(16,'application/pdf',now()+interval '2 minutes','incoming',true,
 'a0700000-0000-4000-8000-000000000011','a0700000-0000-4000-8000-000000000014','a0700000-0000-4000-8000-000000000003');
INSERT INTO romax_automation_private.policies(organization_id,enabled,enabled_by,enabled_since)
VALUES('a0700000-0000-4000-8000-000000000011',true,'a0700000-0000-4000-8000-000000000003',now()-interval '1 day');
SELECT is((romax_automation_private.sweep()->>'queued')::int,0,'a non-eligible organization is never queued');
SELECT is(romax_automation_private.mail_targets('a0700000-0000-4000-8000-000000000011',5)->>'enabled','false','nor is its mail read');
SELECT is(romax_automation_private.download_candidates('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000014'),'[]'::jsonb,'a request of another organization yields no downloads');

-- A file that is not linked to a request cannot be registered, and only linked threads are read.
SELECT col_not_null('public','romax_opportunity_attachments','opportunity_id','an attachment cannot exist without a request');
INSERT INTO public.romax_opportunities(id,organization_id,subject) VALUES
 ('a0700000-0000-4000-8000-000000000024','a0700000-0000-4000-8000-000000000001','Synthetic without mail');
SELECT is((SELECT jsonb_agg(x->>'thread') FROM jsonb_array_elements(romax_automation_private.mail_targets('a0700000-0000-4000-8000-000000000001',20)->'opportunities') x),
 '["thread-auto"]'::jsonb,'only requests linked to a mail thread are read');

SELECT ok(NOT romax_automation_private.supported('application/zip') AND NOT romax_automation_private.supported('application/vnd.ms-excel')
 AND NOT romax_automation_private.supported('image/jpeg') AND NOT romax_automation_private.supported(NULL),'archives, legacy Office, images and unknown types are not read');

-- The operator withdraws the organization and adds it back: it stays off until the owner turns it on.
DELETE FROM romax_automation_private.eligible_organizations WHERE organization_id='a0700000-0000-4000-8000-000000000001';
INSERT INTO romax_automation_private.eligible_organizations(organization_id,reference) VALUES('a0700000-0000-4000-8000-000000000001','synthetic again');
SELECT ok(NOT romax_automation_private.is_on('a0700000-0000-4000-8000-000000000001'),'adding an organization back does not resume reading');
SELECT ok(NOT (SELECT enabled FROM romax_extract_private.reading_switch WHERE organization_id='a0700000-0000-4000-8000-000000000001'),'its queue switch is off too');
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT public.romax_automation_set('a0700000-0000-4000-8000-000000000001',true)$$,'the owner turns it on again');
RESET ROLE;

-- A request the mail engine creates on its own (no person, no client) is picked up as any other.
-- Same row the engine writes; inserted directly so this still runs where that engine is not installed.
INSERT INTO public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at)
VALUES('a0700000-0000-4000-8000-000000000001','connected','auto@qa.invalid','synthetic','a0700000-0000-4000-8000-000000000002','2026-01-01T00:00:00Z');
INSERT INTO public.romax_opportunities(id,organization_id,source_system,source_thread_id,source_message_id,subject,sender_email,received_at,
  classification,classification_reason,status,match_status,created_by)
VALUES('a0700000-0000-4000-8000-000000000034','a0700000-0000-4000-8000-000000000001','gmail','thread-ai','message-ai','Synthetic AI request',
  'buyer@qa.invalid',now(),'quote_request','gmail_ai:verified_new_request','new','unmatched',null);
CREATE TEMP TABLE qa_targets AS SELECT public.romax_automation_mail_targets('a0700000-0000-4000-8000-000000000001',20) t;
SELECT ok((SELECT t->'opportunities' FROM qa_targets) @> '[{"id":"a0700000-0000-4000-8000-000000000034","thread":"thread-ai"}]'::jsonb,
 'the attachment worker is told to read its thread');
SELECT is((public.romax_register_gmail_attachment_metadata('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000034',
 (SELECT (t->>'actor')::uuid FROM qa_targets),'2026-01-01T00:00:00Z','thread-ai',
 jsonb_build_array(jsonb_build_object('message_id','message-ai','locator','attachment-ai','locator_kind','attachment_id',
  'filename','synthetic.xlsx','mime_type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','size_bytes',1024,
  'received_at',to_char((now()+interval '3 minutes') AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'direction','incoming')))->>'registered')::int,
 1,'its attachment can be registered');
CREATE TEMP TABLE qa_downloads AS SELECT romax_automation_private.download_candidates('a0700000-0000-4000-8000-000000000001','a0700000-0000-4000-8000-000000000034') ids;
SELECT is((SELECT jsonb_array_length(ids) FROM qa_downloads),1,'the attachment is selected for quarantine');
SELECT is((SELECT jsonb_array_length(public.romax_claim_attachment_downloads('a0700000-0000-4000-8000-000000000001',
 'a0700000-0000-4000-8000-000000000034',(SELECT (t->>'actor')::uuid FROM qa_targets),'2026-01-01T00:00:00Z',
 (SELECT array_agg(x::uuid) FROM qa_downloads, jsonb_array_elements_text(ids) x))->'claims')),1,'and the download is reserved');

-- Stop everything.
DELETE FROM romax_automation_private.policies WHERE organization_id='a0700000-0000-4000-8000-000000000011';
SELECT is((romax_extract_private.stop_reading('synthetic stop')->>'policies_turned_off')::int,1,'one call turns the policy off');
SELECT ok(NOT romax_automation_private.is_on('a0700000-0000-4000-8000-000000000001'),'policy is off');
SELECT throws_ok($$DELETE FROM romax_automation_private.policy_events$$,NULL,NULL,'history cannot be erased');
SELECT * FROM finish();
ROLLBACK;
