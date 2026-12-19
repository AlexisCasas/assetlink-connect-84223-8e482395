-- Repository-only candidate. Not applied to Cloud.
-- A database identity for the reading process with only what one job needs, a list of
-- waiting jobs for it, and a marker that only a test database carries.

DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='romax_worker') THEN
  CREATE ROLE romax_worker NOLOGIN NOINHERIT;
 END IF;
END $$;

-- No migration ever inserts here. Whoever installs a test database adds its own reference;
-- production has no row, so the processes refuse to work against it.
CREATE SCHEMA romax_runtime_private;
REVOKE ALL ON SCHEMA romax_runtime_private FROM PUBLIC,anon,authenticated,service_role;
CREATE TABLE romax_runtime_private.test_marker(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 project_ref text NOT NULL CHECK(project_ref ~ '^([a-z]{20}|local)$')
);
ALTER TABLE romax_runtime_private.test_marker ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE romax_runtime_private.test_marker FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION romax_runtime_private.marker() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT project_ref FROM romax_runtime_private.test_marker $$;
CREATE FUNCTION public.romax_runtime_marker() RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT romax_runtime_private.marker() $$;

-- Identifiers only, and only for organizations whose reading switch is on.
CREATE FUNCTION romax_extract_private.pending(p_limit integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('org',x.organization_id,'op',x.opportunity_id,'doc',x.attachment_id,'job',x.id) ORDER BY x.created_at,x.id),'[]'::jsonb)
 FROM (SELECT j.organization_id,j.opportunity_id,j.attachment_id,j.id,j.created_at
  FROM romax_extract_private.jobs j
  JOIN romax_extract_private.reading_switch s ON s.organization_id=j.organization_id AND s.enabled
  WHERE j.status='queued' OR (j.status='running' AND j.lease_until<=clock_timestamp())
  ORDER BY j.created_at,j.id LIMIT least(greatest(coalesce(p_limit,1),1),100)) x
$$;
CREATE FUNCTION public.romax_extract_pending(p_limit integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT romax_extract_private.pending(p_limit) $$;

REVOKE ALL ON FUNCTION romax_runtime_private.marker(),public.romax_runtime_marker(),
 romax_extract_private.pending(integer),public.romax_extract_pending(integer) FROM PUBLIC,anon,authenticated,service_role;

GRANT USAGE ON SCHEMA romax_runtime_private TO romax_worker,romax_scanner;
GRANT EXECUTE ON FUNCTION romax_runtime_private.marker(),public.romax_runtime_marker() TO romax_worker,romax_scanner;

GRANT USAGE ON SCHEMA romax_extract_private,romax_scan_private TO romax_worker;
GRANT EXECUTE ON FUNCTION
 romax_extract_private.pending(integer),public.romax_extract_pending(integer),
 romax_extract_private.claim(uuid,uuid,uuid),public.romax_extract_claim(uuid,uuid,uuid),
 romax_extract_private.finish(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb),
 public.romax_extract_finish(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb),
 romax_scan_private.check_job(uuid,uuid,uuid,uuid),public.romax_scan_check(uuid,uuid,uuid,uuid)
TO romax_worker;
