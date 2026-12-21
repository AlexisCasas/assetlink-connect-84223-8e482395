-- Manual rollback of 20261218180000_romax_scan_receipts.
-- Run as the project owner, only after deciding to, and after the rollbacks of every later attachment migration.
-- Removes the scan receipts and, with them, the rule that a file needs a clean receipt to be claimed or saved.
-- After this the extraction queue accepts jobs without any antivirus check: run it only with reading switched off
-- and the services stopped. REFUSES to run while any receipt exists, because receipts (including permanent
-- detections that block a file) are append-only and cannot be rebuilt. To accept that loss on purpose:
-- SET romax.allow_receipt_loss='yes' in the same session first.
BEGIN;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM romax_scan_private.receipts) AND coalesce(current_setting('romax.allow_receipt_loss',true),'')<>'yes'
 THEN RAISE EXCEPTION 'Scan receipts exist; they cannot be rebuilt' USING ERRCODE='55000'; END IF;
END $$;
DROP TRIGGER IF EXISTS require_scan_on_claim ON romax_extract_private.jobs;
DROP TRIGGER IF EXISTS require_scan_on_publish ON romax_extract_private.runs;
DROP FUNCTION IF EXISTS romax_scan_private.gate_claim();
DROP FUNCTION IF EXISTS romax_scan_private.gate_publish();
DROP FUNCTION IF EXISTS romax_scan_private.require_clean(romax_extract_private.jobs);
DROP FUNCTION IF EXISTS public.romax_scan_record(uuid,uuid,uuid,text,bigint,text,text,text,timestamptz);
DROP FUNCTION IF EXISTS romax_scan_private.record(uuid,uuid,uuid,text,bigint,text,text,text,timestamptz);
DROP TABLE IF EXISTS romax_scan_private.receipts;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='romax_scanner') THEN
  -- The creator of a role may administer it but does not inherit its privileges until it grants itself membership.
  GRANT romax_scanner TO CURRENT_USER;
  DROP OWNED BY romax_scanner;
  DROP ROLE romax_scanner;
 END IF;
END $$;
DROP SCHEMA romax_scan_private;
COMMIT;
