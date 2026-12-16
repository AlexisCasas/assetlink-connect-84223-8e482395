-- ROMAX-RESP-01A: commercial responsible of a request and the reason an expired one was not quoted.
-- Requires 20261128164558 (opportunity tenant key and request revisions). Additive and append only:
-- no backfill, no change to existing rows, policies, functions or schedules. Not applied to Cloud.
-- This is the commercial responsible, unrelated to the technician of a visit or work order.

create table public.romax_responsible_events (
  organization_id uuid not null,
  opportunity_id uuid not null,
  revision integer not null check (revision > 0),
  -- null means "left without responsible".
  member_id uuid references public.organization_members(id) on delete restrict,
  member_name text check (length(member_name) <= 320),
  note text not null check (length(note) <= 500),
  actor_id uuid not null,
  actor_name text not null check (length(actor_name) <= 320),
  request_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, opportunity_id, revision),
  unique (organization_id, opportunity_id, actor_id, request_id),
  foreign key (organization_id, opportunity_id) references public.romax_opportunities(organization_id, id) on delete restrict,
  check ((member_id is null) = (member_name is null))
);

create table public.romax_not_quoted_events (
  organization_id uuid not null,
  opportunity_id uuid not null,
  revision integer not null check (revision > 0),
  action text not null check (action in ('recorded','cleared')),
  reason text not null check (length(reason) between 3 and 500),
  -- The deadline the reason refers to: a new deadline needs a new reason.
  deadline_date date,
  actor_id uuid not null,
  actor_name text not null check (length(actor_name) <= 320),
  request_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, opportunity_id, revision),
  unique (organization_id, opportunity_id, actor_id, request_id),
  foreign key (organization_id, opportunity_id) references public.romax_opportunities(organization_id, id) on delete restrict,
  check ((action = 'recorded') = (deadline_date is not null))
);

