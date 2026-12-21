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
BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='romax_reader') THEN
  -- The creator of a role may administer it but does not inherit its privileges until it grants itself membership.
  GRANT romax_reader TO CURRENT_USER;
  DROP OWNED BY romax_reader;
  DROP ROLE romax_reader;
 END IF;
END $$;
COMMIT;
