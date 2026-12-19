-- Manual rollback of 20261218235900. Brings back the previous definitions, and with them
-- the endless retries. Run as the project owner, only after deciding to.
DO $rollback$
DECLARE t record; def text;
BEGIN
 FOR t IN SELECT * FROM (VALUES
  ('public.romax_save_quote_draft(uuid,integer,jsonb,boolean)','d2552bf1c603fcfd05d40237b39fc97e'),
  ('romax_sol2_private.save_review_core(uuid,uuid,integer,uuid,jsonb,uuid,jsonb)','4f7aa2bbf009a39cbb035a1f0abf1499'),
  ('romax_extract_private.review_human(uuid,uuid,uuid,integer,uuid,integer,integer,uuid,text,jsonb,text,boolean)',
   'aaf902a970399f182af8f12e9cd54ffe'),
  ('public.update_facility_management_internal_work_order_schedule(uuid,uuid,text,timestamptz,timestamptz,text,timestamptz,timestamptz)',
   '8bf43b18e97301ac8ed977de19982242')
 ) AS v(fn,previous)
 LOOP
  def:=regexp_replace(pg_get_functiondef(t.fn::regprocedure),
   'RAISE SQLSTATE ''PGRST''[^\n]*?/\*was (.*?)\*/','\1','g');
  EXECUTE def;
  IF (SELECT md5(replace(p.prosrc,E'\r','')) FROM pg_proc p WHERE p.oid=t.fn::regprocedure) IS DISTINCT FROM t.previous
  THEN RAISE EXCEPTION '% would not return to the previous version; nothing was changed',t.fn; END IF;
 END LOOP;
END $rollback$;
