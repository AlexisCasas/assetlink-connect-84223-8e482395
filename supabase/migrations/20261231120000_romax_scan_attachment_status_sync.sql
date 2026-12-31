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


-- Once the UI state is clean, extraction still accepts the source only when the exact
-- quarantine attempt has a current clean receipt. This preserves the byte/attempt gate.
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

  IF d.scan_status='clean' AND (
       NOT EXISTS(SELECT 1 FROM romax_scan_private.receipts r
                  WHERE r.organization_id=p_org AND r.opportunity_id=p_op AND r.attachment_id=p_doc
                    AND r.source_attempt_id=a.id AND r.source_hash=d.checksum_sha256
                    AND r.source_size=d.size_bytes AND r.verdict='clean'
                    AND r.database_published_at>clock_timestamp()-interval '48 hours'
                    AND NOT EXISTS(SELECT 1 FROM romax_scan_private.revocations x WHERE x.receipt_id=r.id))
       OR EXISTS(SELECT 1 FROM romax_scan_private.receipts r
                 WHERE r.source_hash=d.checksum_sha256 AND r.verdict='infected')
  )
  THEN RAISE EXCEPTION 'Current exact scan receipt required' USING ERRCODE='55000'; END IF;

  RETURN jsonb_build_object('attempt',a.id,'hash',d.checksum_sha256,'size',d.size_bytes,
                            'mime',d.mime_type,'path',a.object_path);
END $source_fn$;

CREATE TRIGGER romax_scan_sync_attachment_status
AFTER INSERT ON romax_scan_private.receipts
FOR EACH ROW EXECUTE FUNCTION romax_scan_private.sync_attachment_status();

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
