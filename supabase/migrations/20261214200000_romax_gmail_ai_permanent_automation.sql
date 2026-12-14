-- ACT-05: automatic creation and linking without an expiry date. Requires 20261214190000.
-- Turns nothing on: an operator starts it, and the auto_actions_enabled switch stays separate.
-- A period is either bounded (a pilot: days, expiry and total all set) or permanent (all three
-- empty). The daily limit is always required. The gate already treats an empty expiry or total as
-- "no limit", because a comparison with null is not true.
alter table public.romax_gmail_ai_pilots
  alter column business_days drop not null,
  alter column expires_at drop not null,
  alter column total_limit drop not null,
  add constraint romax_gmail_ai_pilots_shape check (num_nulls(business_days,expires_at,total_limit) in (0,3));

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
    -- Today's creations count even if the period was restarted today, for example to change the
    -- daily limit. The total still counts from the start of the period.
    select count(*) filter (where d.created_at>=v_pilot.starts_at),
        count(*) filter (where (d.created_at at time zone 'America/Lima')::date
          =(clock_timestamp() at time zone 'America/Lima')::date)
      into v_total,v_today from public.romax_gmail_ai_decisions d
      where d.organization_id=p_org and d.action='create';
    if v_total>=v_pilot.total_limit then return 'pilot_total_limit'; end if;
    if v_today>=v_pilot.daily_limit then return 'pilot_daily_limit'; end if;
  end if;
  return null;
end $$;

-- Operator only (SQL editor). Closes the current period and opens one without expiry or total, under
-- the engine's lock. Calling it again changes the daily limit. pilot_stop stops it like a pilot.
create function public.romax_gmail_ai_automation_start(p_org uuid,p_daily_limit integer)
returns timestamptz language plpgsql security invoker set search_path='' as $$
declare v_now timestamptz;
begin
  if p_daily_limit is null then raise exception 'daily limit required' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('romax_gmail_ai:'||p_org::text,0));
  perform 1 from public.organizations o
    where o.id=p_org and o.organization_type='provider_company' and o.status='active';
  if not found then raise exception 'Provider inactive' using errcode='42501'; end if;
  v_now:=clock_timestamp();
  update public.romax_gmail_ai_pilots set stopped_at=v_now where organization_id=p_org and stopped_at is null;
  insert into public.romax_gmail_ai_pilots(organization_id,daily_limit,starts_at,created_at)
    values(p_org,p_daily_limit,v_now,v_now);
  return v_now;
end $$;

revoke all on function public.romax_gmail_ai_automation_start(uuid,integer) from public,anon,authenticated,service_role;
