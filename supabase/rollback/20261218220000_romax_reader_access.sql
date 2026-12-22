-- Manual rollback of 20261218220000_romax_reader_access.
-- Run as the project owner, only after deciding to, and after the rollbacks of every later attachment migration.
-- Removes the one-file Storage policies, the read grants and the reader role.
-- After this nobody can fetch a quarantined file except the project's own service key.
-- The short read permissions recorded in read_grants are deleted.
BEGIN;
DROP POLICY IF EXISTS romax_reader_one_file ON storage.objects;
DROP POLICY IF EXISTS romax_reader_bucket ON storage.buckets;
DROP FUNCTION IF EXISTS public.romax_read_open(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.romax_read_close(uuid);
DROP FUNCTION IF EXISTS romax_runtime_private.open_read(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS romax_runtime_private.close_read(uuid);
DROP FUNCTION IF EXISTS romax_runtime_private.may_read(text);
DROP TABLE IF EXISTS romax_runtime_private.read_grants;
DO $$
DECLARE r text; s text;
BEGIN
 -- Only privileges are involved (these roles own nothing): take them back one schema at a time, then drop the role.
 FOREACH r IN ARRAY ARRAY['romax_reader'] LOOP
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
COMMIT;
