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
DECLARE r text; s text;
BEGIN
 -- Only privileges are involved (these roles own nothing): take them back one schema at a time, then drop the role.
 FOREACH r IN ARRAY ARRAY['romax_scan_api','romax_work_api'] LOOP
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
