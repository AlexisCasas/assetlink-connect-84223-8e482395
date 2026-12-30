-- Automatic reading of incoming Gmail attachments, per organization.
-- Turns nothing on: no organization is eligible, no policy exists and no production marker is written.
-- Two separate keys are needed: the project operator makes an organization eligible (SQL only), and its
-- owner turns the reading on or off from the application. From that moment, eligible incoming files
-- linked to an opportunity are processed automatically; earlier files remain pending for individual admission.

CREATE SCHEMA romax_automation_private;
REVOKE ALL ON SCHEMA romax_automation_private FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE romax_automation_private.eligible_organizations(
 organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE RESTRICT,
 reference text NOT NULL CHECK(char_length(btrim(reference)) BETWEEN 1 AND 200),
 added_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE romax_automation_private.policies(
 organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE RESTRICT,
 enabled boolean NOT NULL,
 enabled_by uuid NOT NULL,
 enabled_since timestamptz NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE romax_automation_private.policy_events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organization_id uuid NOT NULL,
 actor_id uuid,
 action text NOT NULL CHECK(action IN ('enabled','disabled','admitted','stopped')),
 attachment_id uuid,
 source_hash text CHECK(source_hash ~ '^[a-f0-9]{64}$'),
 reason text CHECK(char_length(reason)<=200),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- The exact bytes the policy let in. Without a row here the gate stays closed for that file.
CREATE TABLE romax_automation_private.admissions(
 organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
 attachment_id uuid NOT NULL,
 source_hash text NOT NULL CHECK(source_hash ~ '^[a-f0-9]{64}$'),
 origin text NOT NULL CHECK(origin IN ('automatic','owner')),
 admitted_by uuid NOT NULL,
 admitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(attachment_id,source_hash)
);
-- Which requests the mail side looked at last, to take turns.
CREATE TABLE romax_automation_private.mail_checks(
 opportunity_id uuid PRIMARY KEY REFERENCES public.romax_opportunities(id) ON DELETE CASCADE,
 checked_at timestamptz NOT NULL
);
CREATE TABLE romax_automation_private.heartbeats(
 service text PRIMARY KEY CHECK(service IN ('mail','worker')),
 seen_at timestamptz NOT NULL,
 detail jsonb NOT NULL CHECK(jsonb_typeof(detail)='object' AND octet_length(detail::text)<=1024)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['eligible_organizations','policies','policy_events','admissions','mail_checks','heartbeats'] LOOP
  EXECUTE format('ALTER TABLE romax_automation_private.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON TABLE romax_automation_private.%I FROM PUBLIC,anon,authenticated,service_role',t);
 END LOOP;
END $$;
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE OR TRUNCATE ON romax_automation_private.policy_events
FOR EACH STATEMENT EXECUTE FUNCTION romax_docs_private.deny_event_mutation();
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE OR TRUNCATE ON romax_automation_private.admissions
FOR EACH STATEMENT EXECUTE FUNCTION romax_docs_private.deny_event_mutation();

-- Withdrawing an organization is a real "off": adding it again must not resume from the old starting
-- point and process what arrived in between. The owner has to turn it on again.
CREATE FUNCTION romax_automation_private.withdraw() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(734812946::bigint);
 UPDATE romax_automation_private.policies SET enabled=false,updated_at=clock_timestamp()
 WHERE organization_id=OLD.organization_id AND enabled;
 IF FOUND THEN
  UPDATE romax_extract_private.reading_switch SET enabled=false WHERE organization_id=OLD.organization_id;
  INSERT INTO romax_automation_private.policy_events(organization_id,action,reason)
  VALUES(OLD.organization_id,'stopped','eligibility withdrawn');
 END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER withdraw AFTER DELETE ON romax_automation_private.eligible_organizations
FOR EACH ROW EXECUTE FUNCTION romax_automation_private.withdraw();

CREATE FUNCTION romax_automation_private.is_on(p_org uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM romax_automation_private.policies p
  JOIN romax_automation_private.eligible_organizations e ON e.organization_id=p.organization_id
  WHERE p.organization_id=p_org AND p.enabled)
$$;
-- The person who turned it on must still be an active owner of an active provider.
CREATE FUNCTION romax_automation_private.actor(p_org uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT p.enabled_by FROM romax_automation_private.policies p
 JOIN public.organizations o ON o.id=p.organization_id AND o.status='active' AND o.organization_type='provider_company'
 JOIN public.organization_members m ON m.organization_id=p.organization_id AND m.user_id=p.enabled_by AND m.is_active AND m.role='owner'
 WHERE p.organization_id=p_org AND romax_automation_private.is_on(p_org)
$$;
CREATE FUNCTION romax_automation_private.supported(p_mime text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT coalesce(p_mime IN ('application/pdf','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain'),false)
$$;

CREATE FUNCTION romax_automation_private.set_policy(p_org uuid,p_enabled boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE who uuid:=auth.uid(); was boolean;
BEGIN
 IF who IS NULL OR p_enabled IS NULL THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(734812946::bigint);
 PERFORM 1 FROM public.organization_members WHERE organization_id=p_org AND user_id=who AND is_active AND role='owner' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 SELECT enabled INTO was FROM romax_automation_private.policies WHERE organization_id=p_org;
 IF p_enabled THEN
  PERFORM 1 FROM public.organizations WHERE id=p_org AND status='active' AND organization_type='provider_company';
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM romax_automation_private.eligible_organizations
   WHERE organization_id=p_org)
  THEN RAISE EXCEPTION 'Automatic reading is not available' USING ERRCODE='55000'; END IF;
  -- Turning it on again while it is on keeps the starting point; after being off, it moves to now.
  INSERT INTO romax_automation_private.policies AS p(organization_id,enabled,enabled_by,enabled_since)
  VALUES(p_org,true,who,clock_timestamp())
  ON CONFLICT(organization_id) DO UPDATE SET enabled=true,enabled_by=who,updated_at=clock_timestamp(),
   enabled_since=CASE WHEN p.enabled THEN p.enabled_since ELSE excluded.enabled_since END;
 ELSE
  UPDATE romax_automation_private.policies SET enabled=false,updated_at=clock_timestamp() WHERE organization_id=p_org;
 END IF;
 -- The existing switch drives the queue and file access; off here also stops manual requests.
 INSERT INTO romax_extract_private.reading_switch(organization_id,enabled) VALUES(p_org,p_enabled)
 ON CONFLICT(organization_id) DO UPDATE SET enabled=excluded.enabled;
 IF coalesce(was,false) IS DISTINCT FROM p_enabled THEN
  INSERT INTO romax_automation_private.policy_events(organization_id,actor_id,action)
  VALUES(p_org,who,CASE WHEN p_enabled THEN 'enabled' ELSE 'disabled' END);
 END IF;
 RETURN jsonb_build_object('enabled',p_enabled);
END $$;

-- One earlier file, chosen by the owner, and only if it is still the same bytes.
CREATE FUNCTION romax_automation_private.admit(p_org uuid,p_op uuid,p_doc uuid,p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE who uuid:=auth.uid(); s jsonb;
BEGIN
 IF who IS NULL THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(734812946::bigint);
 PERFORM romax_extract_private.assert_scope(p_org,p_op,who,true);
 IF NOT romax_automation_private.is_on(p_org) THEN RAISE EXCEPTION 'Automatic reading is off' USING ERRCODE='55000'; END IF;
 s:=romax_extract_private.source(p_org,p_op,p_doc);
 IF p_hash IS NULL OR s->>'hash'<>p_hash THEN RAISE EXCEPTION 'The file is not the one that was approved' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM romax_scan_private.receipts WHERE source_hash=p_hash AND verdict='infected')
 THEN RAISE EXCEPTION 'Source blocked by antivirus' USING ERRCODE='55000'; END IF;
 INSERT INTO romax_automation_private.admissions(organization_id,attachment_id,source_hash,origin,admitted_by)
 VALUES(p_org,p_doc,p_hash,'owner',who) ON CONFLICT DO NOTHING;
 IF FOUND THEN
  INSERT INTO romax_automation_private.policy_events(organization_id,actor_id,action,attachment_id,source_hash)
  VALUES(p_org,who,'admitted',p_doc,p_hash);
 END IF;
 RETURN jsonb_build_object('admitted',true);
END $$;

-- The one-document gate keeps working. It also opens for bytes admitted by a policy that is on.
CREATE OR REPLACE FUNCTION romax_extract_private.require_authorization(p_org uuid,p_doc uuid,p_hash text,p_new boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a romax_extract_private.document_authorizations%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM romax_extract_private.document_gate) THEN RETURN; END IF;
 IF romax_automation_private.is_on(p_org) AND EXISTS(SELECT 1 FROM romax_automation_private.admissions
  WHERE organization_id=p_org AND attachment_id=p_doc AND source_hash=p_hash) THEN RETURN; END IF;
 SELECT * INTO a FROM romax_extract_private.document_authorizations
 WHERE organization_id=p_org AND attachment_id=p_doc AND source_hash=p_hash
  AND revoked_at IS NULL AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'Reading not authorized for this document' USING ERRCODE='55000'; END IF;
 -- A new request spends one of the allowed readings; claiming or publishing a queued one does not.
 IF p_new AND (SELECT count(*) FROM romax_extract_private.jobs WHERE attachment_id=p_doc AND organization_id=p_org AND created_at>=a.created_at)>=a.max_reads
 THEN RAISE EXCEPTION 'Authorized readings used up' USING ERRCODE='55000'; END IF;
END $$;

-- The scanner is now also refused when the permission is gone, before any byte reaches the antivirus.
CREATE OR REPLACE FUNCTION romax_scan_private.source_for_scan(p_org uuid,p_op uuid,p_job uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j romax_extract_private.jobs%ROWTYPE; s jsonb;
BEGIN
 SELECT * INTO j FROM romax_extract_private.jobs WHERE id=p_job AND organization_id=p_org AND opportunity_id=p_op;
 IF NOT FOUND OR j.status NOT IN ('queued','running') THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 PERFORM romax_extract_private.assert_scope(p_org,p_op,j.requested_by,true);
 s:=romax_extract_private.assert_source(j);
 PERFORM romax_extract_private.require_authorization(j.organization_id,j.attachment_id,j.source_hash,false);
 RETURN s||jsonb_build_object('parser',j.parser_version);
END $$;

-- Queue every admitted file once. Safe to call at any time and as often as wanted.
CREATE FUNCTION romax_automation_private.sweep() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p record; d record; parser text; limits text; queued integer:=0; who uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(734812946::bigint);
 FOR p IN SELECT organization_id,enabled_since FROM romax_automation_private.policies WHERE enabled ORDER BY organization_id LOOP
  who:=romax_automation_private.actor(p.organization_id);
  CONTINUE WHEN who IS NULL;
  INSERT INTO romax_automation_private.admissions(organization_id,attachment_id,source_hash,origin,admitted_by)
  SELECT a.organization_id,a.id,a.checksum_sha256,'automatic',who
  FROM public.romax_opportunity_attachments a
  JOIN public.romax_opportunities o ON o.id=a.opportunity_id AND o.organization_id=a.organization_id
   AND o.status NOT IN ('discarded','quoted')
  WHERE a.organization_id=p.organization_id AND a.source_system='gmail' AND a.source_direction='incoming'
   AND a.source_received_at>=p.enabled_since AND romax_automation_private.supported(a.mime_type)
   AND a.availability_status IN ('quarantined','released_unscanned') AND a.scan_status='pending'
   AND a.processing_status='downloaded' AND a.restriction_code IS NULL AND a.checksum_sha256 IS NOT NULL
   AND a.size_bytes BETWEEN 1 AND 10485760
  ON CONFLICT DO NOTHING;
  FOR d IN
   SELECT a.id,a.opportunity_id,a.mime_type
   FROM romax_automation_private.admissions m
   JOIN public.romax_opportunity_attachments a ON a.id=m.attachment_id AND a.organization_id=m.organization_id
    AND a.checksum_sha256=m.source_hash
   JOIN public.romax_opportunities o ON o.id=a.opportunity_id AND o.organization_id=a.organization_id
    AND o.status NOT IN ('discarded','quoted')
   WHERE m.organization_id=p.organization_id
    AND NOT EXISTS(SELECT 1 FROM romax_extract_private.jobs j WHERE j.attachment_id=a.id AND j.source_hash=m.source_hash)
    AND NOT EXISTS(SELECT 1 FROM romax_scan_private.receipts r WHERE r.source_hash=m.source_hash AND r.verdict='infected')
   ORDER BY m.admitted_at,a.id LIMIT 20
  LOOP
   -- Keep equal to PROFILES in attachment_pipeline.py and to request_read.
   CASE d.mime_type
    WHEN 'application/pdf' THEN parser:='pdf-restricted-v2'; limits:='10m:40m:100:1000:500';
    WHEN 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' THEN parser:='xlsx-restricted-v2'; limits:='10m:40m:20:50000:500';
    WHEN 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' THEN parser:='docx-restricted-v2'; limits:='10m:40m:1000:500';
    WHEN 'text/plain' THEN parser:='txt-restricted-v2'; limits:='10m:40m:1000:500';
    ELSE CONTINUE;
   END CASE;
   BEGIN
    PERFORM romax_extract_private.enqueue(p.organization_id,d.opportunity_id,who,d.id,parser,
     encode(sha256(convert_to(parser||':'||limits,'UTF8')),'hex'),gen_random_uuid(),true,false);
    queued:=queued+1;
   EXCEPTION
    WHEN serialization_failure THEN EXIT; -- queue full: the next sweep takes the rest
    WHEN invalid_parameter_value OR insufficient_privilege THEN NULL; -- this file is not eligible any more
   END;
  END LOOP;
 END LOOP;
 RETURN jsonb_build_object('queued',queued);
END $$;

-- Mail side: which requests to look at next, and as whom.
CREATE FUNCTION romax_automation_private.mail_targets(p_org uuid,p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE who uuid; since timestamptz; found jsonb;
BEGIN
 who:=romax_automation_private.actor(p_org);
 IF who IS NULL THEN RETURN jsonb_build_object('enabled',false,'opportunities','[]'::jsonb); END IF;
 SELECT enabled_since INTO since FROM romax_automation_private.policies WHERE organization_id=p_org;
 WITH next AS (
  SELECT o.id,o.source_thread_id FROM public.romax_opportunities o
  LEFT JOIN romax_automation_private.mail_checks c ON c.opportunity_id=o.id
  WHERE o.organization_id=p_org AND o.source_system='gmail' AND o.source_thread_id IS NOT NULL
   AND o.status NOT IN ('discarded','quoted')
  ORDER BY c.checked_at NULLS FIRST,o.id LIMIT least(greatest(coalesce(p_limit,1),1),20)
 ), marked AS (
  INSERT INTO romax_automation_private.mail_checks(opportunity_id,checked_at) SELECT id,clock_timestamp() FROM next
  ON CONFLICT(opportunity_id) DO UPDATE SET checked_at=excluded.checked_at RETURNING opportunity_id
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',n.id,'thread',n.source_thread_id)),'[]'::jsonb) INTO found
 FROM next n JOIN marked m ON m.opportunity_id=n.id;
 RETURN jsonb_build_object('enabled',true,'actor',who,'since',since,'opportunities',found);
END $$;

-- Files of one request worth downloading to quarantine now. Three tries per file, five per call.
CREATE FUNCTION romax_automation_private.download_candidates(p_org uuid,p_op uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF romax_automation_private.actor(p_org) IS NULL THEN RETURN '[]'::jsonb; END IF;
 RETURN (SELECT coalesce(jsonb_agg(x.id),'[]'::jsonb) FROM (
  SELECT c.id,sum(c.size_bytes) OVER (ORDER BY c.source_received_at,c.id) AS running FROM (
   SELECT a.id,a.size_bytes,a.source_received_at FROM public.romax_opportunity_attachments a
   JOIN public.romax_opportunities o ON o.id=a.opportunity_id AND o.organization_id=a.organization_id
    AND o.status NOT IN ('discarded','quoted')
   JOIN romax_automation_private.policies p ON p.organization_id=a.organization_id
   WHERE a.organization_id=p_org AND a.opportunity_id=p_op AND a.source_system='gmail'
    AND a.source_direction='incoming' AND a.source_received_at>=p.enabled_since
    AND a.source_locator_kind='attachment_id' AND a.restriction_code IS NULL
    AND romax_automation_private.supported(a.mime_type) AND a.size_bytes BETWEEN 1 AND 10485760
    AND a.availability_status IN ('metadata_only','queued','failed')
    AND NOT EXISTS(SELECT 1 FROM romax_docs_private.download_attempts d WHERE d.attachment_id=a.id AND d.state='leased' AND d.lease_until>clock_timestamp())
    AND (SELECT count(*) FROM romax_docs_private.download_attempts d WHERE d.attachment_id=a.id)<3
   ORDER BY a.source_received_at,a.id LIMIT 5) c) x
  WHERE x.running<=26214400);
END $$;

-- Numbers only: no names, identifiers or text can be stored here.
CREATE FUNCTION romax_automation_private.heartbeat(p_service text,p_detail jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_service IS NULL OR p_service NOT IN ('mail','worker') OR jsonb_typeof(p_detail) IS DISTINCT FROM 'object'
  OR octet_length(p_detail::text)>1024
  OR EXISTS(SELECT 1 FROM jsonb_each(p_detail) e WHERE e.key NOT IN
   ('parked','guard_blocked','mem_available_mib','disk_free_percent','signatures_age_hours','failed')
   OR jsonb_typeof(e.value)<>'number')
 THEN RAISE EXCEPTION 'Invalid heartbeat' USING ERRCODE='22023'; END IF;
 INSERT INTO romax_automation_private.heartbeats(service,seen_at,detail) VALUES(p_service,clock_timestamp(),p_detail)
 ON CONFLICT(service) DO UPDATE SET seen_at=excluded.seen_at,detail=excluded.detail;
END $$;

CREATE FUNCTION romax_automation_private.alerts(p_org uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE w romax_automation_private.heartbeats%ROWTYPE; m romax_automation_private.heartbeats%ROWTYPE; found text[]:='{}';
BEGIN
 IF NOT romax_automation_private.is_on(p_org) THEN RETURN '[]'::jsonb; END IF;
 IF romax_automation_private.actor(p_org) IS NULL THEN found:=found||'owner_invalid'::text; END IF;
 SELECT * INTO w FROM romax_automation_private.heartbeats WHERE service='worker';
 SELECT * INTO m FROM romax_automation_private.heartbeats WHERE service='mail';
 IF w.service IS NULL OR w.seen_at<clock_timestamp()-interval '5 minutes' THEN found:=found||'worker_down'::text;
 ELSE
  IF (w.detail->>'parked')::numeric>0 THEN found:=found||'jobs_parked'::text; END IF;
  IF (w.detail->>'guard_blocked')::numeric>0 THEN found:=found||'capacity_low'::text; END IF;
  IF (w.detail->>'mem_available_mib')::numeric<1024 THEN found:=found||'memory_low'::text; END IF;
  IF (w.detail->>'disk_free_percent')::numeric<15 THEN found:=found||'disk_low'::text; END IF;
  IF (w.detail->>'signatures_age_hours')::numeric>36 THEN found:=found||'signatures_old'::text; END IF;
 END IF;
 IF m.service IS NULL OR m.seen_at<clock_timestamp()-interval '20 minutes' THEN found:=found||'mail_down'::text;
 ELSIF (m.detail->>'failed')::numeric>0 THEN found:=found||'mail_errors'::text; END IF;
 IF EXISTS(SELECT 1 FROM romax_extract_private.jobs WHERE organization_id=p_org AND status IN ('queued','running')
  AND created_at<clock_timestamp()-interval '30 minutes') THEN found:=found||'queue_stuck'::text; END IF;
 RETURN to_jsonb(found);
END $$;

-- What a person sees for one request. Hashes only to the owner, who needs them to approve one file.
CREATE FUNCTION romax_automation_private.status(p_org uuid,p_op uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE owner boolean; p romax_automation_private.policies%ROWTYPE; docs jsonb;
BEGIN
 PERFORM romax_extract_private.assert_scope(p_org,p_op,auth.uid(),false);
 owner:=EXISTS(SELECT 1 FROM public.organization_members WHERE organization_id=p_org AND user_id=auth.uid() AND is_active AND role='owner');
 SELECT * INTO p FROM romax_automation_private.policies WHERE organization_id=p_org;
 SELECT coalesce(jsonb_agg(jsonb_build_object('attachment_id',x.id,'state',x.state,
   'sha256',CASE WHEN owner AND x.state='not_admitted' THEN x.hash END) ORDER BY x.id),'[]'::jsonb) INTO docs
 FROM (
  SELECT a.id,a.checksum_sha256 AS hash,CASE
    WHEN EXISTS(SELECT 1 FROM romax_scan_private.receipts r WHERE r.source_hash=a.checksum_sha256 AND r.verdict='infected') THEN 'infected'
    WHEN j.status='succeeded' THEN 'read'
    WHEN j.status='partial' THEN 'partial'
    WHEN j.status='running' THEN 'reading'
    WHEN j.status='queued' THEN 'queued'
    WHEN j.status='unsupported' THEN 'unreadable'
    WHEN j.status IN ('failed','cancelled') THEN 'failed'
    WHEN a.source_system<>'gmail' OR a.source_direction IS DISTINCT FROM 'incoming' THEN 'not_incoming'
    WHEN a.restriction_code IS NOT NULL THEN 'restricted'
    WHEN NOT romax_automation_private.supported(a.mime_type) THEN 'unsupported_format'
    WHEN a.size_bytes IS NULL OR a.size_bytes NOT BETWEEN 1 AND 10485760 THEN 'too_large'
    WHEN a.availability_status='failed' THEN 'download_failed'
    WHEN a.availability_status IN ('quarantined','released_unscanned') THEN
     CASE WHEN EXISTS(SELECT 1 FROM romax_automation_private.admissions m WHERE m.attachment_id=a.id AND m.source_hash=a.checksum_sha256)
       OR (p.enabled AND a.source_received_at>=p.enabled_since) THEN 'waiting' ELSE 'not_admitted' END
    WHEN p.enabled AND a.source_received_at>=p.enabled_since THEN 'waiting'
    ELSE 'not_admitted_metadata' END AS state
  FROM public.romax_opportunity_attachments a
  LEFT JOIN LATERAL (SELECT status FROM romax_extract_private.jobs j WHERE j.attachment_id=a.id AND j.source_hash=a.checksum_sha256
    ORDER BY j.created_at DESC,j.generation DESC LIMIT 1) j ON true
  WHERE a.organization_id=p_org AND a.opportunity_id=p_op ORDER BY a.id LIMIT 500) x;
 RETURN jsonb_build_object(
  'available',EXISTS(SELECT 1 FROM romax_automation_private.eligible_organizations
    WHERE organization_id=p_org),
  'enabled',romax_automation_private.is_on(p_org),'owner',owner,
  'since',CASE WHEN romax_automation_private.is_on(p_org) THEN p.enabled_since END,
  'alerts',romax_automation_private.alerts(p_org),'documents',docs);
END $$;

-- One call still stops everything, now including the policies.
CREATE OR REPLACE FUNCTION romax_extract_private.stop_reading(p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE revoked integer; switched integer; policies integer;
BEGIN
 IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'A reason is required' USING ERRCODE='22023'; END IF;
 UPDATE romax_extract_private.document_authorizations SET revoked_at=clock_timestamp(),revoked_reason=btrim(p_reason) WHERE revoked_at IS NULL;
 GET DIAGNOSTICS revoked=ROW_COUNT;
 UPDATE romax_extract_private.reading_switch SET enabled=false WHERE enabled;
 GET DIAGNOSTICS switched=ROW_COUNT;
 WITH off AS (UPDATE romax_automation_private.policies SET enabled=false,updated_at=clock_timestamp() WHERE enabled RETURNING organization_id)
 INSERT INTO romax_automation_private.policy_events(organization_id,action,reason) SELECT organization_id,'stopped',btrim(p_reason) FROM off;
 GET DIAGNOSTICS policies=ROW_COUNT;
 RETURN jsonb_build_object('authorizations_revoked',revoked,'switches_turned_off',switched,'policies_turned_off',policies);
END $$;

-- A production database accepts permanent services only after the operator writes this row by hand.
CREATE TABLE romax_runtime_private.permanent_marker(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 project_ref text NOT NULL CHECK(project_ref ~ '^([a-z]{20}|local)$')
);
ALTER TABLE romax_runtime_private.permanent_marker ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE romax_runtime_private.permanent_marker FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION romax_runtime_private.permanent() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$ SELECT project_ref FROM romax_runtime_private.permanent_marker $$;

-- Public entry points (the API exposes only this schema).
CREATE FUNCTION public.romax_runtime_permanent_marker() RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$ SELECT romax_runtime_private.permanent() $$;
CREATE FUNCTION public.romax_automation_set(p_org uuid,p_enabled boolean) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_automation_private.set_policy(p_org,p_enabled) $$;
CREATE FUNCTION public.romax_automation_admit(p_org uuid,p_op uuid,p_doc uuid,p_hash text) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_automation_private.admit(p_org,p_op,p_doc,p_hash) $$;
CREATE FUNCTION public.romax_automation_status(p_org uuid,p_op uuid) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_automation_private.status(p_org,p_op) $$;
CREATE FUNCTION public.romax_svc_sweep() RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 RETURN romax_automation_private.sweep();
EXCEPTION WHEN serialization_failure OR deadlock_detected THEN
 RAISE EXCEPTION '%',SQLERRM USING ERRCODE='P0001';
END $$;
CREATE FUNCTION public.romax_automation_heartbeat(p_service text,p_detail jsonb) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_automation_private.heartbeat(p_service,p_detail) $$;
CREATE FUNCTION public.romax_automation_mail_targets(p_org uuid,p_limit integer) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_automation_private.mail_targets(p_org,p_limit) $$;
CREATE FUNCTION public.romax_automation_candidates(p_org uuid,p_op uuid) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_automation_private.download_candidates(p_org,p_op) $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA romax_automation_private FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION romax_runtime_private.permanent(),public.romax_runtime_permanent_marker(),
 public.romax_automation_set(uuid,boolean),public.romax_automation_admit(uuid,uuid,uuid,text),
 public.romax_automation_status(uuid,uuid),public.romax_svc_sweep(),public.romax_automation_heartbeat(text,jsonb),
 public.romax_automation_mail_targets(uuid,integer),public.romax_automation_candidates(uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

GRANT USAGE ON SCHEMA romax_automation_private TO authenticated,service_role,romax_work_api;
GRANT EXECUTE ON FUNCTION romax_automation_private.set_policy(uuid,boolean),public.romax_automation_set(uuid,boolean),
 romax_automation_private.admit(uuid,uuid,uuid,text),public.romax_automation_admit(uuid,uuid,uuid,text),
 romax_automation_private.status(uuid,uuid),public.romax_automation_status(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION romax_automation_private.mail_targets(uuid,integer),public.romax_automation_mail_targets(uuid,integer),
 romax_automation_private.download_candidates(uuid,uuid),public.romax_automation_candidates(uuid,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION romax_automation_private.heartbeat(text,jsonb),public.romax_automation_heartbeat(text,jsonb)
 TO service_role,romax_work_api;
GRANT EXECUTE ON FUNCTION romax_automation_private.sweep(),public.romax_svc_sweep() TO romax_work_api;
GRANT EXECUTE ON FUNCTION romax_runtime_private.permanent(),public.romax_runtime_permanent_marker() TO romax_scan_api,romax_work_api;
