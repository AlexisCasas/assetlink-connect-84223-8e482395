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

-- A retry receipt is appended in the same transaction as requeueing. This
-- keeps a lost response replayable even after another worker has claimed the job.
CREATE TABLE romax_extract_private.retry_receipts (
 job_id uuid NOT NULL REFERENCES romax_extract_private.jobs(id) ON DELETE RESTRICT,
 lease_token uuid NOT NULL,
 payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
 response jsonb NOT NULL CHECK (response = '{"status":"queued"}'::jsonb),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(job_id,lease_token)
);
ALTER TABLE romax_extract_private.retry_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON romax_extract_private.retry_receipts FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER retry_receipts_immutable BEFORE UPDATE OR DELETE ON romax_extract_private.retry_receipts FOR EACH ROW EXECUTE FUNCTION romax_docs_private.deny_event_mutation();
CREATE TRIGGER retry_receipts_no_truncate BEFORE TRUNCATE ON romax_extract_private.retry_receipts FOR EACH STATEMENT EXECUTE FUNCTION romax_docs_private.deny_event_mutation();

CREATE OR REPLACE FUNCTION romax_extract_private.finish(p_org uuid,p_op uuid,p_job uuid,p_lease uuid,p_source_hash text,p_status text,p_reason text,p_evidence jsonb,p_candidates jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j romax_extract_private.jobs%ROWTYPE; r romax_extract_private.runs%ROWTYPE; replay romax_extract_private.retry_receipts%ROWTYPE; h text; e jsonb; c jsonb; loc jsonb; n integer; k integer; total integer;
BEGIN
 IF p_lease IS NULL OR p_source_hash IS NULL OR p_status IS NULL OR p_status NOT IN ('succeeded','partial','unsupported','failed','retry')
 OR (p_status='succeeded' AND p_reason IS NOT NULL) OR (p_status<>'succeeded' AND (p_reason IS NULL OR p_reason NOT IN ('limit','no_text','unsupported_format','unsafe_structure','encrypted','timeout','worker_error','source_changed')))
 OR jsonb_typeof(p_evidence) IS DISTINCT FROM 'array' OR jsonb_typeof(p_candidates) IS DISTINCT FROM 'array'
 OR octet_length(p_evidence::text)+octet_length(p_candidates::text)>2097152
 THEN RAISE EXCEPTION 'Invalid extraction result' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_evidence)>1000 OR jsonb_array_length(p_candidates)>500
 OR (p_status NOT IN ('succeeded','partial') AND (p_evidence<>'[]'::jsonb OR p_candidates<>'[]'::jsonb))
 OR (p_status='succeeded' AND jsonb_array_length(p_evidence)=0)
 OR (p_status='retry' AND p_reason NOT IN ('timeout','worker_error'))
 THEN RAISE EXCEPTION 'Invalid extraction result' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(734812946::bigint);
 SELECT * INTO j FROM romax_extract_private.jobs WHERE id=p_job AND organization_id=p_org AND opportunity_id=p_op FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 PERFORM romax_extract_private.assert_scope(p_org,p_op,j.requested_by,true);
 PERFORM romax_extract_private.assert_source(j);
 IF p_source_hash<>j.source_hash THEN RAISE EXCEPTION 'Source hash mismatch' USING ERRCODE='40001'; END IF;
 h:=romax_extract_private.digest(jsonb_build_array(p_status,p_reason,p_evidence,p_candidates));
 SELECT * INTO replay FROM romax_extract_private.retry_receipts WHERE job_id=j.id AND lease_token=p_lease;
 IF FOUND THEN
  IF replay.payload_hash<>h THEN RAISE EXCEPTION 'Retry identity conflict' USING ERRCODE='40001'; END IF;
  RETURN replay.response || jsonb_build_object('unchanged',true);
 END IF;
 SELECT * INTO r FROM romax_extract_private.runs WHERE job_id=j.id;
 IF FOUND AND r.completion_token=p_lease AND r.output_hash=h THEN RETURN jsonb_build_object('run_id',r.id,'status',r.outcome,'unchanged',true); END IF;
 IF j.status<>'running' OR j.lease_token IS DISTINCT FROM p_lease OR j.lease_until<=clock_timestamp()
 THEN RAISE EXCEPTION 'Stale extraction lease' USING ERRCODE='40001'; END IF;
 IF p_status='retry' AND j.attempts<3 THEN
  INSERT INTO romax_extract_private.retry_receipts(job_id,lease_token,payload_hash,response) VALUES(j.id,p_lease,h,jsonb_build_object('status','queued'));
  UPDATE romax_extract_private.jobs SET status='queued',lease_token=NULL,lease_until=NULL,error_code=p_reason WHERE id=j.id;
  RETURN jsonb_build_object('status','queued');
 END IF;
 IF p_status='retry' THEN p_status:='failed'; END IF;
 total:=0;
 FOR e IN SELECT value FROM jsonb_array_elements(p_evidence) LOOP
  IF jsonb_typeof(e)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(e) x WHERE x NOT IN ('location','excerpt'))
   OR jsonb_typeof(e->'excerpt') IS DISTINCT FROM 'string' OR char_length(e->>'excerpt') NOT BETWEEN 1 AND 4000
   OR jsonb_typeof(e->'location') IS DISTINCT FROM 'object' OR octet_length((e->'location')::text)>1024
  THEN RAISE EXCEPTION 'Invalid evidence' USING ERRCODE='22023'; END IF;
  loc:=e->'location';total:=total+char_length(e->>'excerpt');
  IF j.source_mime='application/pdf' THEN
   IF EXISTS(SELECT 1 FROM jsonb_object_keys(loc) x WHERE x NOT IN ('page','block'))
   OR jsonb_typeof(loc->'page') IS DISTINCT FROM 'number' OR (loc->>'page') !~ '^[1-9][0-9]{0,2}$' OR (loc->>'page')::int>100
   OR jsonb_typeof(loc->'block') IS DISTINCT FROM 'number' OR (loc->>'block') !~ '^[1-9][0-9]{0,5}$'
   THEN RAISE EXCEPTION 'Invalid PDF location' USING ERRCODE='22023'; END IF;
  ELSIF j.source_mime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' THEN
   IF EXISTS(SELECT 1 FROM jsonb_object_keys(loc) x WHERE x NOT IN ('sheet','sheet_index','cells'))
   OR jsonb_typeof(loc->'sheet') IS DISTINCT FROM 'string' OR char_length(loc->>'sheet') NOT BETWEEN 1 AND 31
   OR jsonb_typeof(loc->'sheet_index') IS DISTINCT FROM 'number' OR (loc->>'sheet_index') !~ '^[1-9][0-9]?$' OR (loc->>'sheet_index')::int>20
   OR jsonb_typeof(loc->'cells') IS DISTINCT FROM 'string' OR (loc->>'cells') !~ '^[A-Z]{1,3}[1-9][0-9]{0,6}(:[A-Z]{1,3}[1-9][0-9]{0,6})?$'
   THEN RAISE EXCEPTION 'Invalid XLSX location' USING ERRCODE='22023'; END IF;
  ELSIF j.source_mime='text/plain' THEN
   IF NOT (loc ? 'line') OR EXISTS(SELECT 1 FROM jsonb_object_keys(loc) x WHERE x<>'line')
   OR jsonb_typeof(loc->'line') IS DISTINCT FROM 'number' OR (loc->>'line') !~ '^[1-9][0-9]{0,5}$'
   THEN RAISE EXCEPTION 'Invalid TXT location' USING ERRCODE='22023'; END IF;
  ELSIF j.source_mime='application/vnd.openxmlformats-officedocument.wordprocessingml.document' THEN
   IF NOT ((loc ? 'paragraph' AND NOT EXISTS(SELECT 1 FROM jsonb_object_keys(loc) x WHERE x<>'paragraph'))
     OR (loc ?& ARRAY['table','row','cell','paragraph'] AND NOT EXISTS(SELECT 1 FROM jsonb_object_keys(loc) x WHERE x NOT IN ('table','row','cell','paragraph'))))
   OR EXISTS(SELECT 1 FROM jsonb_each(loc) x WHERE jsonb_typeof(x.value)<>'number' OR x.value::text !~ '^[1-9][0-9]{0,5}$')
   THEN RAISE EXCEPTION 'Invalid DOCX location' USING ERRCODE='22023'; END IF;
  ELSE RAISE EXCEPTION 'Unsupported source MIME' USING ERRCODE='22023';
  END IF;
 END LOOP;
 IF total>200000 THEN RAISE EXCEPTION 'Evidence text limit' USING ERRCODE='22023'; END IF;
 FOR c IN SELECT value FROM jsonb_array_elements(p_candidates) LOOP
  IF jsonb_typeof(c)<>'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(c) x WHERE x NOT IN ('kind','evidence_ordinal','proposal'))
   OR c->>'kind' IS NULL OR c->>'kind' NOT IN ('requested_service','scope','technical_requirement','exclusion','risk','missing_information','deliverable','item','conflict')
   OR jsonb_typeof(c->'evidence_ordinal') IS DISTINCT FROM 'number' OR (c->>'evidence_ordinal') !~ '^[1-9][0-9]{0,3}$'
   OR (c->>'evidence_ordinal')::int>jsonb_array_length(p_evidence)
  THEN RAISE EXCEPTION 'Invalid candidate evidence' USING ERRCODE='22023'; END IF;
  PERFORM romax_extract_private.validate_proposal(c->'proposal');
  IF j.source_mime IN ('text/plain','application/vnd.openxmlformats-officedocument.wordprocessingml.document') THEN
   IF c->>'kind' NOT IN ('requested_service','scope','technical_requirement','exclusion','risk','missing_information','deliverable')
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(c->'proposal') AS proposal_keys(field_name) WHERE proposal_keys.field_name NOT IN ('description','flags'))
   OR c->'proposal'->'flags' IS DISTINCT FROM '[]'::jsonb
   OR c->'proposal'->>'description' IS DISTINCT FROM (p_evidence->((c->>'evidence_ordinal')::int-1)->>'excerpt')
   OR ((p_evidence->((c->>'evidence_ordinal')::int-1)->'location') ? 'table')
   THEN RAISE EXCEPTION 'Invalid text candidate' USING ERRCODE='22023'; END IF;
  END IF;
 END LOOP;
 INSERT INTO romax_extract_private.runs(job_id,outcome,output_hash,completion_token,reason) VALUES(j.id,p_status,h,p_lease,p_reason) RETURNING * INTO r;
 n:=0;FOR e IN SELECT value FROM jsonb_array_elements(p_evidence) LOOP n:=n+1;INSERT INTO romax_extract_private.evidence_blocks VALUES(r.id,n,e->'location',e->>'excerpt');END LOOP;
 k:=0;FOR c IN SELECT value FROM jsonb_array_elements(p_candidates) LOOP k:=k+1;INSERT INTO romax_extract_private.candidates VALUES(r.id,k,(c->>'evidence_ordinal')::int,c->>'kind',c->'proposal');END LOOP;
 UPDATE romax_extract_private.jobs SET status=p_status,error_code=p_reason,lease_token=NULL,lease_until=NULL,finished_at=clock_timestamp() WHERE id=j.id;
 RETURN jsonb_build_object('run_id',r.id,'status',r.outcome,'unchanged',false);
