-- Server-side fail-closed entry point. It creates no jobs and reads no file bytes.
-- Enablement requires a separately reviewed migration after a trusted scanner,
-- isolated worker, source binding and recovery are operational.
CREATE TABLE romax_extract_private.real_pilot_allowlist (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 user_id uuid NOT NULL REFERENCES auth.users(id),
 enabled boolean NOT NULL DEFAULT false,
 expires_at timestamptz NOT NULL,
 PRIMARY KEY (organization_id,user_id)
);
ALTER TABLE romax_extract_private.real_pilot_allowlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON romax_extract_private.real_pilot_allowlist FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION romax_extract_private.real_pilot_start(p_org uuid,p_op uuid,p_doc uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 PERFORM romax_extract_private.assert_scope(p_org,p_op,auth.uid(),true);
 PERFORM 1 FROM romax_extract_private.real_pilot_allowlist WHERE organization_id=p_org AND user_id=auth.uid() AND enabled AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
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
