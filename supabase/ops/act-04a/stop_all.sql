-- ACT-04A rollback: switch automatic actions off and close every pilot. Nothing is deleted.
begin;
select public.romax_gmail_ai_pilot_stop(organization_id) from public.romax_gmail_ai_settings;
commit;
