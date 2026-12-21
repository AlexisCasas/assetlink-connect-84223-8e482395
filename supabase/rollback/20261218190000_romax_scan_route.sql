-- Manual rollback of 20261218190000_romax_scan_route.
-- Run as the project owner, only after deciding to, and after the rollbacks of every later attachment migration.
-- Removes revocations and the route functions, and puts back the first versions of record() and require_clean().
-- REFUSES to run while any receipt has been revoked: dropping the revocations would make those receipts valid again.
-- To accept that on purpose: SET romax.allow_receipt_loss='yes' in the same session first.
BEGIN;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM romax_scan_private.revocations) AND coalesce(current_setting('romax.allow_receipt_loss',true),'')<>'yes'
 THEN RAISE EXCEPTION 'Revoked receipts exist; rolling back would make them valid again' USING ERRCODE='55000'; END IF;
END $$;
DROP FUNCTION IF EXISTS public.romax_scan_revoke(uuid,text);
DROP FUNCTION IF EXISTS public.romax_scan_source(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.romax_scan_check(uuid,uuid,uuid,uuid);
DROP FUNCTION IF EXISTS romax_scan_private.revoke_receipt(uuid,text);
DROP FUNCTION IF EXISTS romax_scan_private.source_for_scan(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS romax_scan_private.check_job(uuid,uuid,uuid,uuid);
DROP TABLE IF EXISTS romax_scan_private.revocations;
REVOKE USAGE ON SCHEMA romax_scan_private FROM service_role;
CREATE OR REPLACE FUNCTION romax_scan_private.require_clean(j romax_extract_private.jobs) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM romax_scan_private.receipts WHERE source_hash=j.source_hash AND verdict='infected')
 THEN RAISE EXCEPTION 'Source blocked by antivirus' USING ERRCODE='55000'; END IF;
 IF NOT EXISTS(SELECT 1 FROM romax_scan_private.receipts WHERE verdict='clean'
  AND organization_id=j.organization_id AND opportunity_id=j.opportunity_id AND attachment_id=j.attachment_id
  AND source_attempt_id=j.source_attempt_id AND source_hash=j.source_hash AND source_size=j.source_size
  AND database_published_at>clock_timestamp()-interval '48 hours')
 THEN RAISE EXCEPTION 'Current scan receipt required' USING ERRCODE='55000'; END IF;
END $$;
CREATE OR REPLACE FUNCTION romax_scan_private.record(p_org uuid,p_op uuid,p_doc uuid,p_hash text,p_size bigint,p_verdict text,p_engine text,p_database text,p_database_published timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s jsonb; r romax_scan_private.receipts%ROWTYPE;
BEGIN
 IF p_hash IS NULL OR p_size IS NULL OR p_verdict IS NULL OR p_verdict NOT IN ('clean','infected')
  OR p_engine IS NULL OR p_database IS NULL OR p_database_published IS NULL
 THEN RAISE EXCEPTION 'Invalid scan receipt' USING ERRCODE='22023'; END IF;
 -- Same lock as the extraction queue: a detection cannot race a claim or a publication.
 PERFORM pg_advisory_xact_lock(734812946::bigint);
 s:=romax_extract_private.source(p_org,p_op,p_doc);
 IF s->>'hash'<>p_hash OR (s->>'size')::bigint<>p_size
 THEN RAISE EXCEPTION 'Scanned bytes do not match the source' USING ERRCODE='40001'; END IF;
 -- A clean verdict from old signatures is worthless; a detection is always kept.
 IF p_database_published>clock_timestamp()+interval '5 minutes'
  OR (p_verdict='clean' AND p_database_published<=clock_timestamp()-interval '48 hours')
 THEN RAISE EXCEPTION 'Antivirus signatures are not current' USING ERRCODE='22023'; END IF;
 INSERT INTO romax_scan_private.receipts(organization_id,opportunity_id,attachment_id,source_attempt_id,source_hash,source_size,verdict,engine_version,database_version,database_published_at)
 VALUES(p_org,p_op,p_doc,(s->>'attempt')::uuid,p_hash,p_size,p_verdict,p_engine,p_database,p_database_published)
 ON CONFLICT (source_attempt_id,verdict,database_version) DO NOTHING;
 SELECT * INTO r FROM romax_scan_private.receipts
 WHERE source_attempt_id=(s->>'attempt')::uuid AND verdict=p_verdict AND database_version=p_database;
 RETURN jsonb_build_object('receipt_id',r.id,'verdict',r.verdict,'scanned_at',r.scanned_at);
END $$;
COMMIT;
