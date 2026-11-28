-- Audited human review. Existing extraction records remain immutable.
ALTER TABLE romax_extract_private.review_events ADD COLUMN justification text;
ALTER TABLE romax_extract_private.review_events ADD COLUMN request_id uuid;
ALTER TABLE romax_extract_private.review_events ADD CONSTRAINT review_justification_bounds CHECK (justification IS NULL OR char_length(btrim(justification)) BETWEEN 1 AND 2000);
-- The legacy service-only entry point does not require a reason; retire its grants.
REVOKE ALL ON FUNCTION public.romax_extract_review(uuid,uuid,uuid,uuid,integer,integer,uuid,text,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION romax_extract_private.review(uuid,uuid,uuid,uuid,integer,integer,uuid,text,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION romax_extract_private.review_human(p_org uuid,p_op uuid,p_doc uuid,p_generation integer,p_run uuid,p_candidate integer,p_expected integer,p_request uuid,p_decision text,p_correction jsonb,p_reason text,p_partial_ack boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); j romax_extract_private.jobs%ROWTYPE; receipt romax_extract_private.receipts%ROWTYPE; prev romax_extract_private.review_events%ROWTYPE; rev integer; h text; result jsonb;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF p_request IS NULL OR p_doc IS NULL OR p_generation IS NULL OR p_generation<1 OR p_expected IS NULL OR p_expected<0 OR p_partial_ack IS NULL OR p_decision IS NULL OR p_decision NOT IN ('accepted','corrected','rejected')
 OR ((p_decision='corrected') IS DISTINCT FROM (p_correction IS NOT NULL)) OR (p_decision IN ('corrected','rejected') AND (p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 1 AND 2000)) OR (p_reason IS NOT NULL AND char_length(btrim(p_reason)) NOT BETWEEN 1 AND 2000)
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

CREATE FUNCTION romax_extract_private.review_summary(p_org uuid,p_op uuid,p_run uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM romax_extract_private.assert_scope(p_org,p_op,auth.uid(),false);
 IF NOT EXISTS(SELECT 1 FROM romax_extract_private.runs r JOIN romax_extract_private.jobs j ON j.id=r.job_id WHERE r.id=p_run AND j.organization_id=p_org AND j.opportunity_id=p_op) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN (SELECT jsonb_build_object('pending',count(*) FILTER (WHERE decision='pending'),'accepted',count(*) FILTER (WHERE decision='accepted'),'corrected',count(*) FILTER (WHERE decision='corrected'),'rejected',count(*) FILTER (WHERE decision='rejected')) FROM (SELECT coalesce(v.decision,'pending') decision FROM romax_extract_private.candidates c LEFT JOIN LATERAL (SELECT decision FROM romax_extract_private.review_events WHERE run_id=c.run_id AND candidate_ordinal=c.ordinal ORDER BY revision DESC LIMIT 1) v ON true WHERE c.run_id=p_run) s);
END $$;
CREATE FUNCTION romax_extract_private.review_history(p_org uuid,p_op uuid,p_run uuid,p_candidate integer,p_before integer,p_limit integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM romax_extract_private.assert_scope(p_org,p_op,auth.uid(),false);
 IF p_before IS NULL OR p_before<1 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM romax_extract_private.runs r JOIN romax_extract_private.jobs j ON j.id=r.job_id JOIN romax_extract_private.candidates c ON c.run_id=r.id WHERE r.id=p_run AND c.ordinal=p_candidate AND j.organization_id=p_org AND j.opportunity_id=p_op) THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.revision DESC),'[]'::jsonb) FROM (SELECT revision,actor_id,decision,correction,justification,request_id,partial_ack,created_at FROM romax_extract_private.review_events WHERE run_id=p_run AND candidate_ordinal=p_candidate AND revision<p_before ORDER BY revision DESC LIMIT p_limit) t);
END $$;
REVOKE ALL ON FUNCTION romax_extract_private.review_human(uuid,uuid,uuid,integer,uuid,integer,integer,uuid,text,jsonb,text,boolean), romax_extract_private.review_summary(uuid,uuid,uuid), romax_extract_private.review_history(uuid,uuid,uuid,integer,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION romax_extract_private.review_human(uuid,uuid,uuid,integer,uuid,integer,integer,uuid,text,jsonb,text,boolean), romax_extract_private.review_summary(uuid,uuid,uuid), romax_extract_private.review_history(uuid,uuid,uuid,integer,integer,integer) TO authenticated;
CREATE FUNCTION public.romax_extract_review_human(p_org uuid,p_op uuid,p_doc uuid,p_generation integer,p_run uuid,p_candidate integer,p_expected integer,p_request uuid,p_decision text,p_correction jsonb,p_reason text,p_partial_ack boolean) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_extract_private.review_human(p_org,p_op,p_doc,p_generation,p_run,p_candidate,p_expected,p_request,p_decision,p_correction,p_reason,p_partial_ack) $$;
CREATE FUNCTION public.romax_extract_review_summary(p_org uuid,p_op uuid,p_run uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_extract_private.review_summary(p_org,p_op,p_run) $$;
CREATE FUNCTION public.romax_extract_review_history(p_org uuid,p_op uuid,p_run uuid,p_candidate integer,p_before integer,p_limit integer) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_extract_private.review_history(p_org,p_op,p_run,p_candidate,p_before,p_limit) $$;
REVOKE ALL ON FUNCTION public.romax_extract_review_human(uuid,uuid,uuid,integer,uuid,integer,integer,uuid,text,jsonb,text,boolean), public.romax_extract_review_summary(uuid,uuid,uuid), public.romax_extract_review_history(uuid,uuid,uuid,integer,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.romax_extract_review_human(uuid,uuid,uuid,integer,uuid,integer,integer,uuid,text,jsonb,text,boolean), public.romax_extract_review_summary(uuid,uuid,uuid), public.romax_extract_review_history(uuid,uuid,uuid,integer,integer,integer) TO authenticated;
