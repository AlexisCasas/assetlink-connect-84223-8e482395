-- Preserve existing function signature, grants, audit records and scope checks.
CREATE OR REPLACE FUNCTION romax_extract_private.review_human(p_org uuid,p_op uuid,p_doc uuid,p_generation integer,p_run uuid,p_candidate integer,p_expected integer,p_request uuid,p_decision text,p_correction jsonb,p_reason text,p_partial_ack boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); j romax_extract_private.jobs%ROWTYPE; receipt romax_extract_private.receipts%ROWTYPE; prev romax_extract_private.review_events%ROWTYPE; rev integer; h text; result jsonb;
BEGIN
 p_reason:=nullif(btrim(p_reason),'');
 IF actor IS NULL THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR p_doc IS NULL OR p_generation IS NULL OR p_generation<1 OR p_expected IS NULL OR p_expected<0 OR p_partial_ack IS NULL OR p_decision IS NULL OR p_decision NOT IN ('accepted','corrected','rejected')
 OR ((p_decision='corrected') IS DISTINCT FROM (p_correction IS NOT NULL)) OR (p_reason IS NOT NULL AND char_length(btrim(p_reason)) NOT BETWEEN 1 AND 2000)
 THEN RAISE EXCEPTION 'Invalid review' USING ERRCODE='22023'; END IF;
 IF p_correction IS NOT NULL THEN PERFORM romax_extract_private.validate_proposal(p_correction); END IF;
 PERFORM pg_advisory_xact_lock(734812946::bigint);
 PERFORM romax_extract_private.assert_scope(p_org,p_op,actor,false);
 SELECT x.* INTO j FROM romax_extract_private.jobs x JOIN romax_extract_private.runs y ON y.job_id=x.id WHERE y.id=p_run AND x.organization_id=p_org AND x.opportunity_id=p_op AND x.attachment_id=p_doc AND x.generation=p_generation;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF j.status NOT IN ('succeeded','partial') OR (j.status='partial' AND NOT p_partial_ack) THEN RAISE EXCEPTION 'Review not eligible' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM romax_extract_private.candidates WHERE run_id=p_run AND ordinal=p_candidate;
 IF NOT FOUND THEN RAISE EXCEPTION 'Candidate unavailable' USING ERRCODE='22023'; END IF;
 h:=romax_extract_private.digest(jsonb_build_array('review_human',p_op,p_doc,p_generation,p_run,p_candidate,p_expected,p_decision,p_correction,p_reason,p_partial_ack));
 SELECT * INTO receipt FROM romax_extract_private.receipts WHERE organization_id=p_org AND actor_id=actor AND request_id=p_request;
 IF FOUND THEN
  IF receipt.operation<>'review' OR receipt.payload_hash<>h THEN RAISE EXCEPTION 'Request identity conflict' USING ERRCODE='22023'; END IF;
  RETURN receipt.response;
 END IF;
 SELECT * INTO prev FROM romax_extract_private.review_events WHERE run_id=p_run AND candidate_ordinal=p_candidate ORDER BY revision DESC LIMIT 1;
 rev:=coalesce(prev.revision,0);
 IF rev<>p_expected THEN RAISE EXCEPTION 'Review version conflict' USING ERRCODE='40001'; END IF;
 IF rev>0 AND prev.decision=p_decision AND prev.correction IS NOT DISTINCT FROM p_correction AND prev.justification IS NOT DISTINCT FROM p_reason AND prev.partial_ack=p_partial_ack THEN
  result:=jsonb_build_object('revision',rev,'unchanged',true);
 ELSE
  INSERT INTO romax_extract_private.review_events(run_id,candidate_ordinal,revision,actor_id,decision,correction,partial_ack,justification,request_id) VALUES(p_run,p_candidate,rev+1,actor,p_decision,p_correction,p_partial_ack,p_reason,p_request);
  result:=jsonb_build_object('revision',rev+1,'unchanged',false);
 END IF;
 INSERT INTO romax_extract_private.receipts(organization_id,opportunity_id,actor_id,request_id,operation,payload_hash,response) VALUES(p_org,p_op,actor,p_request,'review',h,result);
 RETURN result;
END $$;

