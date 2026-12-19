-- Repository-only candidate. Not applied to Cloud.
--
-- PostgREST retries, without end, a call that fails with SQLSTATE 40001. Four functions
-- that signed-in users call raise it to say "someone else changed this first", which will
-- never stop being true for that call.
--
-- The refusal keeps its code ("40001") and message in the API answer, now with HTTP 409,
-- but is raised as PGRST (PostgREST custom error), which is not retried. SQL callers see
-- SQLSTATE PGRST. Only the RAISE statement changes: signature, owner, grants, locks and the
-- version comparison stay as they are. The original statement is kept in a comment so the
-- rollback restores the exact previous definition.
--
-- Stops, changing nothing, if a function is not the reviewed version.
DO $patch$
DECLARE t record; def text; pattern text; refusal text;
BEGIN
 FOR t IN SELECT * FROM (VALUES
  ('public.romax_save_quote_draft(uuid,integer,jsonb,boolean)',
   'd2552bf1c603fcfd05d40237b39fc97e','Quotation version changed; reload before saving',1),
  ('romax_sol2_private.save_review_core(uuid,uuid,integer,uuid,jsonb,uuid,jsonb)',
   '4f7aa2bbf009a39cbb035a1f0abf1499','Review revision conflict',1),
  ('romax_extract_private.review_human(uuid,uuid,uuid,integer,uuid,integer,integer,uuid,text,jsonb,text,boolean)',
   'aaf902a970399f182af8f12e9cd54ffe','Review version conflict',1),
  ('public.update_facility_management_internal_work_order_schedule(uuid,uuid,text,timestamptz,timestamptz,text,timestamptz,timestamptz)',
   '8bf43b18e97301ac8ed977de19982242','Work order planning changed; reload before saving',2)
 ) AS v(fn,reviewed,message,times)
 LOOP
  IF (SELECT md5(replace(p.prosrc,E'\r','')) FROM pg_proc p WHERE p.oid=t.fn::regprocedure) IS DISTINCT FROM t.reviewed
  THEN RAISE EXCEPTION '% is not the reviewed version; nothing was changed',t.fn; END IF;
  def:=pg_get_functiondef(t.fn::regprocedure);
  pattern:='(RAISE EXCEPTION '''||t.message||'''\s+USING ERRCODE\s*=\s*''40001'';)';
  IF regexp_count(def,pattern)<>t.times OR regexp_count(def,'40001')<>t.times
  THEN RAISE EXCEPTION '% does not raise the conflict as expected; nothing was changed',t.fn; END IF;
  refusal:=format('RAISE SQLSTATE ''PGRST'' USING MESSAGE=%L,DETAIL=%L;',
   '{"code":"40001","message":"'||t.message||'","details":null,"hint":null}','{"status":409,"headers":{}}');
  EXECUTE regexp_replace(def,pattern,refusal||' /*was \1*/','g');
 END LOOP;
END $patch$;
