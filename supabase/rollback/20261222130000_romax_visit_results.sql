-- Manual rollback of 20261222130000_romax_visit_results. Only removes what the migration added.
-- It deletes the visit results recorded so far; analyses, quotations and statuses are not affected.
BEGIN;
DROP FUNCTION IF EXISTS public.romax_visit_result_record(uuid,uuid,integer,uuid,date,text,text,text,text,jsonb);
DROP VIEW IF EXISTS public.romax_visit_results_current;
DROP TABLE IF EXISTS public.romax_visit_results;
COMMIT;
