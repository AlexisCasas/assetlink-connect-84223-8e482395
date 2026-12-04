-- 4E.4AB: read-only paginated evidence (including blocks without candidates).
CREATE FUNCTION romax_extract_private.read_evidence(p_org uuid,p_op uuid,p_run uuid,p_after integer,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM romax_extract_private.assert_scope(p_org,p_op,auth.uid(),false);
 IF p_after IS NULL OR p_after NOT BETWEEN 0 AND 1000 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Invalid page' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM romax_extract_private.jobs j JOIN romax_extract_private.runs r ON r.job_id=j.id WHERE r.id=p_run AND j.organization_id=p_org AND j.opportunity_id=p_op AND j.status IN ('succeeded','partial'))
 THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.ordinal),'[]'::jsonb) FROM
 (SELECT e.ordinal,e.location,e.excerpt FROM romax_extract_private.evidence_blocks e WHERE e.run_id=p_run AND e.ordinal>p_after ORDER BY e.ordinal LIMIT p_limit) t);
END $$;
REVOKE ALL ON FUNCTION romax_extract_private.read_evidence(uuid,uuid,uuid,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION romax_extract_private.read_evidence(uuid,uuid,uuid,integer,integer) TO authenticated;
CREATE FUNCTION public.romax_extract_read_evidence(p_org uuid,p_op uuid,p_run uuid,p_after integer,p_limit integer)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_extract_private.read_evidence(p_org,p_op,p_run,p_after,p_limit) $$;
REVOKE ALL ON FUNCTION public.romax_extract_read_evidence(uuid,uuid,uuid,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.romax_extract_read_evidence(uuid,uuid,uuid,integer,integer) TO authenticated;
