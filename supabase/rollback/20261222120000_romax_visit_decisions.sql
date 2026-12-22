-- Manual rollback of 20261222120000_romax_visit_decisions.
-- The migration only adds objects, so the rollback only removes them. Nothing that existed before is touched.
-- Run as the project owner, only after deciding to. It deletes the visit decisions recorded so far
-- (they cannot be edited or deleted one by one); requests, quotations and statuses are not affected.
BEGIN;
DROP FUNCTION IF EXISTS public.romax_visit_decide(uuid,uuid,integer,uuid,text,text,text,jsonb,text);
DROP VIEW IF EXISTS public.romax_visit_current;
DROP TABLE IF EXISTS public.romax_visit_decisions;
COMMIT;
