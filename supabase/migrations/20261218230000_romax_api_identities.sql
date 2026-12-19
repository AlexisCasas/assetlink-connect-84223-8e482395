-- Repository-only candidate. Not applied to Cloud.
-- The scanner and reading services stop using database logins. A SQL session inherits
-- whatever PUBLIC holds, including objects the project owner cannot revoke (pg_net).
-- They sign in as Auth users instead and reach only the schemas the API exposes.

DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='romax_scan_api') THEN CREATE ROLE romax_scan_api NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='romax_work_api') THEN CREATE ROLE romax_work_api NOLOGIN; END IF;
END $$;
-- The API switches to the role named in the user's token. Only an administrator can set it.
GRANT romax_scan_api,romax_work_api TO authenticator;
GRANT USAGE ON SCHEMA public TO romax_scan_api,romax_work_api;
GRANT USAGE ON SCHEMA romax_scan_private,romax_runtime_private TO romax_scan_api,romax_work_api;
GRANT USAGE ON SCHEMA romax_extract_private TO romax_work_api;

GRANT EXECUTE ON FUNCTION romax_runtime_private.marker(),public.romax_runtime_marker() TO romax_scan_api,romax_work_api;

GRANT EXECUTE ON FUNCTION
 romax_scan_private.source_for_scan(uuid,uuid,uuid)
TO romax_scan_api;

GRANT EXECUTE ON FUNCTION
 romax_extract_private.pending(integer),public.romax_extract_pending(integer),
 romax_extract_private.claim(uuid,uuid,uuid),
 romax_extract_private.finish(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb),
 romax_scan_private.check_job(uuid,uuid,uuid,uuid),
 romax_runtime_private.open_read(uuid,uuid,uuid),
 romax_runtime_private.close_read(uuid),public.romax_read_close(uuid)
TO romax_work_api;

-- PostgREST 14 retries a call that fails with 40001 (or 40P01) without end, and these
-- functions use 40001 to say "busy" or "stale". The services call these wrappers, which
-- report the same refusal with an ordinary error.
CREATE FUNCTION public.romax_svc_source(p_org uuid,p_op uuid,p_job uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 RETURN romax_scan_private.source_for_scan(p_org,p_op,p_job);
EXCEPTION WHEN serialization_failure OR deadlock_detected THEN
 RAISE EXCEPTION '%',SQLERRM USING ERRCODE='P0001';
END $$;
REVOKE ALL ON FUNCTION public.romax_svc_source(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.romax_svc_source(uuid,uuid,uuid) TO romax_scan_api;
-- A receipt is accepted only with the signature of the scanner's own secret. An Auth
-- administrator (the service key) can create or impersonate a romax_scan_api user, but
-- cannot read this table through the API. Loaded by hand for each environment; with no
-- row, no receipt is accepted.
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE TABLE romax_scan_private.signing_keys(
 secret bytea PRIMARY KEY CHECK(octet_length(secret)=32),
 added_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE romax_scan_private.signing_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE romax_scan_private.signing_keys FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.romax_svc_record(p_org uuid,p_op uuid,p_doc uuid,p_hash text,p_size bigint,p_verdict text,p_engine text,p_database text,p_database_published text,p_signature text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF num_nulls(p_org,p_op,p_doc,p_hash,p_size,p_verdict,p_engine,p_database,p_database_published,p_signature)>0
  OR NOT EXISTS(SELECT 1 FROM romax_scan_private.signing_keys k WHERE p_signature=encode(extensions.hmac(
   convert_to(concat_ws(E'\n',p_org,p_op,p_doc,p_hash,p_size,p_verdict,p_engine,p_database,p_database_published),'UTF8'),
   k.secret,'sha256'),'hex'))
 THEN RAISE EXCEPTION 'Scan receipt signature is not valid' USING ERRCODE='42501'; END IF;
 RETURN romax_scan_private.record(p_org,p_op,p_doc,p_hash,p_size,p_verdict,p_engine,p_database,p_database_published::timestamptz);
EXCEPTION WHEN serialization_failure OR deadlock_detected THEN
 RAISE EXCEPTION '%',SQLERRM USING ERRCODE='P0001';
END $$;
REVOKE ALL ON FUNCTION public.romax_svc_record(uuid,uuid,uuid,text,bigint,text,text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.romax_svc_record(uuid,uuid,uuid,text,bigint,text,text,text,text,text) TO romax_scan_api;
CREATE FUNCTION public.romax_svc_claim(p_org uuid,p_op uuid,p_job uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 RETURN romax_extract_private.claim(p_org,p_op,p_job);
EXCEPTION WHEN serialization_failure OR deadlock_detected THEN
 RAISE EXCEPTION '%',SQLERRM USING ERRCODE='P0001';
END $$;
REVOKE ALL ON FUNCTION public.romax_svc_claim(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.romax_svc_claim(uuid,uuid,uuid) TO romax_work_api;
CREATE FUNCTION public.romax_svc_finish(p_org uuid,p_op uuid,p_job uuid,p_lease uuid,p_source_hash text,p_status text,p_reason text,p_evidence jsonb,p_candidates jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 RETURN romax_extract_private.finish(p_org,p_op,p_job,p_lease,p_source_hash,p_status,p_reason,p_evidence,p_candidates);
EXCEPTION WHEN serialization_failure OR deadlock_detected THEN
 RAISE EXCEPTION '%',SQLERRM USING ERRCODE='P0001';
END $$;
REVOKE ALL ON FUNCTION public.romax_svc_finish(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.romax_svc_finish(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb) TO romax_work_api;
CREATE FUNCTION public.romax_svc_check(p_org uuid,p_op uuid,p_job uuid,p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 RETURN romax_scan_private.check_job(p_org,p_op,p_job,p_lease);
EXCEPTION WHEN serialization_failure OR deadlock_detected THEN
 RAISE EXCEPTION '%',SQLERRM USING ERRCODE='P0001';
END $$;
REVOKE ALL ON FUNCTION public.romax_svc_check(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.romax_svc_check(uuid,uuid,uuid,uuid) TO romax_work_api;
CREATE FUNCTION public.romax_svc_read_open(p_org uuid,p_op uuid,p_job uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 RETURN romax_runtime_private.open_read(p_org,p_op,p_job);
EXCEPTION WHEN serialization_failure OR deadlock_detected THEN
 RAISE EXCEPTION '%',SQLERRM USING ERRCODE='P0001';
END $$;
REVOKE ALL ON FUNCTION public.romax_svc_read_open(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.romax_svc_read_open(uuid,uuid,uuid) TO romax_work_api;
