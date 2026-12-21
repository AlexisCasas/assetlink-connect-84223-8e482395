-- Repository-only candidate. Not applied to Cloud.
-- Controlled first reading: while the gate row exists, a job can be queued, claimed or published
-- only for ONE attachment, of ONE organization, whose bytes (SHA-256) were named in an unexpired,
-- unrevoked authorization. The gate is seeded closed: with no authorization nothing is read, even if
-- the organization's reading switch is on. Authorizations are written by the project owner in SQL;
-- no application role can create, change or see them.

CREATE TABLE romax_extract_private.document_gate(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton)
);
INSERT INTO romax_extract_private.document_gate VALUES(true);
ALTER TABLE romax_extract_private.document_gate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE romax_extract_private.document_gate FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE romax_extract_private.document_authorizations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
 attachment_id uuid NOT NULL,
 source_hash text NOT NULL CHECK(source_hash ~ '^[a-f0-9]{64}$'),
 -- One reading plus, at most, two technical retries.
 max_reads integer NOT NULL DEFAULT 3 CHECK(max_reads BETWEEN 1 AND 3),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 reference text NOT NULL CHECK(char_length(reference) BETWEEN 1 AND 200),
 revoked_at timestamptz, revoked_reason text CHECK(char_length(revoked_reason)<=200),
 -- Short on purpose: an authorization is for a test window, not a standing permission.
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '72 hours'),
 CHECK((revoked_at IS NULL)=(revoked_reason IS NULL))
);
-- Only one document can be authorized at a time.
CREATE UNIQUE INDEX romax_one_open_authorization ON romax_extract_private.document_authorizations((true)) WHERE revoked_at IS NULL;
ALTER TABLE romax_extract_private.document_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE romax_extract_private.document_authorizations FROM PUBLIC,anon,authenticated,service_role;

-- History is kept: the only allowed change is to revoke, once.
CREATE FUNCTION romax_extract_private.authorization_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' OR OLD.revoked_at IS NOT NULL
  OR (to_jsonb(NEW)-'revoked_at'-'revoked_reason') IS DISTINCT FROM (to_jsonb(OLD)-'revoked_at'-'revoked_reason')
 THEN RAISE EXCEPTION 'Authorizations can only be revoked' USING ERRCODE='55000'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER authorization_append_only BEFORE UPDATE OR DELETE ON romax_extract_private.document_authorizations
FOR EACH ROW EXECUTE FUNCTION romax_extract_private.authorization_append_only();

CREATE FUNCTION romax_extract_private.require_authorization(p_org uuid,p_doc uuid,p_hash text,p_new boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a romax_extract_private.document_authorizations%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM romax_extract_private.document_gate) THEN RETURN; END IF;
 SELECT * INTO a FROM romax_extract_private.document_authorizations
 WHERE organization_id=p_org AND attachment_id=p_doc AND source_hash=p_hash
  AND revoked_at IS NULL AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'Reading not authorized for this document' USING ERRCODE='55000'; END IF;
 -- A new request spends one of the allowed readings; claiming or publishing a queued one does not.
 IF p_new AND (SELECT count(*) FROM romax_extract_private.jobs WHERE attachment_id=p_doc AND organization_id=p_org AND created_at>=a.created_at)>=a.max_reads
 THEN RAISE EXCEPTION 'Authorized readings used up' USING ERRCODE='55000'; END IF;
END $$;

CREATE FUNCTION romax_extract_private.gate_job_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM romax_extract_private.require_authorization(NEW.organization_id,NEW.attachment_id,NEW.source_hash,true);
 RETURN NEW;
END $$;
CREATE FUNCTION romax_extract_private.gate_job_claim() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM romax_extract_private.require_authorization(NEW.organization_id,NEW.attachment_id,NEW.source_hash,false);
 RETURN NEW;
END $$;
CREATE FUNCTION romax_extract_private.gate_run_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j romax_extract_private.jobs%ROWTYPE;
BEGIN
 SELECT * INTO j FROM romax_extract_private.jobs WHERE id=NEW.job_id;
 PERFORM romax_extract_private.require_authorization(j.organization_id,j.attachment_id,j.source_hash,false);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION romax_extract_private.require_authorization(uuid,uuid,text,boolean),romax_extract_private.gate_job_insert(),
 romax_extract_private.gate_job_claim(),romax_extract_private.gate_run_insert() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER gate_job_insert BEFORE INSERT ON romax_extract_private.jobs
FOR EACH ROW EXECUTE FUNCTION romax_extract_private.gate_job_insert();
CREATE TRIGGER gate_job_claim BEFORE UPDATE ON romax_extract_private.jobs
FOR EACH ROW WHEN (NEW.status='running') EXECUTE FUNCTION romax_extract_private.gate_job_claim();
CREATE TRIGGER gate_run_insert BEFORE INSERT ON romax_extract_private.runs
FOR EACH ROW WHEN (NEW.outcome IN ('succeeded','partial')) EXECUTE FUNCTION romax_extract_private.gate_run_insert();

-- One call stops everything: no document is authorized, no organization may ask. Owner only.
CREATE FUNCTION romax_extract_private.stop_reading(p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE revoked integer; switched integer;
BEGIN
 IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 UPDATE romax_extract_private.document_authorizations SET revoked_at=clock_timestamp(),revoked_reason=btrim(p_reason) WHERE revoked_at IS NULL;
 GET DIAGNOSTICS revoked=ROW_COUNT;
 UPDATE romax_extract_private.reading_switch SET enabled=false WHERE enabled;
 GET DIAGNOSTICS switched=ROW_COUNT;
 RETURN jsonb_build_object('authorizations_revoked',revoked,'switches_turned_off',switched);
END $$;
REVOKE ALL ON FUNCTION romax_extract_private.stop_reading(text) FROM PUBLIC,anon,authenticated,service_role;
