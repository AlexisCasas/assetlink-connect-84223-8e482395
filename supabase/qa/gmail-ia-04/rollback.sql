-- Removes GMAIL-IA-04. Unschedule first (supabase/ops/gmail-ia-04/unschedule.sql). Run history is operational and is dropped.
\set ON_ERROR_STOP on
begin;
drop function public.romax_gmail_ai_run_end(uuid,uuid,text,text,integer,integer,boolean,boolean,jsonb);
drop function public.romax_gmail_ai_run_begin(uuid);
drop table public.romax_gmail_ai_runs;
alter table public.romax_gmail_ai_settings drop column sync_enabled, drop column classification_enabled;
commit;
