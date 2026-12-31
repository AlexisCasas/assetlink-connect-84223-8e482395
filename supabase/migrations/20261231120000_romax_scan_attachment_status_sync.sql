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
    ELSE 'clean'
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

CREATE TRIGGER romax_scan_sync_attachment_status
AFTER INSERT ON romax_scan_private.receipts
FOR EACH ROW EXECUTE FUNCTION romax_scan_private.sync_attachment_status();
