-- After rollback_keep_data.sql: the earlier functions are back and nothing was dropped.
\set ON_ERROR_STOP on
do $$ begin
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='public.romax_gmail_ai_apply(uuid,uuid,uuid,jsonb)'::regprocedure)<>'0736f46e653ceb2598169a765e46b557'
    or (select md5(replace(prosrc,chr(13),'')) from pg_proc where oid='public.romax_gmail_ai_sender_feedback(uuid,text)'::regprocedure)<>'1d46a8794232ec5c7db69c1ab3ec83ac'
    then raise exception 'earlier functions not restored'; end if;
  if to_regclass('public.romax_gmail_ai_messages') is null or to_regclass('public.romax_gmail_ai_corrections') is null
    then raise exception 'a table was dropped'; end if;
  if has_function_privilege('authenticated','public.romax_commercial_confirmation_correct(uuid,uuid,text,text,text)','execute') then raise exception 'correction still open'; end if;
end $$;
\echo ROMAX_GMAIL_V2_KEEP_DATA_ROLLBACK=PASS
