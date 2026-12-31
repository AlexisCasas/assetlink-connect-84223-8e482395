-- Keep the user-visible attachment scan state in sync with the immutable scanner receipt.
-- A clean verdict does not release the object from quarantine; it only certifies these exact bytes.
CREATE FUNCTION romax_scan_private.sync_attachment_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  d public.romax_opportunity_attachments%ROWTYPE;
  next_scan text;
  next_availability text;
BEGIN
  SELECT * INTO d
  FROM public.romax_opportunity_attachments
  WHERE organization_id=NEW.organization_id
    AND opportunity_id=NEW.opportunity_id
    AND id=NEW.attachment_id
    AND checksum_sha256=NEW.source_hash
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Scan receipt source changed' USING ERRCODE='40001';
  END IF;

  -- An infected verdict is permanent for these bytes, even if a later scan is clean.
  next_scan:=CASE
    WHEN NEW.verdict='infected'
      OR EXISTS (SELECT 1 FROM romax_scan_private.receipts
                 WHERE source_hash=NEW.source_hash AND verdict='infected')
    THEN 'infected'
    WHEN NEW.verdict='clean'
      AND NEW.database_published_at>clock_timestamp()-interval '48 hours'
      AND NEW.database_published_at<=clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM romax_scan_private.revocations
                      WHERE receipt_id=NEW.id)
      AND EXISTS (
        SELECT 1 FROM romax_docs_private.download_attempts da
        WHERE da.id=NEW.source_attempt_id
          AND da.organization_id=NEW.organization_id
          AND da.opportunity_id=NEW.opportunity_id
          AND da.attachment_id=NEW.attachment_id
          AND da.state='quarantined'
          AND da.checksum_sha256=NEW.source_hash
          AND da.size_bytes=NEW.source_size
      )
    THEN 'clean'
    ELSE d.scan_status
  END;
  -- released_unscanned is constrained to pending scans. Once a clean receipt exists,
  -- return the object to quarantine until the separate extraction/review lifecycle finishes.
  next_availability:=CASE
    WHEN next_scan='infected' THEN 'blocked'
    WHEN d.availability_status='released_unscanned' THEN 'quarantined'
    ELSE d.availability_status
  END;

  IF d.scan_status IS DISTINCT FROM next_scan
     OR d.availability_status IS DISTINCT FROM next_availability THEN
    UPDATE public.romax_opportunity_attachments
    SET scan_status=next_scan,
        availability_status=next_availability,
        updated_at=clock_timestamp()
    WHERE organization_id=NEW.organization_id
      AND opportunity_id=NEW.opportunity_id
      AND id=NEW.attachment_id;

    INSERT INTO romax_docs_private.attachment_events(
      organization_id,opportunity_id,attachment_id,actor_id,operation,previous_state,next_state,reason_code
    ) VALUES (
      NEW.organization_id,NEW.opportunity_id,NEW.attachment_id,NULL,'state_changed',
      format('availability=%s;scan=%s',d.availability_status,d.scan_status),
      format('availability=%s;scan=%s',next_availability,next_scan),
      CASE WHEN next_scan='infected' THEN 'antivirus_infected' ELSE 'antivirus_clean' END
    );
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION romax_scan_private.sync_attachment_status()
  FROM PUBLIC,anon,authenticated,service_role;


