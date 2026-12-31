-- Reverts only the scan-status synchronization code. Receipts, attachment events, objects and
-- attachment status values are deliberately retained. If scan results exist, explicit operator
-- acknowledgement is required; the previous reader remains fail-closed for scan_status='clean'.
BEGIN;
DO $$
BEGIN
 IF (EXISTS(SELECT 1 FROM public.romax_opportunity_attachments WHERE scan_status IN ('clean','infected'))
     OR EXISTS(SELECT 1 FROM romax_scan_private.receipts))
    AND current_setting('romax.allow_scan_status_rollback',true) IS DISTINCT FROM 'yes'
 THEN
  RAISE EXCEPTION 'Scan receipts/status exist; preserve them and set romax.allow_scan_status_rollback=yes to remove synchronization code';
 END IF;
END $$;

DROP TRIGGER IF EXISTS romax_scan_sync_attachment_status ON romax_scan_private.receipts;
DROP TRIGGER IF EXISTS romax_scan_sync_revoked_status ON romax_scan_private.revocations;
DROP FUNCTION romax_scan_private.sync_attachment_status();
DROP FUNCTION romax_scan_private.sync_revoked_status();

-- Restore the reviewed source and automatic sweep definitions from their pre-status migrations.
CREATE OR REPLACE FUNCTION romax_extract_private.source(p_org uuid,p_op uuid,p_doc uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE d public.romax_opportunity_attachments%ROWTYPE; a romax_docs_private.download_attempts%ROWTYPE;
BEGIN
 SELECT * INTO d FROM public.romax_opportunity_attachments WHERE organization_id=p_org AND opportunity_id=p_op AND id=p_doc FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF d.source_system<>'gmail' OR d.availability_status NOT IN ('quarantined','released_unscanned') OR d.scan_status<>'pending'
 OR d.processing_status<>'downloaded' OR d.restriction_code IS NOT NULL OR d.storage_path IS NOT NULL
 OR d.checksum_sha256 IS NULL OR d.size_bytes IS NULL OR d.size_bytes NOT BETWEEN 1 AND 10485760
 OR d.mime_type IS NULL OR d.mime_type NOT IN ('application/pdf','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain')
 THEN RAISE EXCEPTION 'Source not eligible' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM romax_docs_private.download_attempts WHERE organization_id=p_org AND opportunity_id=p_op AND attachment_id=p_doc
 AND state='quarantined' AND checksum_sha256=d.checksum_sha256 AND size_bytes=d.size_bytes ORDER BY created_at DESC,id LIMIT 1 FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='romax-request-attachments' AND name=a.object_path AND metadata->>'size'=d.size_bytes::text)
 THEN RAISE EXCEPTION 'Source not available' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('attempt',a.id,'hash',d.checksum_sha256,'size',d.size_bytes,'mime',d.mime_type,'path',a.object_path);
END $$;

