-- Repository-only candidate. Not applied to Cloud.
--
-- Server-side half of 20261218235900: the functions called with the server key that raise
-- SQLSTATE 40001. PostgREST repeats such a call without end; where the condition later
-- clears (a reservation or lease runs out, a slot frees up) a repetition then succeeds and
-- acts long after the caller gave up.
--
-- Same change as before: the refusal keeps code "40001" and its message, with HTTP 409, and
-- is raised as PGRST, which is not retried. Only the RAISE statements change. The original
-- statement stays in a comment so the rollback restores the exact previous definition.
--
-- Stops, changing nothing, if a function is not the reviewed version.
DO $patch$
DECLARE t record; def text; message text; pattern text; refusal text;
BEGIN
 FOR t IN SELECT * FROM (VALUES
  ('romax_docs_private.claim_downloads(uuid,uuid,uuid,timestamptz,uuid[])',
   'e49f6f5c6782a921f24eeb20b7165bb1',ARRAY['Download already reserved'],1),
  ('romax_docs_private.finish_download(uuid,uuid,uuid,timestamptz,uuid,uuid,text,bigint,text)',
   'f668bc1b656af88875c1a7703c51604c',ARRAY['Download reservation expired or superseded'],1),
  ('romax_docs_private.unscanned_access(uuid,uuid,uuid,uuid,boolean,boolean,uuid,text)',
   'abf9e7bba723ccdceecf6d4279de0b8b',ARRAY['Document changed'],1),
  ('public.romax_gmail_ai_apply_core(uuid,uuid,uuid,jsonb)',
   '84cbfa5e9f7337d6ccd71c592fac2925',ARRAY['lease lost'],2),
  ('public.romax_ai_shadow_add_items(uuid,uuid,uuid,jsonb,integer,integer,text,boolean)',
   'a4a752581f8bec262ba5de8484a72b9e',ARRAY['sampling moved meanwhile'],1),
  ('romax_extract_private.enqueue(uuid,uuid,uuid,uuid,text,text,uuid,boolean,boolean)',
   '6294dee97649930f38d331f05d86c5da',ARRAY['Extraction already active','Extraction queue limit'],2),
  ('romax_extract_private.claim(uuid,uuid,uuid)',
   'bf4a687ea842b48b0c00ef9747fe1569',ARRAY['Job not claimable','Worker concurrency limit'],2),
  ('romax_extract_private.finish(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb)',
   '527270a470983dbb6320e8022505f751',ARRAY['Source hash mismatch','Stale extraction lease'],2),
  ('romax_extract_private.cancel(uuid,uuid,uuid,uuid)',
   'f860d5607a39c7769e1cd84094c656a7',ARRAY['Job already terminal'],1),
  ('romax_extract_private.assert_source(romax_extract_private.jobs)',
   '0b8e2a4ccf9d913cd727c43d1b437fec',ARRAY['Source changed'],1)
 ) AS v(fn,reviewed,messages,times)
 LOOP
  IF (SELECT md5(replace(p.prosrc,E'\r','')) FROM pg_proc p WHERE p.oid=t.fn::regprocedure) IS DISTINCT FROM t.reviewed
  THEN RAISE EXCEPTION '% is not the reviewed version; nothing was changed',t.fn; END IF;
  def:=pg_get_functiondef(t.fn::regprocedure);
  IF regexp_count(def,'40001')<>t.times
  THEN RAISE EXCEPTION '% does not raise the conflict as expected; nothing was changed',t.fn; END IF;
  FOREACH message IN ARRAY t.messages LOOP
   pattern:='(RAISE EXCEPTION '''||message||'''\s+USING ERRCODE\s*=\s*''40001'';)';
   refusal:=format('RAISE SQLSTATE ''PGRST'' USING MESSAGE=%L,DETAIL=%L;',
    '{"code":"40001","message":"'||message||'","details":null,"hint":null}','{"status":409,"headers":{}}');
   def:=regexp_replace(def,pattern,refusal||' /*was \1*/','gi');
  END LOOP;
  IF regexp_count(def,'/\*was ')<>t.times
  THEN RAISE EXCEPTION '% does not raise the conflict as expected; nothing was changed',t.fn; END IF;
  EXECUTE def;
 END LOOP;
END $patch$;