-- A clean state stays eligible. Current receipts are still demanded where they already are, at claim
-- and publication (romax_scan_private.require_clean). Demanding one here too would also block the
-- request and the new scan of a file whose receipt expired or was withdrawn.
CREATE OR REPLACE FUNCTION romax_extract_private.source(p_org uuid,p_op uuid,p_doc uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $source_fn$
DECLARE
  d public.romax_opportunity_attachments%ROWTYPE;
  a romax_docs_private.download_attempts%ROWTYPE;
BEGIN
  SELECT * INTO d
  FROM public.romax_opportunity_attachments
  WHERE organization_id=p_org AND opportunity_id=p_op AND id=p_doc
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
  IF d.scan_status='infected' THEN RAISE EXCEPTION 'Source blocked by antivirus' USING ERRCODE='55000'; END IF;

  IF d.source_system<>'gmail'
     OR d.availability_status NOT IN ('quarantined','released_unscanned')
     OR d.scan_status NOT IN ('pending','clean')
     OR d.processing_status<>'downloaded'
     OR d.restriction_code IS NOT NULL
     OR d.storage_path IS NOT NULL
     OR d.checksum_sha256 IS NULL
     OR d.size_bytes IS NULL
     OR d.size_bytes NOT BETWEEN 1 AND 10485760
     OR d.mime_type IS NULL
     OR d.mime_type NOT IN ('application/pdf','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain')
  THEN RAISE EXCEPTION 'Source not eligible' USING ERRCODE='22023'; END IF;

  SELECT * INTO a
  FROM romax_docs_private.download_attempts
  WHERE organization_id=p_org AND opportunity_id=p_op AND attachment_id=p_doc
    AND state='quarantined' AND checksum_sha256=d.checksum_sha256 AND size_bytes=d.size_bytes
  ORDER BY created_at DESC,id
  LIMIT 1 FOR SHARE;
  IF NOT FOUND
     OR NOT EXISTS(SELECT 1 FROM storage.objects
                   WHERE bucket_id='romax-request-attachments'
                     AND name=a.object_path
                     AND metadata->>'size'=d.size_bytes::text)
  THEN RAISE EXCEPTION 'Source not available' USING ERRCODE='22023'; END IF;

  RETURN jsonb_build_object('attempt',a.id,'hash',d.checksum_sha256,'size',d.size_bytes,
                            'mime',d.mime_type,'path',a.object_path);
END $source_fn$;

CREATE TRIGGER romax_scan_sync_attachment_status
AFTER INSERT ON romax_scan_private.receipts
FOR EACH ROW EXECUTE FUNCTION romax_scan_private.sync_attachment_status();

-- Withdrawing the last current clean receipt takes the clean state back.
CREATE FUNCTION romax_scan_private.sync_revoked_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r romax_scan_private.receipts%ROWTYPE;
BEGIN
  SELECT * INTO r FROM romax_scan_private.receipts WHERE id=NEW.receipt_id;
  WITH reverted AS (
    UPDATE public.romax_opportunity_attachments a
    SET scan_status='pending',updated_at=clock_timestamp()
    WHERE a.organization_id=r.organization_id AND a.opportunity_id=r.opportunity_id
      AND a.id=r.attachment_id AND a.checksum_sha256=r.source_hash AND a.scan_status='clean'
      AND NOT EXISTS(
        SELECT 1 FROM romax_scan_private.receipts o
        WHERE o.organization_id=a.organization_id AND o.opportunity_id=a.opportunity_id
          AND o.attachment_id=a.id AND o.source_attempt_id=r.source_attempt_id
          AND o.source_hash=a.checksum_sha256 AND o.source_size=a.size_bytes AND o.verdict='clean'
          AND o.database_published_at>clock_timestamp()-interval '48 hours'
          AND NOT EXISTS(SELECT 1 FROM romax_scan_private.revocations x WHERE x.receipt_id=o.id))
    RETURNING a.organization_id,a.opportunity_id,a.id,a.availability_status
  )
  INSERT INTO romax_docs_private.attachment_events(
    organization_id,opportunity_id,attachment_id,actor_id,operation,previous_state,next_state,reason_code)
  SELECT organization_id,opportunity_id,id,NULL,'state_changed',
    format('availability=%s;scan=clean',availability_status),
    format('availability=%s;scan=pending',availability_status),'antivirus_revoked'
  FROM reverted;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION romax_scan_private.sync_revoked_status()
  FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER romax_scan_sync_revoked_status
AFTER INSERT ON romax_scan_private.revocations
FOR EACH ROW EXECUTE FUNCTION romax_scan_private.sync_revoked_status();

-- Same access rules as before; a clean state must not take the download away. The live definition
-- is edited in place so that the conflict handling of 20261219000000 is kept.
DO $patch$
DECLARE def text; change text[];
BEGIN
 def:=replace(pg_get_functiondef('romax_docs_private.unscanned_access(uuid,uuid,uuid,uuid,boolean,boolean,uuid,text)'::regprocedure),E'\r','');
 FOREACH change SLICE 1 IN ARRAY ARRAY[
  [$a$OR d.scan_status<>'pending'$a$, $b$OR d.scan_status NOT IN ('pending','clean')$b$],
  -- A scanned file is not released: it stays in quarantine and only the access is recorded.
  [$a$IF d.availability_status='quarantined' THEN$a$, $b$IF d.availability_status='quarantined' AND d.scan_status='pending' THEN$b$],
  [$a$'accessed_unscanned','released_unscanned','released_unscanned',$a$,
   $b$'accessed_unscanned',CASE WHEN d.scan_status='clean' THEN 'quarantined' ELSE 'released_unscanned' END,CASE WHEN d.scan_status='clean' THEN 'quarantined' ELSE 'released_unscanned' END,$b$]
 ] LOOP
  IF strpos(def,change[1])=0 THEN RAISE EXCEPTION 'unscanned_access is not the reviewed version; nothing was changed'; END IF;
  def:=replace(def,change[1],change[2]);
 END LOOP;
 EXECUTE def;
END $patch$;

-- A detection now blocks the attachment, so source() refuses it. The worker that was reading those
-- bytes must still be able to close its job as failed; it publishes nothing.
DO $patch$
DECLARE def text; old text:='PERFORM romax_extract_private.assert_source(j);';
BEGIN
 def:=replace(pg_get_functiondef('romax_extract_private.finish(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb)'::regprocedure),E'\r','');
 IF strpos(def,old)=0 THEN RAISE EXCEPTION 'finish is not the reviewed version; nothing was changed'; END IF;
 def:=replace(def,old,$new$IF NOT (p_status='failed' AND p_reason='unsafe_structure' AND EXISTS(
   SELECT 1 FROM romax_scan_private.receipts WHERE source_hash=j.source_hash AND verdict='infected'))
 THEN PERFORM romax_extract_private.assert_source(j); END IF;$new$);
 EXECUTE def;
END $patch$;

-- Same sweep as before; a file already marked clean is still admitted.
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
   AND a.availability_status IN ('quarantined','released_unscanned') AND a.scan_status IN ('pending','clean')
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

-- Reconcile receipts written before this migration so existing clean/infected files
-- receive the same safe, user-visible state as future receipts.
CREATE TEMP TABLE romax_scan_status_backfill ON COMMIT DROP AS
SELECT
  a.organization_id,
  a.opportunity_id,
  a.id AS attachment_id,
  a.availability_status AS old_availability,
  a.scan_status AS old_scan,
  CASE
    WHEN EXISTS (SELECT 1 FROM romax_scan_private.receipts r
                 WHERE r.source_hash=a.checksum_sha256 AND r.verdict='infected')
    THEN 'infected'
    WHEN EXISTS (
      SELECT 1
      FROM romax_scan_private.receipts r
      JOIN romax_docs_private.download_attempts da
        ON da.id=r.source_attempt_id
       AND da.organization_id=a.organization_id
       AND da.opportunity_id=a.opportunity_id
       AND da.attachment_id=a.id
       AND da.state='quarantined'
       AND da.checksum_sha256=a.checksum_sha256
       AND da.size_bytes=a.size_bytes
      WHERE r.organization_id=a.organization_id
        AND r.opportunity_id=a.opportunity_id
        AND r.attachment_id=a.id
        AND r.source_hash=a.checksum_sha256
        AND r.source_size=a.size_bytes
        AND r.verdict='clean'
        AND r.database_published_at>clock_timestamp()-interval '48 hours'
        AND r.database_published_at<=clock_timestamp()
                    AND NOT EXISTS(SELECT 1 FROM romax_scan_private.revocations x WHERE x.receipt_id=r.id)
    )
    THEN 'clean'
    ELSE a.scan_status
  END AS new_scan,
  CASE
    WHEN EXISTS (SELECT 1 FROM romax_scan_private.receipts r
                 WHERE r.source_hash=a.checksum_sha256 AND r.verdict='infected')
    THEN 'blocked'
    WHEN a.availability_status='released_unscanned'
     AND EXISTS (
      SELECT 1
      FROM romax_scan_private.receipts r
      JOIN romax_docs_private.download_attempts da
        ON da.id=r.source_attempt_id
       AND da.organization_id=a.organization_id
       AND da.opportunity_id=a.opportunity_id
       AND da.attachment_id=a.id
       AND da.state='quarantined'
       AND da.checksum_sha256=a.checksum_sha256
       AND da.size_bytes=a.size_bytes
      WHERE r.organization_id=a.organization_id
        AND r.opportunity_id=a.opportunity_id
        AND r.attachment_id=a.id
        AND r.source_hash=a.checksum_sha256
        AND r.source_size=a.size_bytes
        AND r.verdict='clean'
        AND r.database_published_at>clock_timestamp()-interval '48 hours'
        AND r.database_published_at<=clock_timestamp()
                    AND NOT EXISTS(SELECT 1 FROM romax_scan_private.revocations x WHERE x.receipt_id=r.id)
    )
    THEN 'quarantined'
    ELSE a.availability_status
  END AS new_availability
FROM public.romax_opportunity_attachments a
WHERE a.checksum_sha256 IS NOT NULL
  AND (EXISTS (SELECT 1 FROM romax_scan_private.receipts r
               WHERE r.source_hash=a.checksum_sha256 AND r.verdict='infected')
       OR EXISTS (
         SELECT 1
         FROM romax_scan_private.receipts r
         JOIN romax_docs_private.download_attempts da
           ON da.id=r.source_attempt_id
          AND da.organization_id=a.organization_id
          AND da.opportunity_id=a.opportunity_id
          AND da.attachment_id=a.id
          AND da.state='quarantined'
          AND da.checksum_sha256=a.checksum_sha256
          AND da.size_bytes=a.size_bytes
         WHERE r.organization_id=a.organization_id
           AND r.opportunity_id=a.opportunity_id
           AND r.attachment_id=a.id
           AND r.source_hash=a.checksum_sha256
           AND r.source_size=a.size_bytes
           AND r.verdict='clean'
           AND r.database_published_at>clock_timestamp()-interval '48 hours'
           AND r.database_published_at<=clock_timestamp()
                    AND NOT EXISTS(SELECT 1 FROM romax_scan_private.revocations x WHERE x.receipt_id=r.id)
       ));

UPDATE public.romax_opportunity_attachments a
SET scan_status=b.new_scan,
    availability_status=b.new_availability,
    updated_at=clock_timestamp()
FROM romax_scan_status_backfill b
WHERE a.organization_id=b.organization_id
  AND a.opportunity_id=b.opportunity_id
  AND a.id=b.attachment_id
  AND (a.scan_status IS DISTINCT FROM b.new_scan
       OR a.availability_status IS DISTINCT FROM b.new_availability);

INSERT INTO romax_docs_private.attachment_events(
  organization_id,opportunity_id,attachment_id,actor_id,operation,previous_state,next_state,reason_code
)
SELECT b.organization_id,b.opportunity_id,b.attachment_id,NULL,'state_changed',
       format('availability=%s;scan=%s',b.old_availability,b.old_scan),
       format('availability=%s;scan=%s',b.new_availability,b.new_scan),
       CASE WHEN b.new_scan='infected' THEN 'antivirus_infected' ELSE 'antivirus_clean' END
FROM romax_scan_status_backfill b
WHERE b.old_scan IS DISTINCT FROM b.new_scan
   OR b.old_availability IS DISTINCT FROM b.new_availability;
