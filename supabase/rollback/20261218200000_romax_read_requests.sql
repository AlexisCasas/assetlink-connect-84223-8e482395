-- Manual rollback of 20261218200000_romax_read_requests.
-- Run as the project owner, only after deciding to, and after the rollbacks of every later attachment migration.
-- Removes the owner's "request one reading" function and the per-organization switch.
-- Jobs already queued, their runs and any published proposals stay: they belong to the earlier extraction migration.
-- The switch rows are deleted, which is the same as turning reading off everywhere.
BEGIN;
DROP FUNCTION IF EXISTS public.romax_extract_request_read(uuid,uuid,uuid,uuid,boolean,boolean);
DROP FUNCTION IF EXISTS romax_extract_private.request_read(uuid,uuid,uuid,uuid,boolean,boolean);
DROP TABLE IF EXISTS romax_extract_private.reading_switch;
COMMIT;
