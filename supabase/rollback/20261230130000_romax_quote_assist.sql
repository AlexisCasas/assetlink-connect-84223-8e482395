-- Rollback of QUOTE-ASSIST-01. Turn ROMAX_QUOTE_ASSIST_ENABLED off first.
-- Drops the authorizations and the call history; export them before if they must be kept.
DROP FUNCTION IF EXISTS public.romax_quote_assist_reserve(uuid,uuid,uuid,text,text,text,text,numeric);
DROP FUNCTION IF EXISTS public.romax_quote_assist_settle(uuid,uuid,text,text,integer,integer,numeric);
DROP TABLE IF EXISTS public.romax_quote_assist_calls;
DROP TABLE IF EXISTS public.romax_quote_assist_authorizations;
