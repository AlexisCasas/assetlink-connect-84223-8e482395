-- Repository-only candidate. Not applied to Cloud.
-- The reading process stops using the service key. It signs in as an Auth user whose
-- database role can only download the one file it has been let into, for a short time.

DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='romax_reader') THEN
  CREATE ROLE romax_reader NOLOGIN;
 END IF;
END $$;
-- Storage switches to the role named in the user's token. It is deliberately NOT a member
-- of anon or authenticated, so it gets none of their policies or grants.
GRANT romax_reader TO authenticator;
GRANT USAGE ON SCHEMA storage TO romax_reader;
GRANT SELECT ON storage.objects,storage.buckets TO romax_reader;

-- Short permission to fetch the file of a waiting job, needed to have it scanned before
-- the job can be claimed. Once claimed, the lease itself is the permission.
CREATE TABLE romax_runtime_private.read_grants(
 job_id uuid PRIMARY KEY REFERENCES romax_extract_private.jobs(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL,
 opened integer NOT NULL DEFAULT 1
);
ALTER TABLE romax_runtime_private.read_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE romax_runtime_private.read_grants FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION romax_runtime_private.open_read(p_org uuid,p_op uuid,p_job uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j romax_extract_private.jobs%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(734812946::bigint);
 SELECT * INTO j FROM romax_extract_private.jobs WHERE id=p_job AND organization_id=p_org AND opportunity_id=p_op;
 IF NOT FOUND OR j.status NOT IN ('queued','running')
  OR NOT EXISTS(SELECT 1 FROM romax_extract_private.reading_switch s WHERE s.organization_id=p_org AND s.enabled)
 THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 PERFORM romax_extract_private.assert_scope(p_org,p_op,j.requested_by,true);
 PERFORM romax_extract_private.assert_source(j);
 IF j.status='running' AND j.lease_until>clock_timestamp() THEN RETURN jsonb_build_object('status','leased'); END IF;
 -- At most two waiting files open at once, the same as the number of running jobs.
 IF (SELECT count(*) FROM romax_runtime_private.read_grants g JOIN romax_extract_private.jobs o ON o.id=g.job_id
     WHERE g.job_id<>p_job AND g.expires_at>clock_timestamp() AND o.status='queued')>=2
 THEN RAISE EXCEPTION 'Worker concurrency limit' USING ERRCODE='40001'; END IF;
 INSERT INTO romax_runtime_private.read_grants AS g(job_id,expires_at)
 VALUES(p_job,clock_timestamp()+interval '60 seconds')
 ON CONFLICT(job_id) DO UPDATE SET expires_at=excluded.expires_at,opened=g.opened+1;
 RETURN jsonb_build_object('status','open');
END $$;

CREATE FUNCTION romax_runtime_private.close_read(p_job uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 UPDATE romax_runtime_private.read_grants SET expires_at=clock_timestamp() WHERE job_id=p_job;
 SELECT jsonb_build_object('status','closed')
$$;

CREATE FUNCTION romax_runtime_private.may_read(p_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM romax_docs_private.download_attempts d
  JOIN romax_extract_private.jobs j ON j.source_attempt_id=d.id
  JOIN romax_extract_private.reading_switch s ON s.organization_id=j.organization_id AND s.enabled
  LEFT JOIN romax_runtime_private.read_grants g ON g.job_id=j.id
  WHERE d.object_path=p_name AND d.state='quarantined'
   AND ((j.status='running' AND j.lease_until>clock_timestamp())
     OR (j.status IN ('queued','running') AND g.expires_at>clock_timestamp())))
$$;

CREATE FUNCTION public.romax_read_open(p_org uuid,p_op uuid,p_job uuid) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_runtime_private.open_read(p_org,p_op,p_job) $$;
CREATE FUNCTION public.romax_read_close(p_job uuid) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_runtime_private.close_read(p_job) $$;

REVOKE ALL ON FUNCTION romax_runtime_private.open_read(uuid,uuid,uuid),romax_runtime_private.close_read(uuid),
 romax_runtime_private.may_read(text),public.romax_read_open(uuid,uuid,uuid),public.romax_read_close(uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION romax_runtime_private.open_read(uuid,uuid,uuid),romax_runtime_private.close_read(uuid),
 public.romax_read_open(uuid,uuid,uuid),public.romax_read_close(uuid) TO romax_worker;
GRANT USAGE ON SCHEMA romax_runtime_private TO romax_reader;
GRANT EXECUTE ON FUNCTION romax_runtime_private.may_read(text) TO romax_reader;

CREATE POLICY romax_reader_one_file ON storage.objects FOR SELECT TO romax_reader
 USING(bucket_id='romax-request-attachments' AND romax_runtime_private.may_read(name));
CREATE POLICY romax_reader_bucket ON storage.buckets FOR SELECT TO romax_reader
 USING(id='romax-request-attachments');
