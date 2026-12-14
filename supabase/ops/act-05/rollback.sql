-- ACT-05 rollback. Stops permanent automation, keeps every period as history and restores the
-- pilot-only rules. A bounded pilot in force is left as it is. Run as the operator.
begin;
select public.romax_gmail_ai_pilot_stop(p.organization_id)
  from (select distinct organization_id from public.romax_gmail_ai_pilots
        where expires_at is null and stopped_at is null) p;
update public.romax_gmail_ai_pilots set
  business_days=1, total_limit=0,
  expires_at=greatest(coalesce(stopped_at,clock_timestamp()),starts_at+interval '1 second')
  where expires_at is null;
alter table public.romax_gmail_ai_pilots
  drop constraint romax_gmail_ai_pilots_shape,
  alter column business_days set not null,
  alter column expires_at set not null,
  alter column total_limit set not null;
drop function public.romax_gmail_ai_automation_start(uuid,integer);

-- Null means allowed. Called by the engine while it holds the organization lock, so counts are exact.
create or replace function public.romax_gmail_ai_pilot_gate(p_org uuid,p_action text,p_sender text)
returns text language plpgsql volatile security invoker set search_path='' as $$
declare
  v_pilot public.romax_gmail_ai_pilots%rowtype;
  v_address text:=lower(trim(coalesce(p_sender,'')));
  v_total integer; v_today integer;
begin
  select * into v_pilot from public.romax_gmail_ai_pilots p
    where p.organization_id=p_org order by p.created_at desc,p.id limit 1;
  if not found or v_pilot.starts_at>clock_timestamp() then return 'pilot_not_started'; end if;
  if v_pilot.stopped_at is not null then return 'pilot_stopped'; end if;
  if clock_timestamp()>=v_pilot.expires_at then return 'pilot_expired'; end if;
  -- Anyone a person has ever dismissed or discarded goes to a person during the pilot.
  if v_address<>'' and (
    exists(select 1 from public.romax_gmail_ai_alert_resolutions h
      join public.romax_gmail_ai_alerts a on a.organization_id=h.organization_id and a.id=h.alert_id
      where h.organization_id=p_org and h.action='dismiss' and lower(a.sender_email)=v_address)
    or exists(select 1 from public.romax_gmail_ai_corrections c
      join public.romax_opportunities o on o.organization_id=c.organization_id and o.id=c.opportunity_id
      where c.organization_id=p_org and c.action='discard' and lower(o.sender_email)=v_address)
    or exists(select 1 from public.romax_opportunities o
      where o.organization_id=p_org and o.status='discarded' and lower(o.sender_email)=v_address)
  ) then return 'pilot_dismissed_sender'; end if;
  if p_action='create' then
    select count(*),count(*) filter (where (d.created_at at time zone 'America/Lima')::date
        =(clock_timestamp() at time zone 'America/Lima')::date)
      into v_total,v_today from public.romax_gmail_ai_decisions d
      where d.organization_id=p_org and d.action='create' and d.created_at>=v_pilot.starts_at;
    if v_total>=v_pilot.total_limit then return 'pilot_total_limit'; end if;
    if v_today>=v_pilot.daily_limit then return 'pilot_daily_limit'; end if;
  end if;
  return null;
end $$;
commit;
