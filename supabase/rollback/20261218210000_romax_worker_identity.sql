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
DECLARE r text; s text;
BEGIN
 -- Only privileges are involved (these roles own nothing): take them back one schema at a time, then drop the role.
 FOREACH r IN ARRAY ARRAY['romax_worker'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
   FOREACH s IN ARRAY ARRAY['public','storage','romax_scan_private','romax_runtime_private','romax_extract_private'] LOOP
    IF to_regnamespace(s) IS NOT NULL THEN
     EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA %I FROM %I',s,r);
     EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM %I',s,r);
     EXECUTE format('REVOKE ALL ON SCHEMA %I FROM %I',s,r);
    END IF;
   END LOOP;
   EXECUTE format('DROP ROLE %I',r);
  END IF;
 END LOOP;
END $$;
-- Fails (and rolls back) if anything of a later migration is still in the schema.
DROP SCHEMA romax_runtime_private;
COMMIT;
