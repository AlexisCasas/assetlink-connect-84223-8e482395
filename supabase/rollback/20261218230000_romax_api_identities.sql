-- Manual rollback of 20261218230000_romax_api_identities.
-- Run as the project owner, only after deciding to, and after the rollbacks of every later attachment migration.
-- Removes the API wrappers, the receipt signing keys table and the two API roles.
-- Not undone: the pgcrypto extension (it may have existed before) and any Auth user an operator created with these
-- roles (it stays, but can no longer reach anything). The signing secrets stored in signing_keys are deleted.
BEGIN;
DROP FUNCTION IF EXISTS public.romax_svc_source(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.romax_svc_record(uuid,uuid,uuid,text,bigint,text,text,text,text,text);
DROP FUNCTION IF EXISTS public.romax_svc_claim(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.romax_svc_finish(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb);
DROP FUNCTION IF EXISTS public.romax_svc_check(uuid,uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.romax_svc_read_open(uuid,uuid,uuid);
DROP TABLE IF EXISTS romax_scan_private.signing_keys;
DO $$
DECLARE r text;
BEGIN
 FOREACH r IN ARRAY ARRAY['romax_scan_api','romax_work_api'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
   -- The creator of a role may administer it but does not inherit its privileges until it grants itself membership.
   EXECUTE format('GRANT %I TO CURRENT_USER',r);
   EXECUTE format('DROP OWNED BY %I',r);
   EXECUTE format('DROP ROLE %I',r);
  END IF;
 END LOOP;
END $$;
COMMIT;
