-- Manual rollback of 20261218210000_romax_worker_identity.
-- Run as the project owner, only after deciding to, and after the rollbacks of every later attachment migration.
-- Removes the worker role, the waiting-jobs list and the test marker.
-- The marker row (if a test database added one) is deleted.
BEGIN;
DROP FUNCTION IF EXISTS public.romax_extract_pending(integer);
DROP FUNCTION IF EXISTS romax_extract_private.pending(integer);
DROP FUNCTION IF EXISTS public.romax_runtime_marker();
DROP FUNCTION IF EXISTS romax_runtime_private.marker();
DROP TABLE IF EXISTS romax_runtime_private.test_marker;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='romax_worker') THEN
  -- The creator of a role may administer it but does not inherit its privileges until it grants itself membership.
  GRANT romax_worker TO CURRENT_USER;
  DROP OWNED BY romax_worker;
  DROP ROLE romax_worker;
 END IF;
END $$;
-- Fails (and rolls back) if anything of a later migration is still in the schema.
DROP SCHEMA romax_runtime_private;
COMMIT;