do $$
declare t text;
begin
  foreach t in array array['romax_responsible_events','romax_not_quoted_events'] loop
    execute format('create trigger %I before update or delete or truncate on public.%I for each statement execute function public.romax_guard_gmail_import_audit()', t || '_immutable', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated, service_role', t);
    -- Same read rule as the priority records and the request inbox.
    execute format($p$create policy %I on public.%I for select to authenticated
      using (public.has_organization_role(organization_id, array['owner','admin','manager','quote_manager']::public.organization_member_role[])
        and exists(select 1 from public.organizations o where o.id = %I.organization_id
          and o.organization_type = 'provider_company' and o.status = 'active'))$p$, t || '_read', t, t);
  end loop;
end $$;

create view public.romax_responsible_current with (security_invoker = true) as
  select distinct on (organization_id, opportunity_id) * from public.romax_responsible_events
  order by organization_id, opportunity_id, revision desc;
create view public.romax_not_quoted_current with (security_invoker = true) as
  select distinct on (organization_id, opportunity_id) * from public.romax_not_quoted_events
  order by organization_id, opportunity_id, revision desc;
revoke all on public.romax_responsible_current, public.romax_not_quoted_current from public, anon, authenticated, service_role;
grant select on public.romax_responsible_current, public.romax_not_quoted_current to authenticated, service_role;

-- Locks the caller's membership and returns the name to record, or refuses.
create function public.romax_commercial_actor(p_org uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := auth.uid();
begin
  if v_actor is null then raise exception 'Access denied' using errcode = '42501'; end if;
  perform 1 from public.organization_members m join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org and m.user_id = v_actor and m.is_active
      and m.role in ('owner','admin','manager','quote_manager')
      and o.organization_type = 'provider_company' and o.status = 'active'
    for share of m;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  return coalesce((select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = v_actor), 'Usuario sin nombre');
end $$;

-- Who may be chosen: only active members with a commercial role, and only their names.
create function public.romax_responsible_candidates(p_org uuid)
returns table (member_id uuid, name text) language plpgsql security definer set search_path = '' as $$
begin
  perform public.romax_commercial_actor(p_org);
  return query
    select m.id, coalesce(nullif(btrim(p.name), ''), p.email, 'Usuario sin nombre')
    from public.organization_members m left join public.profiles p on p.id = m.user_id
    where m.organization_id = p_org and m.is_active and m.role in ('owner','admin','manager','quote_manager')
    order by 2, 1;
end $$;

create function public.romax_responsible_assign(
  p_org uuid, p_opportunity uuid, p_expected integer, p_request uuid, p_member uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_name text := public.romax_commercial_actor(p_org);
  v_note text := btrim(coalesce(p_note, ''));
  v_member_name text;
  v_prior public.romax_responsible_events%rowtype;
  v_current public.romax_responsible_events%rowtype;
begin
  if p_request is null or p_expected is null or p_expected < 0 or length(v_note) > 500 then
    raise exception 'invalid assignment' using errcode = '22023';
  end if;
  perform 1 from public.romax_opportunities o where o.organization_id = p_org and o.id = p_opportunity for update;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  select * into v_prior from public.romax_responsible_events r
    where r.organization_id = p_org and r.opportunity_id = p_opportunity and r.actor_id = v_actor and r.request_id = p_request;
  if found then
    if v_prior.member_id is distinct from p_member or v_prior.note <> v_note then
      raise exception 'Idempotency key reused' using errcode = '22023';
    end if;
    return jsonb_build_object('outcome', 'unchanged', 'revision', v_prior.revision);
  end if;
  select * into v_current from public.romax_responsible_events r
    where r.organization_id = p_org and r.opportunity_id = p_opportunity order by r.revision desc limit 1;
  if coalesce(v_current.revision, 0) <> p_expected then raise exception 'Responsible revision conflict' using errcode = '40001'; end if;
  if p_member is not null then
    select coalesce(nullif(btrim(p.name), ''), p.email, 'Usuario sin nombre') into v_member_name
      from public.organization_members m left join public.profiles p on p.id = m.user_id
      where m.id = p_member and m.organization_id = p_org and m.is_active and m.role in ('owner','admin','manager','quote_manager')
      for share of m;
    if not found then raise exception 'member cannot be responsible' using errcode = '22023'; end if;
  end if;
  insert into public.romax_responsible_events(organization_id, opportunity_id, revision, member_id, member_name, note, actor_id, actor_name, request_id)
  values (p_org, p_opportunity, p_expected + 1, p_member, v_member_name, v_note, v_actor, v_name, p_request);
  return jsonb_build_object('outcome', 'saved', 'revision', p_expected + 1);
end $$;

-- Recording a reason changes neither the status of the request nor its place in any queue.
create function public.romax_not_quoted_record(
  p_org uuid, p_opportunity uuid, p_expected integer, p_request uuid, p_action text, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_name text := public.romax_commercial_actor(p_org);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_row public.romax_opportunities%rowtype;
  v_prior public.romax_not_quoted_events%rowtype;
  v_current public.romax_not_quoted_events%rowtype;
  v_snapshot jsonb;
  v_date date;
begin
  if p_request is null or p_expected is null or p_expected < 0 or p_action is null or p_action not in ('recorded','cleared')
     or length(v_reason) not between 3 and 500 then
    raise exception 'invalid not quoted reason' using errcode = '22023';
  end if;
  select * into v_row from public.romax_opportunities o where o.organization_id = p_org and o.id = p_opportunity for update;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  select * into v_prior from public.romax_not_quoted_events r
    where r.organization_id = p_org and r.opportunity_id = p_opportunity and r.actor_id = v_actor and r.request_id = p_request;
  if found then
    if v_prior.action <> p_action or v_prior.reason <> v_reason then
      raise exception 'Idempotency key reused' using errcode = '22023';
    end if;
    return jsonb_build_object('outcome', 'unchanged', 'revision', v_prior.revision);
  end if;
  select * into v_current from public.romax_not_quoted_events r
    where r.organization_id = p_org and r.opportunity_id = p_opportunity order by r.revision desc limit 1;
  if coalesce(v_current.revision, 0) <> p_expected then raise exception 'Not quoted revision conflict' using errcode = '40001'; end if;
  if p_action = 'recorded' then
    -- Only a reviewed deadline that already passed, in Lima time. Same rule as the inbox.
    select r.snapshot into v_snapshot from public.romax_request_revisions r
      where r.organization_id = p_org and r.opportunity_id = p_opportunity order by r.revision desc limit 1;
    v_date := nullif(v_snapshot->>'deadline_date', '')::date;
    if v_row.status = 'quoted' or v_date is null
       or (v_date + coalesce(nullif(v_snapshot->>'deadline_time', '')::time, time '24:00')) at time zone 'America/Lima' > clock_timestamp() then
      return jsonb_build_object('outcome', 'status_locked');
    end if;
  elsif v_current.action is distinct from 'recorded' then
    return jsonb_build_object('outcome', 'status_locked');
  end if;
  insert into public.romax_not_quoted_events(organization_id, opportunity_id, revision, action, reason, deadline_date, actor_id, actor_name, request_id)
  values (p_org, p_opportunity, p_expected + 1, p_action, v_reason, v_date, v_actor, v_name, p_request);
  return jsonb_build_object('outcome', 'saved', 'revision', p_expected + 1);
end $$;

revoke all on function public.romax_commercial_actor(uuid) from public,anon,authenticated,service_role;
revoke all on function public.romax_responsible_candidates(uuid) from public,anon,authenticated,service_role;
revoke all on function public.romax_responsible_assign(uuid,uuid,integer,uuid,uuid,text) from public,anon,authenticated,service_role;
revoke all on function public.romax_not_quoted_record(uuid,uuid,integer,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.romax_responsible_candidates(uuid) to authenticated;
grant execute on function public.romax_responsible_assign(uuid,uuid,integer,uuid,uuid,text) to authenticated;
grant execute on function public.romax_not_quoted_record(uuid,uuid,integer,uuid,text,text) to authenticated;
