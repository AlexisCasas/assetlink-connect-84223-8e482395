-- Server-side fail-closed entry point. It creates no jobs and reads no file bytes.
-- Enablement requires a separately reviewed migration after a trusted scanner,
-- isolated worker, tenant allowlist, source binding and recovery are operational.
CREATE FUNCTION romax_extract_private.real_pilot_start(p_org uuid,p_op uuid,p_doc uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 PERFORM romax_extract_private.assert_scope(p_org,p_op,auth.uid(),true);
 PERFORM 1 FROM public.romax_opportunity_attachments WHERE organization_id=p_org AND opportunity_id=p_op AND id=p_doc;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RAISE EXCEPTION 'Real document pilot unavailable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION romax_extract_private.real_pilot_start(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION romax_extract_private.real_pilot_start(uuid,uuid,uuid) TO authenticated;
CREATE FUNCTION public.romax_extract_real_pilot_start(p_org uuid,p_op uuid,p_doc uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT romax_extract_private.real_pilot_start(p_org,p_op,p_doc)
$$;
REVOKE ALL ON FUNCTION public.romax_extract_real_pilot_start(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.romax_extract_real_pilot_start(uuid,uuid,uuid) TO authenticated;
