-- Disposable database only. The older suites exercise the engine itself, without pilot limits.
-- Run after supabase/qa/act-04a/test.sql and concurrency.sh, which use the real gate.
create or replace function public.romax_gmail_ai_pilot_gate(p_org uuid,p_action text,p_sender text)
returns text language sql security invoker set search_path='' as $$ select null::text $$;
