-- Repository-only candidate. Not applied to Cloud.
-- No document may be claimed or publish content without a clean antivirus receipt
-- bound to the exact quarantined bytes. No worker, file read, scheduler or backfill.
CREATE SCHEMA romax_scan_private;
REVOKE ALL ON SCHEMA romax_scan_private FROM PUBLIC,anon,authenticated,service_role;

-- Separate issuer identity: whoever extracts (service_role) cannot certify its own input.
-- NOLOGIN and not granted to authenticator, so nothing can use it until that is decided.
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='romax_scanner') THEN
  CREATE ROLE romax_scanner NOLOGIN NOINHERIT;
 END IF;
END $$;
GRANT USAGE ON SCHEMA romax_scan_private TO romax_scanner;

CREATE TABLE romax_scan_private.receipts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL, opportunity_id uuid NOT NULL, attachment_id uuid NOT NULL,
 source_attempt_id uuid NOT NULL REFERENCES romax_docs_private.download_attempts(id) ON DELETE RESTRICT,
 source_hash text NOT NULL CHECK(source_hash ~ '^[a-f0-9]{64}$'),
 source_size bigint NOT NULL CHECK(source_size BETWEEN 1 AND 10485760),
 verdict text NOT NULL CHECK(verdict IN ('clean','infected')),
 engine_version text NOT NULL CHECK(engine_version ~ '^[0-9A-Za-z.+~-]{1,80}$'),
 database_version text NOT NULL CHECK(database_version ~ '^[1-9][0-9]{0,11}$'),
 database_published_at timestamptz NOT NULL,
 scanned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(source_attempt_id,verdict,database_version)
);
CREATE INDEX romax_scan_receipts_hash ON romax_scan_private.receipts(source_hash,verdict);
ALTER TABLE romax_scan_private.receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE romax_scan_private.receipts FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE OR TRUNCATE ON romax_scan_private.receipts
FOR EACH STATEMENT EXECUTE FUNCTION romax_docs_private.deny_event_mutation();

CREATE FUNCTION romax_scan_private.record(p_org uuid,p_op uuid,p_doc uuid,p_hash text,p_size bigint,p_verdict text,p_engine text,p_database text,p_database_published timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s jsonb; r romax_scan_private.receipts%ROWTYPE;
BEGIN
 IF p_hash IS NULL OR p_size IS NULL OR p_verdict IS NULL OR p_verdict NOT IN ('clean','infected')
  OR p_engine IS NULL OR p_database IS NULL OR p_database_published IS NULL
 THEN RAISE EXCEPTION 'Invalid scan receipt' USING ERRCODE='22023'; END IF;
 -- Same lock as the extraction queue: a detection cannot race a claim or a publication.
 PERFORM pg_advisory_xact_lock(734812946::bigint);
 s:=romax_extract_private.source(p_org,p_op,p_doc);
 IF s->>'hash'<>p_hash OR (s->>'size')::bigint<>p_size
 THEN RAISE EXCEPTION 'Scanned bytes do not match the source' USING ERRCODE='40001'; END IF;
 -- A clean verdict from old signatures is worthless; a detection is always kept.
 IF p_database_published>clock_timestamp()+interval '5 minutes'
  OR (p_verdict='clean' AND p_database_published<=clock_timestamp()-interval '48 hours')
 THEN RAISE EXCEPTION 'Antivirus signatures are not current' USING ERRCODE='22023'; END IF;
 INSERT INTO romax_scan_private.receipts(organization_id,opportunity_id,attachment_id,source_attempt_id,source_hash,source_size,verdict,engine_version,database_version,database_published_at)
 VALUES(p_org,p_op,p_doc,(s->>'attempt')::uuid,p_hash,p_size,p_verdict,p_engine,p_database,p_database_published)
 ON CONFLICT (source_attempt_id,verdict,database_version) DO NOTHING;
 SELECT * INTO r FROM romax_scan_private.receipts
 WHERE source_attempt_id=(s->>'attempt')::uuid AND verdict=p_verdict AND database_version=p_database;
 RETURN jsonb_build_object('receipt_id',r.id,'verdict',r.verdict,'scanned_at',r.scanned_at);
END $$;
REVOKE ALL ON FUNCTION romax_scan_private.record(uuid,uuid,uuid,text,bigint,text,text,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION romax_scan_private.record(uuid,uuid,uuid,text,bigint,text,text,text,timestamptz) TO romax_scanner;
CREATE FUNCTION public.romax_scan_record(p_org uuid,p_op uuid,p_doc uuid,p_hash text,p_size bigint,p_verdict text,p_engine text,p_database text,p_database_published timestamptz)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_scan_private.record(p_org,p_op,p_doc,p_hash,p_size,p_verdict,p_engine,p_database,p_database_published) $$;
REVOKE ALL ON FUNCTION public.romax_scan_record(uuid,uuid,uuid,text,bigint,text,text,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.romax_scan_record(uuid,uuid,uuid,text,bigint,text,text,text,timestamptz) TO romax_scanner;

-- Enforced on the tables, not inside claim()/finish(), so no other code path can skip it.
CREATE FUNCTION romax_scan_private.require_clean(j romax_extract_private.jobs) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM romax_scan_private.receipts WHERE source_hash=j.source_hash AND verdict='infected')
 THEN RAISE EXCEPTION 'Source blocked by antivirus' USING ERRCODE='55000'; END IF;
 IF NOT EXISTS(SELECT 1 FROM romax_scan_private.receipts WHERE verdict='clean'
  AND organization_id=j.organization_id AND opportunity_id=j.opportunity_id AND attachment_id=j.attachment_id
  AND source_attempt_id=j.source_attempt_id AND source_hash=j.source_hash AND source_size=j.source_size
  AND database_published_at>clock_timestamp()-interval '48 hours')
 THEN RAISE EXCEPTION 'Current scan receipt required' USING ERRCODE='55000'; END IF;
END $$;
CREATE FUNCTION romax_scan_private.gate_claim() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM romax_scan_private.require_clean(NEW);
 RETURN NEW;
END $$;
CREATE FUNCTION romax_scan_private.gate_publish() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j romax_extract_private.jobs%ROWTYPE;
BEGIN
 SELECT * INTO j FROM romax_extract_private.jobs WHERE id=NEW.job_id;
 PERFORM romax_scan_private.require_clean(j);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION romax_scan_private.require_clean(romax_extract_private.jobs),romax_scan_private.gate_claim(),romax_scan_private.gate_publish() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER require_scan_on_claim BEFORE UPDATE ON romax_extract_private.jobs
FOR EACH ROW WHEN (NEW.status='running') EXECUTE FUNCTION romax_scan_private.gate_claim();
CREATE TRIGGER require_scan_on_publish BEFORE INSERT ON romax_extract_private.runs
FOR EACH ROW WHEN (NEW.outcome IN ('succeeded','partial')) EXECUTE FUNCTION romax_scan_private.gate_publish();
