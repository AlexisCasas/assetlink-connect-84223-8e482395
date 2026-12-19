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
 romax_scan_private.source_for_scan(uuid,uuid,uuid),public.romax_scan_source(uuid,uuid,uuid),
 romax_scan_private.record(uuid,uuid,uuid,text,bigint,text,text,text,timestamptz),
 public.romax_scan_record(uuid,uuid,uuid,text,bigint,text,text,text,timestamptz)
TO romax_scan_api;

GRANT EXECUTE ON FUNCTION
 romax_extract_private.pending(integer),public.romax_extract_pending(integer),
 romax_extract_private.claim(uuid,uuid,uuid),public.romax_extract_claim(uuid,uuid,uuid),
 romax_extract_private.finish(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb),
 public.romax_extract_finish(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb),
 romax_scan_private.check_job(uuid,uuid,uuid,uuid),public.romax_scan_check(uuid,uuid,uuid,uuid),
 romax_runtime_private.open_read(uuid,uuid,uuid),public.romax_read_open(uuid,uuid,uuid),
 romax_runtime_private.close_read(uuid),public.romax_read_close(uuid)
TO romax_work_api;
