-- Manual rollback of 20261223120000_romax_historical_reference. Only removes what the migration added.
-- It deletes the reference decisions recorded so far. Analyses already saved keep their items; the origin
-- pointers stay in the items' source_reference column (harmless text) and quotations are not affected.
BEGIN;
DROP FUNCTION IF EXISTS public.romax_save_opportunity_analysis_v3(uuid,text,text,jsonb,jsonb,jsonb,jsonb);
DROP FUNCTION IF EXISTS public.romax_quote_reference_decide(uuid,uuid,integer,uuid,text,text);
DROP VIEW IF EXISTS public.romax_quote_reference_current;
DROP TABLE IF EXISTS public.romax_quote_reference_decisions;
COMMIT;
