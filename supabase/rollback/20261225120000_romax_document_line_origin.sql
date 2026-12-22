-- Rollback of DOC-ORIGIN-02. Turn VITE_ROMAX_DOCUMENT_LINE_ORIGIN_ENABLED off first.
-- Refuses to delete stored origins: export them and clear the guard on purpose if that is really wanted.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.romax_opportunity_analyses WHERE document_sources <> '[]'::jsonb)
     AND current_setting('romax.drop_document_sources', true) IS DISTINCT FROM 'yes' THEN
    RAISE EXCEPTION 'Stored document sources exist; set romax.drop_document_sources=yes to delete them';
  END IF;
END $$;
DROP FUNCTION public.romax_save_opportunity_analysis_v4(uuid, text, text, jsonb, jsonb, jsonb, jsonb, jsonb);
DROP TRIGGER romax_opportunity_analyses_document_sources ON public.romax_opportunity_analyses;
DROP FUNCTION public.validate_romax_analysis_document_sources();
ALTER TABLE public.romax_opportunity_analyses DROP COLUMN document_sources;
COMMIT;
