-- GMAIL-TO-READING seam. Disposable stack only; synthetic fixtures, rolled back.
-- Every other reading test seeds the quarantined state with raw INSERTs. This one gets there the way Gmail does
-- (claim a download, store the object, finish it) and then follows the same file through the owner's request and the
-- scanner's view of it. What must hold: the request is the owner's, one file, one organization, and the job is bound
-- to the attempt, hash, size and type that Gmail's own quarantine recorded.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap;
SELECT plan(18);
INSERT INTO auth.users(id,email) VALUES ('f9c00000-0000-4000-8000-000000000002','seam-owner@qa.invalid'),('f9c00000-0000-4000-8000-000000000003','seam-admin@qa.invalid'),('f9c00000-0000-4000-8000-000000000006','seam-other@qa.invalid');
INSERT INTO public.organizations(id,name,organization_type,status) VALUES ('f9c00000-0000-4000-8000-000000000001','Synthetic seam','provider_company','active'),('f9c00000-0000-4000-8000-000000000005','Synthetic seam other','provider_company','active');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES ('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000002','owner',true),('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000003','admin',true),('f9c00000-0000-4000-8000-000000000005','f9c00000-0000-4000-8000-000000000006','owner',true);
INSERT INTO public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at) VALUES ('f9c00000-0000-4000-8000-000000000001','connected','synthetic@example.test','synthetic-ciphertext','f9c00000-0000-4000-8000-000000000002','2026-01-01T00:00:00Z');
INSERT INTO public.romax_opportunities(id,organization_id,subject,source_system,source_thread_id,source_message_id) VALUES ('f9c00000-0000-4000-8000-000000000004','f9c00000-0000-4000-8000-000000000001','Synthetic seam','gmail','thread-s','source-s'),('f9c00000-0000-4000-8000-000000000007','f9c00000-0000-4000-8000-000000000005','Synthetic seam other','gmail','thread-t','source-t');
INSERT INTO public.romax_opportunity_attachments(id,organization_id,opportunity_id,source_system,source_message_id,source_attachment_id,source_locator_kind,source_received_at,source_direction,discovered_by,filename,mime_type,size_bytes)
VALUES ('f9c00000-0000-4000-8000-000000000010','f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004','gmail','message-s','attachment-x','attachment_id','2026-01-01T00:00:00Z','incoming','f9c00000-0000-4000-8000-000000000002','metrado.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',1024),
 ('f9c00000-0000-4000-8000-000000000011','f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004','gmail','message-s','attachment-y','attachment_id','2026-01-01T00:00:00Z','incoming','f9c00000-0000-4000-8000-000000000002','notas.txt','text/plain',1024);
CREATE TEMP TABLE qa_seam(name text primary key,v jsonb);
GRANT ALL ON qa_seam TO service_role;
CREATE SCHEMA seam_t; GRANT USAGE ON SCHEMA seam_t TO PUBLIC;
CREATE FUNCTION seam_t.fails(p_sql text) RETURNS boolean LANGUAGE plpgsql AS $f$ BEGIN EXECUTE p_sql; RETURN false; EXCEPTION WHEN OTHERS THEN RETURN true; END $f$;
GRANT EXECUTE ON FUNCTION seam_t.fails(text) TO PUBLIC;
GRANT romax_scanner TO postgres;
GRANT USAGE ON SCHEMA extensions TO romax_scanner,authenticated,anon;
GRANT ALL ON qa_seam TO romax_scanner,authenticated;

-- 1. Gmail's own path: claim, store, finish.
SET LOCAL ROLE service_role;
INSERT INTO qa_seam VALUES('claim',public.romax_claim_attachment_downloads('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004','f9c00000-0000-4000-8000-000000000002','2026-01-01T00:00:00Z',ARRAY['f9c00000-0000-4000-8000-000000000010']::uuid[]));
RESET ROLE;
INSERT INTO storage.objects(bucket_id,name,metadata) SELECT 'romax-request-attachments',v->'claims'->0->>'path',jsonb_build_object('size',1024) FROM qa_seam WHERE name='claim';
SET LOCAL ROLE service_role;
SELECT is((public.romax_finish_attachment_download('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004','f9c00000-0000-4000-8000-000000000002','2026-01-01T00:00:00Z','f9c00000-0000-4000-8000-000000000010',(SELECT (v->'claims'->0->>'attempt')::uuid FROM qa_seam WHERE name='claim'),encode(sha256(convert_to('synthetic xlsx seam','UTF8')),'hex'),1024,NULL))->>'status','quarantined','Gmail quarantine finishes with the hash and size of the stored object');
RESET ROLE;

