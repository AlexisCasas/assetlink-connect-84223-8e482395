-- Repository-only candidate. Not applied to Cloud.
-- What the single scan -> read -> save route needs: the issuer can learn which bytes
-- to scan and withdraw a receipt, the worker can re-check right before it reads and
-- saves, and a detection closes jobs that have not started.

CREATE TABLE romax_scan_private.revocations(
 receipt_id uuid PRIMARY KEY REFERENCES romax_scan_private.receipts(id) ON DELETE RESTRICT,
 reason text NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 3 AND 500),
 revoked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE romax_scan_private.revocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE romax_scan_private.revocations FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE OR TRUNCATE ON romax_scan_private.revocations
FOR EACH STATEMENT EXECUTE FUNCTION romax_docs_private.deny_event_mutation();

CREATE OR REPLACE FUNCTION romax_scan_private.require_clean(j romax_extract_private.jobs) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM romax_scan_private.receipts WHERE source_hash=j.source_hash AND verdict='infected')
 THEN RAISE EXCEPTION 'Source blocked by antivirus' USING ERRCODE='55000'; END IF;
 IF NOT EXISTS(SELECT 1 FROM romax_scan_private.receipts r WHERE verdict='clean'
  AND organization_id=j.organization_id AND opportunity_id=j.opportunity_id AND attachment_id=j.attachment_id
  AND source_attempt_id=j.source_attempt_id AND source_hash=j.source_hash AND source_size=j.source_size
  AND database_published_at>clock_timestamp()-interval '48 hours'
  AND NOT EXISTS(SELECT 1 FROM romax_scan_private.revocations x WHERE x.receipt_id=r.id))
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
 IF EXISTS(SELECT 1 FROM romax_scan_private.revocations x WHERE x.receipt_id=r.id)
 THEN RAISE EXCEPTION 'Scan receipt was revoked' USING ERRCODE='55000'; END IF;
 IF p_verdict='infected' THEN
  WITH closed AS (
   UPDATE romax_extract_private.jobs SET status='failed',error_code='unsafe_structure',finished_at=clock_timestamp()
   WHERE organization_id=p_org AND attachment_id=p_doc AND source_hash=p_hash AND status='queued' RETURNING id)
  INSERT INTO romax_extract_private.runs(job_id,outcome,output_hash,reason)
  SELECT id,'failed',romax_extract_private.digest(jsonb_build_array('failed','unsafe_structure')),'unsafe_structure' FROM closed;
 END IF;
 RETURN jsonb_build_object('receipt_id',r.id,'verdict',r.verdict,'scanned_at',r.scanned_at);
END $$;

CREATE FUNCTION romax_scan_private.revoke_receipt(p_receipt uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(734812946::bigint);
 -- Only clean receipts can be withdrawn: a detection is permanent.
 IF NOT EXISTS(SELECT 1 FROM romax_scan_private.receipts WHERE id=p_receipt AND verdict='clean')
 THEN RAISE EXCEPTION 'Receipt cannot be revoked' USING ERRCODE='22023'; END IF;
 INSERT INTO romax_scan_private.revocations(receipt_id,reason) VALUES(p_receipt,p_reason) ON CONFLICT (receipt_id) DO NOTHING;
 RETURN jsonb_build_object('receipt_id',p_receipt,'revoked',true);
END $$;

CREATE FUNCTION romax_scan_private.source_for_scan(p_org uuid,p_op uuid,p_job uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j romax_extract_private.jobs%ROWTYPE; s jsonb;
BEGIN
 SELECT * INTO j FROM romax_extract_private.jobs WHERE id=p_job AND organization_id=p_org AND opportunity_id=p_op;
 IF NOT FOUND OR j.status NOT IN ('queued','running') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 PERFORM romax_extract_private.assert_scope(p_org,p_op,j.requested_by,true);
 s:=romax_extract_private.assert_source(j);
 RETURN s||jsonb_build_object('parser',j.parser_version);
END $$;

CREATE FUNCTION romax_scan_private.check_job(p_org uuid,p_op uuid,p_job uuid,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j romax_extract_private.jobs%ROWTYPE; published timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(734812946::bigint);
 SELECT * INTO j FROM romax_extract_private.jobs WHERE id=p_job AND organization_id=p_org AND opportunity_id=p_op;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF j.status<>'running' OR p_lease IS NULL OR j.lease_token IS DISTINCT FROM p_lease OR j.lease_until<=clock_timestamp()
 THEN RAISE EXCEPTION 'Stale extraction lease' USING ERRCODE='40001'; END IF;
 PERFORM romax_extract_private.assert_scope(p_org,p_op,j.requested_by,true);
 PERFORM romax_extract_private.assert_source(j);
 PERFORM romax_scan_private.require_clean(j);
 SELECT max(r.database_published_at) INTO published FROM romax_scan_private.receipts r
 WHERE r.verdict='clean' AND r.source_attempt_id=j.source_attempt_id AND r.source_hash=j.source_hash
 AND NOT EXISTS(SELECT 1 FROM romax_scan_private.revocations x WHERE x.receipt_id=r.id);
 RETURN jsonb_build_object('verdict','clean','sha256',j.source_hash,
  'database_published_at',to_char(published AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"'));
END $$;

REVOKE ALL ON FUNCTION romax_scan_private.revoke_receipt(uuid,text),romax_scan_private.source_for_scan(uuid,uuid,uuid),romax_scan_private.check_job(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION romax_scan_private.revoke_receipt(uuid,text),romax_scan_private.source_for_scan(uuid,uuid,uuid) TO romax_scanner;
GRANT USAGE ON SCHEMA romax_scan_private TO service_role;
GRANT EXECUTE ON FUNCTION romax_scan_private.check_job(uuid,uuid,uuid,uuid) TO service_role;

CREATE FUNCTION public.romax_scan_revoke(p_receipt uuid,p_reason text) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_scan_private.revoke_receipt(p_receipt,p_reason) $$;
CREATE FUNCTION public.romax_scan_source(p_org uuid,p_op uuid,p_job uuid) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_scan_private.source_for_scan(p_org,p_op,p_job) $$;
CREATE FUNCTION public.romax_scan_check(p_org uuid,p_op uuid,p_job uuid,p_lease uuid) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_scan_private.check_job(p_org,p_op,p_job,p_lease) $$;
REVOKE ALL ON FUNCTION public.romax_scan_revoke(uuid,text),public.romax_scan_source(uuid,uuid,uuid),public.romax_scan_check(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.romax_scan_revoke(uuid,text),public.romax_scan_source(uuid,uuid,uuid) TO romax_scanner;
GRANT EXECUTE ON FUNCTION public.romax_scan_check(uuid,uuid,uuid,uuid) TO service_role;
