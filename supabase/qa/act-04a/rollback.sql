-- Disposable database only: removes the pilot objects before the older rollback scripts run.
drop function public.romax_gmail_ai_pilot_start(uuid,integer,integer,integer,date[]);
drop function public.romax_gmail_ai_pilot_stop(uuid);
drop function public.romax_gmail_ai_pilot_gate(uuid,text,text);
drop function public.romax_gmail_ai_pilot_expiry(timestamptz,integer,date[]);
drop table public.romax_gmail_ai_pilots;
