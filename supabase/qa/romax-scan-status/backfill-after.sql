DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.romax_opportunity_attachments WHERE id='e5ca0000-0000-4000-8000-000000001010' AND scan_status='clean' AND availability_status='quarantined') THEN
  RAISE EXCEPTION 'backfill failed: current exact clean receipt did not mark the attachment clean in quarantine';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.romax_opportunity_attachments WHERE id='e5ca0000-0000-4000-8000-000000001011' AND scan_status='infected' AND availability_status='blocked') THEN
  RAISE EXCEPTION 'backfill failed: infected receipt did not block the attachment';
 END IF;
 IF EXISTS(SELECT 1 FROM public.romax_opportunity_attachments WHERE id IN ('e5ca0000-0000-4000-8000-000000001012','e5ca0000-0000-4000-8000-000000001013') AND (scan_status<>'pending' OR availability_status<>'released_unscanned')) THEN
  RAISE EXCEPTION 'backfill failed: expired or revoked clean receipt changed attachment state';
 END IF;
 IF (SELECT count(*) FROM romax_docs_private.attachment_events
     WHERE attachment_id IN ('e5ca0000-0000-4000-8000-000000001010','e5ca0000-0000-4000-8000-000000001011')
       AND reason_code IN ('antivirus_clean','antivirus_infected')) <> 2 THEN
  RAISE EXCEPTION 'backfill failed: expected audit events for current clean and infected receipts';
 END IF;
END $$;
