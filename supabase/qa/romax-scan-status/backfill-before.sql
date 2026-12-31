BEGIN;
INSERT INTO auth.users(id,email) VALUES
 ('e5ca0000-0000-4000-8000-000000001002','scan-backfill@qa.invalid');
INSERT INTO public.organizations(id,name,organization_type,status) VALUES
 ('e5ca0000-0000-4000-8000-000000001001','Synthetic scan backfill','provider_company','active');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES
 ('e5ca0000-0000-4000-8000-000000001001','e5ca0000-0000-4000-8000-000000001002','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,subject,source_system,source_thread_id,source_message_id) VALUES
 ('e5ca0000-0000-4000-8000-000000001004','e5ca0000-0000-4000-8000-000000001001','Synthetic scan backfill','gmail','backfill-thread','backfill-message');

INSERT INTO public.romax_opportunity_attachments(
 id,organization_id,opportunity_id,source_system,source_message_id,source_attachment_id,
 source_locator_kind,source_received_at,source_direction,discovered_by,filename,mime_type,
 size_bytes,availability_status,processing_status,scan_status,checksum_sha256)
VALUES
 ('e5ca0000-0000-4000-8000-000000001010','e5ca0000-0000-4000-8000-000000001001','e5ca0000-0000-4000-8000-000000001004','gmail','backfill-message','legacy-clean','attachment_id',now(),'incoming','e5ca0000-0000-4000-8000-000000001002','legacy-clean.pdf','application/pdf',1024,'released_unscanned','downloaded','pending',encode(sha256(convert_to('legacy clean','UTF8')),'hex')),
 ('e5ca0000-0000-4000-8000-000000001011','e5ca0000-0000-4000-8000-000000001001','e5ca0000-0000-4000-8000-000000001004','gmail','backfill-message','legacy-infected','attachment_id',now(),'incoming','e5ca0000-0000-4000-8000-000000001002','legacy-infected.pdf','application/pdf',1024,'released_unscanned','downloaded','pending',encode(sha256(convert_to('legacy infected','UTF8')),'hex')),
 ('e5ca0000-0000-4000-8000-000000001012','e5ca0000-0000-4000-8000-000000001001','e5ca0000-0000-4000-8000-000000001004','gmail','backfill-message','legacy-expired','attachment_id',now(),'incoming','e5ca0000-0000-4000-8000-000000001002','legacy-expired.pdf','application/pdf',1024,'released_unscanned','downloaded','pending',encode(sha256(convert_to('legacy expired','UTF8')),'hex')),
 ('e5ca0000-0000-4000-8000-000000001013','e5ca0000-0000-4000-8000-000000001001','e5ca0000-0000-4000-8000-000000001004','gmail','backfill-message','legacy-revoked','attachment_id',now(),'incoming','e5ca0000-0000-4000-8000-000000001002','legacy-revoked.pdf','application/pdf',1024,'released_unscanned','downloaded','pending',encode(sha256(convert_to('legacy revoked','UTF8')),'hex'));

INSERT INTO romax_docs_private.download_attempts(
 id,organization_id,opportunity_id,attachment_id,actor_id,connection_at,lease_until,object_path,state,checksum_sha256,size_bytes,finished_at)
SELECT CASE a.id
  WHEN 'e5ca0000-0000-4000-8000-000000001010'::uuid THEN 'e5ca0000-0000-4000-8000-000000001020'::uuid
  WHEN 'e5ca0000-0000-4000-8000-000000001011'::uuid THEN 'e5ca0000-0000-4000-8000-000000001021'::uuid
  WHEN 'e5ca0000-0000-4000-8000-000000001012'::uuid THEN 'e5ca0000-0000-4000-8000-000000001022'::uuid
  ELSE 'e5ca0000-0000-4000-8000-000000001023'::uuid END,
 a.organization_id,a.opportunity_id,a.id,'e5ca0000-0000-4000-8000-000000001002','2026-01-01T00:00:00Z'::timestamptz,'2026-01-01T00:03:00Z'::timestamptz,
 'quarantine/'||a.organization_id||'/'||a.opportunity_id||'/'||a.id||'/'||
 CASE a.id
  WHEN 'e5ca0000-0000-4000-8000-000000001010'::uuid THEN 'e5ca0000-0000-4000-8000-000000001020'
  WHEN 'e5ca0000-0000-4000-8000-000000001011'::uuid THEN 'e5ca0000-0000-4000-8000-000000001021'
  WHEN 'e5ca0000-0000-4000-8000-000000001012'::uuid THEN 'e5ca0000-0000-4000-8000-000000001022'
  ELSE 'e5ca0000-0000-4000-8000-000000001023' END,'quarantined',a.checksum_sha256,a.size_bytes,now()
FROM public.romax_opportunity_attachments a
WHERE a.organization_id='e5ca0000-0000-4000-8000-000000001001';

INSERT INTO romax_scan_private.receipts(
 id,organization_id,opportunity_id,attachment_id,source_attempt_id,source_hash,source_size,verdict,engine_version,database_version,database_published_at)
SELECT CASE a.id
  WHEN 'e5ca0000-0000-4000-8000-000000001010'::uuid THEN 'e5ca0000-0000-4000-8000-000000001030'::uuid
  WHEN 'e5ca0000-0000-4000-8000-000000001011'::uuid THEN 'e5ca0000-0000-4000-8000-000000001031'::uuid
  WHEN 'e5ca0000-0000-4000-8000-000000001012'::uuid THEN 'e5ca0000-0000-4000-8000-000000001032'::uuid
  ELSE 'e5ca0000-0000-4000-8000-000000001033'::uuid END,
 a.organization_id,a.opportunity_id,a.id,da.id,a.checksum_sha256,a.size_bytes,
 CASE WHEN a.id='e5ca0000-0000-4000-8000-000000001011' THEN 'infected' ELSE 'clean' END,
 '1.5.5',CASE WHEN a.id='e5ca0000-0000-4000-8000-000000001010' THEN '91'
  WHEN a.id='e5ca0000-0000-4000-8000-000000001011' THEN '92'
  WHEN a.id='e5ca0000-0000-4000-8000-000000001012' THEN '93' ELSE '94' END,
 CASE WHEN a.id='e5ca0000-0000-4000-8000-000000001012' THEN now()-interval '49 hours' ELSE now() END
FROM public.romax_opportunity_attachments a
JOIN romax_docs_private.download_attempts da ON da.attachment_id=a.id
WHERE a.organization_id='e5ca0000-0000-4000-8000-000000001001';

INSERT INTO romax_scan_private.revocations(receipt_id,reason)
SELECT id,'synthetic backfill fixture'
FROM romax_scan_private.receipts
WHERE attachment_id='e5ca0000-0000-4000-8000-000000001013';
COMMIT;
