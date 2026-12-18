-- Repository-only candidate. Not applied to Cloud.
-- Lets the signed-in owner ask for ONE attachment to be read. It only queues a
-- job: the scan receipt is still required to claim it or to save anything.
-- Off by default: no row in reading_switch, and no application role can add one.

CREATE TABLE romax_extract_private.reading_switch(
 organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false
);
ALTER TABLE romax_extract_private.reading_switch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE romax_extract_private.reading_switch FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION romax_extract_private.request_read(p_org uuid,p_op uuid,p_doc uuid,p_request uuid,p_ack boolean,p_retry boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); s jsonb; parser text; limits text; config text;
 j romax_extract_private.jobs%ROWTYPE; earlier romax_extract_private.receipts%ROWTYPE;
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 IF p_retry IS NULL OR p_request IS NULL OR p_ack IS DISTINCT FROM true THEN RAISE EXCEPTION 'Invalid extraction request' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(734812946::bigint);
 -- Permission first, so a stranger learns nothing about the switch or the file.
 PERFORM romax_extract_private.assert_scope(p_org,p_op,actor,true);
 IF NOT EXISTS(SELECT 1 FROM romax_extract_private.reading_switch WHERE organization_id=p_org AND enabled)
 THEN RAISE EXCEPTION 'Reading is disabled' USING ERRCODE='55000'; END IF;
 s:=romax_extract_private.source(p_org,p_op,p_doc);
 IF EXISTS(SELECT 1 FROM romax_scan_private.receipts WHERE source_hash=s->>'hash' AND verdict='infected')
 THEN RAISE EXCEPTION 'Source blocked by antivirus' USING ERRCODE='55000'; END IF;
 -- The browser chooses neither the reader nor its limits. Keep equal to PROFILES in attachment_pipeline.py.
 CASE s->>'mime'
  WHEN 'application/pdf' THEN parser:='pdf-restricted-v2'; limits:='10m:40m:100:1000:500';
  WHEN 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' THEN parser:='xlsx-restricted-v2'; limits:='10m:40m:20:50000:500';
  WHEN 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' THEN parser:='docx-restricted-v2'; limits:='10m:40m:1000:500';
  WHEN 'text/plain' THEN parser:='txt-restricted-v2'; limits:='10m:40m:1000:500';
  ELSE RAISE EXCEPTION 'Source not eligible' USING ERRCODE='22023';
 END CASE;
 config:=encode(sha256(convert_to(parser||':'||limits,'UTF8')),'hex');
 -- Repeating one request returns its first answer, even after the job ended.
 SELECT * INTO earlier FROM romax_extract_private.receipts WHERE organization_id=p_org AND actor_id=actor AND request_id=p_request;
 IF NOT FOUND THEN
  SELECT * INTO j FROM romax_extract_private.jobs WHERE attachment_id=p_doc AND source_hash=s->>'hash' AND parser_version=parser AND config_hash=config
  ORDER BY generation DESC LIMIT 1;
  -- Only a technical failure or a cancellation can be tried again; a rejection cannot.
  IF p_retry AND (j.id IS NULL OR NOT (j.status='cancelled' OR (j.status='failed' AND j.error_code IN ('worker_error','timeout','lease_expired'))))
  THEN RAISE EXCEPTION 'Retry not allowed' USING ERRCODE='22023'; END IF;
 END IF;
 RETURN romax_extract_private.enqueue(p_org,p_op,actor,p_doc,parser,config,p_request,true,p_retry);
END $$;
REVOKE ALL ON FUNCTION romax_extract_private.request_read(uuid,uuid,uuid,uuid,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION romax_extract_private.request_read(uuid,uuid,uuid,uuid,boolean,boolean) TO authenticated;
CREATE FUNCTION public.romax_extract_request_read(p_org uuid,p_op uuid,p_doc uuid,p_request uuid,p_ack boolean,p_retry boolean) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT romax_extract_private.request_read(p_org,p_op,p_doc,p_request,p_ack,p_retry) $$;
REVOKE ALL ON FUNCTION public.romax_extract_request_read(uuid,uuid,uuid,uuid,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.romax_extract_request_read(uuid,uuid,uuid,uuid,boolean,boolean) TO authenticated;
