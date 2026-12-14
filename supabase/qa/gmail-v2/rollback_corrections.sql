-- Refuses once people have corrected something: the audit trail is not destroyed.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if exists(select 1 from public.romax_gmail_ai_corrections) then
    raise exception 'GMAIL-V2-04 holds human corrections; keep the table and switch automatic creation off instead';
  end if;
end $$;
create or replace function public.romax_gmail_ai_sender_feedback(p_org uuid,p_sender text)
returns text language sql stable security invoker set search_path='' as $$
  with s as (select lower(trim(coalesce(p_sender,''))) as address),
  decided as (
    select h.action,h.corrected_intent from public.romax_gmail_ai_alert_resolutions h
    join public.romax_gmail_ai_alerts a on a.organization_id=h.organization_id and a.id=h.alert_id, s
    where h.organization_id=p_org and lower(a.sender_email)=s.address
  )
  select case
    when (select address from s)='' then 'none'
    when exists(select 1 from decided where action<>'dismiss' or corrected_intent not in ('promotion','spam','other'))
      or exists(select 1 from public.romax_opportunities o, s where o.organization_id=p_org and lower(o.sender_email)=s.address)
      or exists(select 1 from public.romax_gmail_ai_exclusions x, s
        where x.organization_id=p_org and x.recovered_at is not null and lower(x.sender_email)=s.address)
      then 'commercial'
    -- One dismissal can be a mistake; two agree.
    when (select count(*) from decided)>=2 then 'noncommercial'
    else 'none' end
$$;
drop function public.romax_commercial_confirmation_correct(uuid,uuid,text,text,text);
drop table public.romax_gmail_ai_corrections;
commit;
