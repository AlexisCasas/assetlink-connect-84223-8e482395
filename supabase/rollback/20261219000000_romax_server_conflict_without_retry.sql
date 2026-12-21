-- Restores the functions of 20261219000000_romax_server_conflict_without_retry.sql
-- exactly as they were, including the endless retries. Run as their owner.
DO $undo$
DECLARE t record;
BEGIN
 FOR t IN SELECT * FROM (VALUES
  ('romax_docs_private.claim_downloads(uuid,uuid,uuid,timestamptz,uuid[])',
   'e49f6f5c6782a921f24eeb20b7165bb1'),
  ('romax_docs_private.finish_download(uuid,uuid,uuid,timestamptz,uuid,uuid,text,bigint,text)',
   'f668bc1b656af88875c1a7703c51604c'),
  ('romax_docs_private.unscanned_access(uuid,uuid,uuid,uuid,boolean,boolean,uuid,text)',
   'abf9e7bba723ccdceecf6d4279de0b8b'),
  ('public.romax_gmail_ai_apply_core(uuid,uuid,uuid,jsonb)',
   '84cbfa5e9f7337d6ccd71c592fac2925'),
  ('public.romax_ai_shadow_add_items(uuid,uuid,uuid,jsonb,integer,integer,text,boolean)',
   'a4a752581f8bec262ba5de8484a72b9e'),
  ('romax_extract_private.enqueue(uuid,uuid,uuid,uuid,text,text,uuid,boolean,boolean)',
   '6294dee97649930f38d331f05d86c5da'),
  ('romax_extract_private.claim(uuid,uuid,uuid)',
   'bf4a687ea842b48b0c00ef9747fe1569'),
  ('romax_extract_private.finish(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb)',
   '527270a470983dbb6320e8022505f751'),
  ('romax_extract_private.cancel(uuid,uuid,uuid,uuid)',
   'f860d5607a39c7769e1cd84094c656a7'),
  ('romax_extract_private.assert_source(romax_extract_private.jobs)',
   '0b8e2a4ccf9d913cd727c43d1b437fec')
 ) AS v(fn,reviewed)
 LOOP
  EXECUTE regexp_replace(pg_get_functiondef(t.fn::regprocedure),
   'RAISE SQLSTATE ''PGRST''[^\n]*?/\*was (.*?)\*/','\1','g');
  IF (SELECT md5(replace(p.prosrc,E'\r','')) FROM pg_proc p WHERE p.oid=t.fn::regprocedure) IS DISTINCT FROM t.reviewed
  THEN RAISE EXCEPTION '% was not restored to the reviewed version; nothing was changed',t.fn; END IF;
 END LOOP;
END $undo$;