END $$;


-- Pending review and not applied to Cloud: no application role may forge a
-- scanner verdict. A separately reviewed trusted attestor is still required.
CREATE TABLE romax_extract_private.scanner_attestations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 attempt_id uuid NOT NULL REFERENCES romax_docs_private.download_attempts(id) ON DELETE RESTRICT,
 source_hash text NOT NULL CHECK (source_hash ~ '^[0-9a-f]{64}$'),
 size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
 engine text NOT NULL CHECK (engine = 'ClamAV'),
 signature_version text NOT NULL CHECK (length(signature_version) BETWEEN 1 AND 128),
 scanned_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL CHECK (expires_at > scanned_at AND expires_at <= scanned_at + interval '48 hours')
);
ALTER TABLE romax_extract_private.scanner_attestations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON romax_extract_private.scanner_attestations FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER scanner_attestations_immutable BEFORE UPDATE OR DELETE ON romax_extract_private.scanner_attestations FOR EACH ROW EXECUTE FUNCTION romax_docs_private.deny_event_mutation();
CREATE TRIGGER scanner_attestations_no_truncate BEFORE TRUNCATE ON romax_extract_private.scanner_attestations FOR EACH STATEMENT EXECUTE FUNCTION romax_docs_private.deny_event_mutation();

