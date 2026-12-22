-- DOC-ORIGIN-02. Text taken from a reviewed proposal (service, scope, considerations, risks, missing information)
-- keeps WHERE it came from, as partidas already do (DOC-ORIGIN-01). Additive: one column with an empty default,
-- one check on write and one save function on top of v3. No existing row is changed and nothing is read from any
-- document. Requires 20261224120000. Rollback: supabase/rollback/20261225120000_romax_document_line_origin.sql

ALTER TABLE public.romax_opportunity_analyses
  ADD COLUMN document_sources jsonb NOT NULL DEFAULT '[]'::jsonb
  CONSTRAINT romax_opportunity_analyses_document_sources_chk
  CHECK (CASE WHEN jsonb_typeof(document_sources) = 'array'
              THEN jsonb_array_length(document_sources) <= 200 AND octet_length(document_sources::text) <= 400000
              ELSE false END);

-- Members can write this table directly under RLS, so the check lives on the table and not only in the function.
CREATE FUNCTION public.validate_romax_analysis_document_sources() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE s jsonb;
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.document_sources = '[]'::jsonb)
     OR (TG_OP = 'UPDATE' AND NEW.document_sources = OLD.document_sources
         AND NEW.organization_id = OLD.organization_id AND NEW.opportunity_id = OLD.opportunity_id) THEN
    RETURN NEW;
  END IF;
  -- Written once, on a current version. Stored origins are never edited, removed or added to an old version.
  IF TG_OP = 'UPDATE' AND NEW.document_sources IS DISTINCT FROM OLD.document_sources
     AND (OLD.document_sources <> '[]'::jsonb OR OLD.status = 'superseded') THEN
    RAISE EXCEPTION 'Stored document sources are not rewritten' USING ERRCODE = '22023';
  END IF;
  FOR s IN SELECT e FROM pg_catalog.jsonb_array_elements(NEW.document_sources) AS t(e) LOOP
    IF pg_catalog.jsonb_typeof(s) <> 'object'
       OR COALESCE(s->>'field','') NOT IN ('requested_service','scope_of_work','missing_information','technical_considerations','risks')
       OR COALESCE(pg_catalog.btrim(s->>'line'),'') = '' OR pg_catalog.char_length(s->>'line') > 4000
       OR COALESCE(s->>'attachment_id','') !~ '^[0-9a-f-]{36}$' OR COALESCE(s->>'run_id','') !~ '^[0-9a-f-]{36}$'
       OR COALESCE(s->>'candidate','') !~ '^[0-9]{1,3}$' THEN
      RAISE EXCEPTION 'Invalid document source' USING ERRCODE = '22023';
    END IF;
    IF NOT romax_extract_private.origin_is_reviewed(NEW.organization_id, NEW.opportunity_id,
         (s->>'attachment_id')::uuid, (s->>'run_id')::uuid, (s->>'candidate')::integer) THEN
      RAISE EXCEPTION 'Document origin not reviewed' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.validate_romax_analysis_document_sources() FROM PUBLIC, anon, service_role;

CREATE TRIGGER romax_opportunity_analyses_document_sources
BEFORE INSERT OR UPDATE ON public.romax_opportunity_analyses
FOR EACH ROW EXECUTE FUNCTION public.validate_romax_analysis_document_sources();

-- Signed-in users may only change the status of an analysis; v4 runs as the user, so it needs this one column too.
GRANT UPDATE (document_sources) ON TABLE public.romax_opportunity_analyses TO authenticated;

-- v3 does the whole save (permissions, items, versioning, locking). v4 only adds the sources in the same
-- transaction: to the new version, or to an identical current version that had none. It never replaces them.
CREATE FUNCTION public.romax_save_opportunity_analysis_v4(
  p_opportunity_id uuid,
  p_requested_service text,
  p_scope_of_work text,
  p_missing_information jsonb,
  p_technical_considerations jsonb,
  p_risks jsonb,
  p_items jsonb,
  p_document_sources jsonb
)
RETURNS TABLE(analysis_id uuid, version_number integer, created_new boolean)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  r record;
BEGIN
  IF p_document_sources IS NULL OR pg_catalog.jsonb_typeof(p_document_sources) <> 'array' THEN
    RAISE EXCEPTION 'Document sources must be an array' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.romax_save_opportunity_analysis_v3(p_opportunity_id, p_requested_service,
    p_scope_of_work, p_missing_information, p_technical_considerations, p_risks, p_items);
  IF p_document_sources <> '[]'::jsonb THEN
    UPDATE public.romax_opportunity_analyses a
      SET document_sources = p_document_sources
    WHERE a.id = r.analysis_id AND a.document_sources = '[]'::jsonb;
  END IF;
  RETURN QUERY SELECT r.analysis_id, r.version_number, r.created_new;
END;
$function$;

REVOKE ALL ON FUNCTION public.romax_save_opportunity_analysis_v4(uuid, text, text, jsonb, jsonb, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.romax_save_opportunity_analysis_v4(uuid, text, text, jsonb, jsonb, jsonb, jsonb, jsonb) TO authenticated;