CREATE OR REPLACE FUNCTION romax_automation_private.sweep() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p record; d record; parser text; limits text; queued integer:=0; who uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(734812946::bigint);
 FOR p IN SELECT organization_id,enabled_since FROM romax_automation_private.policies WHERE enabled ORDER BY organization_id LOOP
  who:=romax_automation_private.actor(p.organization_id);
  CONTINUE WHEN who IS NULL;
  INSERT INTO romax_automation_private.admissions(organization_id,attachment_id,source_hash,origin,admitted_by)
  SELECT a.organization_id,a.id,a.checksum_sha256,'automatic',who
  FROM public.romax_opportunity_attachments a
  JOIN public.romax_opportunities o ON o.id=a.opportunity_id AND o.organization_id=a.organization_id
   AND o.status NOT IN ('discarded','quoted')
  WHERE a.organization_id=p.organization_id AND a.source_system='gmail' AND a.source_direction='incoming'
   AND a.source_received_at>=p.enabled_since AND romax_automation_private.supported(a.mime_type)
   AND a.availability_status IN ('quarantined','released_unscanned') AND a.scan_status='pending'
   AND a.processing_status='downloaded' AND a.restriction_code IS NULL AND a.checksum_sha256 IS NOT NULL
   AND a.size_bytes BETWEEN 1 AND 10485760
  ON CONFLICT DO NOTHING;
  FOR d IN
   SELECT a.id,a.opportunity_id,a.mime_type
   FROM romax_automation_private.admissions m
   JOIN public.romax_opportunity_attachments a ON a.id=m.attachment_id AND a.organization_id=m.organization_id
    AND a.checksum_sha256=m.source_hash
   JOIN public.romax_opportunities o ON o.id=a.opportunity_id AND o.organization_id=a.organization_id
    AND o.status NOT IN ('discarded','quoted')
   WHERE m.organization_id=p.organization_id
    AND NOT EXISTS(SELECT 1 FROM romax_extract_private.jobs j WHERE j.attachment_id=a.id AND j.source_hash=m.source_hash)
    AND NOT EXISTS(SELECT 1 FROM romax_scan_private.receipts r WHERE r.source_hash=m.source_hash AND r.verdict='infected')
   ORDER BY m.admitted_at,a.id LIMIT 20
  LOOP
   -- Keep equal to PROFILES in attachment_pipeline.py and to request_read.
   CASE d.mime_type
    WHEN 'application/pdf' THEN parser:='pdf-restricted-v2'; limits:='10m:40m:100:1000:500';
    WHEN 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' THEN parser:='xlsx-restricted-v2'; limits:='10m:40m:20:50000:500';
    WHEN 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' THEN parser:='docx-restricted-v2'; limits:='10m:40m:1000:500';
    WHEN 'text/plain' THEN parser:='txt-restricted-v2'; limits:='10m:40m:1000:500';
    ELSE CONTINUE;
   END CASE;
   BEGIN
    PERFORM romax_extract_private.enqueue(p.organization_id,d.opportunity_id,who,d.id,parser,
     encode(sha256(convert_to(parser||':'||limits,'UTF8')),'hex'),gen_random_uuid(),true,false);
    queued:=queued+1;
   EXCEPTION
    WHEN serialization_failure THEN EXIT; -- queue full: the next sweep takes the rest
    WHEN invalid_parameter_value OR insufficient_privilege THEN NULL; -- this file is not eligible any more
   END;
  END LOOP;
 END LOOP;
 RETURN jsonb_build_object('queued',queued);
END $$;

-- Reverse only the three reviewed textual edits to unscanned_access.
DO $rollback_access$
DECLARE def text; change text[];
BEGIN
 def:=replace(pg_get_functiondef('romax_docs_private.unscanned_access(uuid,uuid,uuid,uuid,boolean,boolean,uuid,text)'::regprocedure),E'\r','');
 FOREACH change SLICE 1 IN ARRAY ARRAY[
  [$a$OR d.scan_status NOT IN ('pending','clean')$a$, $b$OR d.scan_status<>'pending'$b$],
  [$a$IF d.availability_status='quarantined' AND d.scan_status='pending' THEN$a$, $b$IF d.availability_status='quarantined' THEN$b$],
  [$a$'accessed_unscanned',CASE WHEN d.scan_status='clean' THEN 'quarantined' ELSE 'released_unscanned' END,CASE WHEN d.scan_status='clean' THEN 'quarantined' ELSE 'released_unscanned' END,$a$,
   $b$'accessed_unscanned','released_unscanned','released_unscanned',$b$]
 ] LOOP
  IF strpos(def,change[1])=0 THEN RAISE EXCEPTION 'unscanned_access is not the reviewed scan-status version; nothing was changed'; END IF;
  def:=replace(def,change[1],change[2]);
 END LOOP;
 EXECUTE def;
END $rollback_access$;

-- Restore the original source assertion in finish(). Infected bytes remain blocked by receipts.
DO $rollback_finish$
DECLARE def text; changed text:=$old$IF NOT (p_status='failed' AND p_reason='unsafe_structure' AND EXISTS(
   SELECT 1 FROM romax_scan_private.receipts WHERE source_hash=j.source_hash AND verdict='infected'))
 THEN PERFORM romax_extract_private.assert_source(j); END IF;$old$;
BEGIN
 def:=replace(pg_get_functiondef('romax_extract_private.finish(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb)'::regprocedure),E'\r','');
 IF strpos(def,changed)=0 THEN RAISE EXCEPTION 'finish is not the reviewed scan-status version; nothing was changed'; END IF;
 EXECUTE replace(def,changed,'PERFORM romax_extract_private.assert_source(j);');
END $rollback_finish$;
COMMIT;