CREATE OR REPLACE FUNCTION romax_extract_private.source(p_org uuid,p_op uuid,p_doc uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE d public.romax_opportunity_attachments%ROWTYPE; a romax_docs_private.download_attempts%ROWTYPE;
BEGIN
 SELECT * INTO d FROM public.romax_opportunity_attachments WHERE organization_id=p_org AND opportunity_id=p_op AND id=p_doc FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF d.source_system<>'gmail' OR d.availability_status NOT IN ('quarantined','released_unscanned') OR d.scan_status<>'pending'
 OR d.processing_status<>'downloaded' OR d.restriction_code IS NOT NULL OR d.storage_path IS NOT NULL
 OR d.checksum_sha256 IS NULL OR d.size_bytes IS NULL OR d.size_bytes NOT BETWEEN 1 AND 10485760
 OR d.mime_type IS NULL OR d.mime_type NOT IN ('application/pdf','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain')
 THEN RAISE EXCEPTION 'Source not eligible' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM romax_docs_private.download_attempts WHERE organization_id=p_org AND opportunity_id=p_op AND attachment_id=p_doc
 AND state='quarantined' AND checksum_sha256=d.checksum_sha256 AND size_bytes=d.size_bytes ORDER BY created_at DESC,id LIMIT 1 FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='romax-request-attachments' AND name=a.object_path AND metadata->>'size'=d.size_bytes::text)
 THEN RAISE EXCEPTION 'Source not available' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS (SELECT 1 FROM romax_extract_private.scanner_attestations s
  WHERE s.attempt_id=a.id AND s.source_hash=d.checksum_sha256 AND s.size_bytes=d.size_bytes
  AND s.scanned_at<=clock_timestamp() AND s.expires_at>clock_timestamp()
  AND s.scanned_at>clock_timestamp()-interval '48 hours')
 THEN RAISE EXCEPTION 'Clean scanner attestation required' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('attempt',a.id,'hash',d.checksum_sha256,'size',d.size_bytes,'mime',d.mime_type,'path',a.object_path);
END $$;
