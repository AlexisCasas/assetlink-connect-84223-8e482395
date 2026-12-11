-- HIST-01A data step: ROMAX business attestation of its 25 imported sales.
--
-- NOT a migration. It depends on real rows that only exist in the ROMAX database,
-- so a clean install must never run it. It was already executed in Cloud as part
-- of the original version of migration 20261205231437; do not run it there again
-- unless an operator is restoring that database.
--
-- Safe to repeat: existing attestations are left untouched. Refuses (and writes
-- nothing) unless the source batch holds exactly 25 rows.
-- Does not change commercial_status, price_review, line review, totals or PDFs.
DO $$
DECLARE
  v_org uuid := 'a76fb740-78cf-4ed5-97dd-1e1e24fcab68';
  v_source integer;
BEGIN
  SELECT count(*) INTO v_source FROM public.commercial_quote_history
   WHERE organization_id = v_org AND import_batch IS NOT NULL;
  IF v_source <> 25 THEN
    RAISE EXCEPTION 'HIST01 source batch must contain 25 rows (found %); refusing partial attestation', v_source;
  END IF;

  INSERT INTO public.commercial_quote_sale_confirmations
    (organization_id, history_id, attestation_source)
  SELECT organization_id, id,
    'ROMAX commercial confirmation provided in project conversation on 2026-12-05; document extraction independently pending verification'
  FROM public.commercial_quote_history
  WHERE organization_id = v_org AND import_batch IS NOT NULL
  ON CONFLICT (organization_id, history_id) DO NOTHING;
END $$;
