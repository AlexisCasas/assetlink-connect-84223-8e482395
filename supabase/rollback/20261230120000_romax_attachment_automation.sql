-- Undoes 20261230120000. Jobs, readings, scan receipts and quarantined files are kept.
-- Refuses to drop the record of who turned reading on and which files were admitted, unless accepted:
--   SET romax.allow_automation_loss='yes';
BEGIN;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM romax_automation_private.policy_events)
  AND current_setting('romax.allow_automation_loss',true) IS DISTINCT FROM 'yes'
 THEN RAISE EXCEPTION 'Automation history exists. Export it, then set romax.allow_automation_loss'; END IF;
END $$;

-- Everything the policies switched on goes off first.
UPDATE romax_extract_private.reading_switch SET enabled=false
WHERE organization_id IN (SELECT organization_id FROM romax_automation_private.policies);

CREATE OR REPLACE FUNCTION romax_extract_private.require_authorization(p_org uuid,p_doc uuid,p_hash text,p_new boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a romax_extract_private.document_authorizations%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM romax_extract_private.document_gate) THEN RETURN; END IF;
 SELECT * INTO a FROM romax_extract_private.document_authorizations
 WHERE organization_id=p_org AND attachment_id=p_doc AND source_hash=p_hash
  AND revoked_at IS NULL AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'Reading not authorized for this document' USING ERRCODE='55000'; END IF;
 -- A new request spends one of the allowed readings; claiming or publishing a queued one does not.
 IF p_new AND (SELECT count(*) FROM romax_extract_private.jobs WHERE attachment_id=p_doc AND organization_id=p_org AND created_at>=a.created_at)>=a.max_reads
 THEN RAISE EXCEPTION 'Authorized readings used up' USING ERRCODE='55000'; END IF;
END $$;

CREATE OR REPLACE FUNCTION romax_scan_private.source_for_scan(p_org uuid,p_op uuid,p_job uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j romax_extract_private.jobs%ROWTYPE; s jsonb;
BEGIN
 SELECT * INTO j FROM romax_extract_private.jobs WHERE id=p_job AND organization_id=p_org AND opportunity_id=p_op;
 IF NOT FOUND OR j.status NOT IN ('queued','running') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 PERFORM romax_extract_private.assert_scope(p_org,p_op,j.requested_by,true);
 s:=romax_extract_private.assert_source(j);
 RETURN s||jsonb_build_object('parser',j.parser_version);
END $$;

CREATE OR REPLACE FUNCTION romax_extract_private.stop_reading(p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE revoked integer; switched integer;
BEGIN
 IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 UPDATE romax_extract_private.document_authorizations SET revoked_at=clock_timestamp(),revoked_reason=btrim(p_reason) WHERE revoked_at IS NULL;
 GET DIAGNOSTICS revoked=ROW_COUNT;
 UPDATE romax_extract_private.reading_switch SET enabled=false WHERE enabled;
 GET DIAGNOSTICS switched=ROW_COUNT;
 RETURN jsonb_build_object('authorizations_revoked',revoked,'switches_turned_off',switched);
END $$;

DROP FUNCTION public.romax_runtime_permanent_marker(),public.romax_automation_set(uuid,boolean),
 public.romax_automation_admit(uuid,uuid,uuid,text),public.romax_automation_status(uuid,uuid),public.romax_svc_sweep(),
 public.romax_automation_heartbeat(text,jsonb),public.romax_automation_mail_targets(uuid,integer),
 public.romax_automation_candidates(uuid,uuid);
DROP FUNCTION romax_runtime_private.permanent();
DROP TABLE romax_runtime_private.permanent_marker;
DROP SCHEMA romax_automation_private CASCADE;
COMMIT;
