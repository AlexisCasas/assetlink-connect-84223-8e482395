-- Removes the GMAIL-IA foundation. Only valid while it holds no data: once the engine has
-- recorded decisions, roll back by switching automation OFF instead of dropping the audit.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if exists(select 1 from public.romax_gmail_ai_queue) or exists(select 1 from public.romax_gmail_ai_decisions) then
    raise exception 'GMAIL-IA holds data; disable automation instead of dropping it';
  end if;
end $$;
drop function public.romax_gmail_ai_release(uuid,uuid,uuid,integer);
drop function public.romax_gmail_ai_settle(uuid,uuid,text,text,integer,integer,numeric);
drop function public.romax_gmail_ai_reserve(uuid,uuid,text,text,numeric,numeric,numeric);
drop table public.romax_gmail_ai_usage;
drop function public.romax_gmail_ai_ingest(uuid,text,timestamptz,bigint,jsonb,jsonb);
drop function public.romax_gmail_ai_sender_trusted(uuid,uuid,text,text,boolean);
drop table public.romax_gmail_ai_cursors;
drop trigger romax_gmail_ai_queue_trace on public.romax_gmail_ai_queue;
drop function public.romax_gmail_ai_trace();
drop function public.romax_gmail_ai_requeue(uuid,uuid,uuid);
drop function public.romax_gmail_ai_apply(uuid,uuid,uuid,jsonb);
drop function public.romax_gmail_ai_match(uuid,text,text[]);
drop function public.romax_gmail_ai_ref(text);
drop function public.romax_gmail_ai_claim(uuid,integer);
drop function public.romax_gmail_ai_finish(uuid,uuid,uuid,boolean,text);
drop function public.romax_gmail_ai_enqueue(uuid,text,text);
drop table public.romax_gmail_ai_queue_events;
drop table public.romax_gmail_ai_decisions;
drop table public.romax_gmail_ai_recoveries;
drop table public.romax_gmail_ai_alerts;
drop table public.romax_gmail_ai_settings;
drop table public.romax_gmail_ai_queue;
commit;
