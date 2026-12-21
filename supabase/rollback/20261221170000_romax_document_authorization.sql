-- Manual rollback of 20261221170000_romax_document_authorization.
-- Run as the project owner. WARNING: removing the gate removes the "one document only" limit.
-- Do it only with reading off (no reading_switch row enabled) and the services stopped.
-- The authorization history is deleted with the table; export it first if it must be kept.
BEGIN;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM romax_extract_private.document_authorizations)
  AND coalesce(current_setting('romax.allow_authorization_loss',true),'')<>'yes'
 THEN RAISE EXCEPTION 'Authorization history exists; export it, then SET romax.allow_authorization_loss=''yes'' in this session' USING ERRCODE='55000'; END IF;
END $$;
DROP TRIGGER IF EXISTS gate_run_insert ON romax_extract_private.runs;
DROP TRIGGER IF EXISTS gate_job_claim ON romax_extract_private.jobs;
DROP TRIGGER IF EXISTS gate_job_insert ON romax_extract_private.jobs;
DROP FUNCTION IF EXISTS romax_extract_private.stop_reading(text);
DROP FUNCTION IF EXISTS romax_extract_private.gate_run_insert();
DROP FUNCTION IF EXISTS romax_extract_private.gate_job_claim();
DROP FUNCTION IF EXISTS romax_extract_private.gate_job_insert();
DROP FUNCTION IF EXISTS romax_extract_private.require_authorization(uuid,uuid,text,boolean);
DROP TRIGGER IF EXISTS authorization_append_only ON romax_extract_private.document_authorizations;
DROP TABLE IF EXISTS romax_extract_private.document_authorizations;
DROP FUNCTION IF EXISTS romax_extract_private.authorization_append_only();
DROP TABLE IF EXISTS romax_extract_private.document_gate;
COMMIT;