-- 2. Owner asks. Reading is off, then on, then still closed until the owner of the database authorizes this one file.
INSERT INTO romax_extract_private.reading_switch VALUES ('f9c00000-0000-4000-8000-000000000001',true),('f9c00000-0000-4000-8000-000000000005',true);
SELECT set_config('request.jwt.claim.sub','f9c00000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"f9c00000-0000-4000-8000-000000000002","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($q$SELECT public.romax_extract_request_read('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004','f9c00000-0000-4000-8000-000000000010','f9c00000-0000-4000-8000-000000000040',true,false)$q$,'55000',NULL,'a quarantined Gmail file is still not readable without the document authorization');
RESET ROLE;
INSERT INTO romax_extract_private.document_authorizations(organization_id,attachment_id,source_hash,expires_at,reference,max_reads) VALUES ('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000010',encode(sha256(convert_to('synthetic xlsx seam','UTF8')),'hex'),now()+interval '2 hours','seam synthetic',1);

SELECT set_config('request.jwt.claim.sub','f9c00000-0000-4000-8000-000000000003',true);
SELECT set_config('request.jwt.claims','{"sub":"f9c00000-0000-4000-8000-000000000003","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($q$SELECT public.romax_extract_request_read('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004','f9c00000-0000-4000-8000-000000000010','f9c00000-0000-4000-8000-000000000041',true,false)$q$,'42501',NULL,'an admin cannot ask: only the owner');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','f9c00000-0000-4000-8000-000000000006',true);
SELECT set_config('request.jwt.claims','{"sub":"f9c00000-0000-4000-8000-000000000006","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($q$SELECT public.romax_extract_request_read('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004','f9c00000-0000-4000-8000-000000000010','f9c00000-0000-4000-8000-000000000042',true,false)$q$,'42501',NULL,'the owner of another organization cannot ask');
SELECT throws_ok($q$SELECT public.romax_extract_request_read('f9c00000-0000-4000-8000-000000000005','f9c00000-0000-4000-8000-000000000007','f9c00000-0000-4000-8000-000000000010','f9c00000-0000-4000-8000-000000000043',true,false)$q$,'42501',NULL,'nor can it name this file under its own organization');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','f9c00000-0000-4000-8000-000000000002',true);
SELECT set_config('request.jwt.claims','{"sub":"f9c00000-0000-4000-8000-000000000002","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
SELECT throws_ok($q$SELECT public.romax_extract_request_read('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004','f9c00000-0000-4000-8000-000000000011','f9c00000-0000-4000-8000-000000000044',true,false)$q$,'22023',NULL,'a file that never went through quarantine is not eligible, authorized or not');
SELECT throws_ok($q$SELECT public.romax_extract_request_read('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004','f9c00000-0000-4000-8000-000000000010','f9c00000-0000-4000-8000-000000000045',false,false)$q$,'22023',NULL,'the request must carry the explicit acknowledgement');
INSERT INTO qa_seam VALUES('asked',public.romax_extract_request_read('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004','f9c00000-0000-4000-8000-000000000010','f9c00000-0000-4000-8000-000000000046',true,false));
SELECT is((SELECT v->>'status' FROM qa_seam WHERE name='asked'),'queued','the owner queues one reading');
SELECT is((public.romax_extract_request_read('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004','f9c00000-0000-4000-8000-000000000010','f9c00000-0000-4000-8000-000000000046',true,false))->>'job_id',(SELECT v->>'job_id' FROM qa_seam WHERE name='asked'),'repeating the request returns the same job');
RESET ROLE;

-- 3. The job is bound to what Gmail's quarantine recorded.
SELECT is((SELECT source_attempt_id FROM romax_extract_private.jobs WHERE id=(SELECT (v->>'job_id')::uuid FROM qa_seam WHERE name='asked')),(SELECT (v->'claims'->0->>'attempt')::uuid FROM qa_seam WHERE name='claim'),'bound to the quarantine attempt');
SELECT is((SELECT source_hash||':'||source_size||':'||source_mime FROM romax_extract_private.jobs WHERE id=(SELECT (v->>'job_id')::uuid FROM qa_seam WHERE name='asked')),encode(sha256(convert_to('synthetic xlsx seam','UTF8')),'hex')||':1024:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','bound to hash, size and type');
SELECT is((SELECT requested_by FROM romax_extract_private.jobs WHERE id=(SELECT (v->>'job_id')::uuid FROM qa_seam WHERE name='asked')),'f9c00000-0000-4000-8000-000000000002'::uuid,'bound to the owner who asked');
SELECT is((SELECT count(*) FROM romax_extract_private.jobs WHERE organization_id='f9c00000-0000-4000-8000-000000000001'),1::bigint,'exactly one job exists');

-- 4. What the scanner is told to scan is exactly that object, and nothing else.
SET LOCAL ROLE romax_scanner;
SELECT is((public.romax_scan_source('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004',(SELECT (v->>'job_id')::uuid FROM qa_seam WHERE name='asked')))->>'path',(SELECT v->'claims'->0->>'path' FROM qa_seam WHERE name='claim'),'the scanner receives the quarantined object path');
SELECT is((public.romax_scan_source('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004',(SELECT (v->>'job_id')::uuid FROM qa_seam WHERE name='asked')))->>'size','1024','and the recorded size');
SELECT throws_ok($q$SELECT public.romax_scan_source('f9c00000-0000-4000-8000-000000000005','f9c00000-0000-4000-8000-000000000007',(SELECT (v->>'job_id')::uuid FROM qa_seam WHERE name='asked'))$q$,'42501',NULL,'the job cannot be reached through another organization');
RESET ROLE;
UPDATE storage.objects SET metadata=jsonb_build_object('size',2048) WHERE bucket_id='romax-request-attachments' AND name=(SELECT v->'claims'->0->>'path' FROM qa_seam WHERE name='claim');
SET LOCAL ROLE romax_scanner;
SELECT throws_ok($q$SELECT public.romax_scan_source('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004',(SELECT (v->>'job_id')::uuid FROM qa_seam WHERE name='asked'))$q$,'22023',NULL,'if the stored object changes size after quarantine, the scanner is refused');
RESET ROLE;

-- 5. No clean receipt, no reading.
SET LOCAL ROLE service_role;
SELECT ok(seam_t.fails($q$SELECT public.romax_extract_claim('f9c00000-0000-4000-8000-000000000001','f9c00000-0000-4000-8000-000000000004',(SELECT (v->>'job_id')::uuid FROM qa_seam WHERE name='asked'))$q$),'the worker cannot take the job without a clean scan receipt');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
