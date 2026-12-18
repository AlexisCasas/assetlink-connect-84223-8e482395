-- PRI-01A.2: manual priority adjustments and the human "quote sent" record. Append only.
-- Requires 20261128164558 (opportunity tenant key) and 20261204000001 (quote versions).
-- Additive: no backfill, no change to existing rows, policies, functions or schedules. Not applied to Cloud.
-- The calculated level is never stored: only what a person decided.

create table public.romax_priority_adjustments (
  organization_id uuid not null,
  opportunity_id uuid not null,
  revision integer not null check (revision > 0),
  -- null means "back to the calculated level".
  level text check (level in ('attention','overdue','missing','scheduled')),
  -- Manual ranking of requests without a deadline.
  criticality text check (criticality in ('critical','high','medium','low')),
  reason text not null check (length(reason) between 3 and 500),
  -- What the browser showed when deciding. Audit context, never an authority.
  computed_level text not null check (computed_level in ('attention','overdue','missing','scheduled')),
  computed_reason text not null check (length(computed_reason) <= 300),
  config_version text not null check (length(config_version) between 1 and 40),
  context jsonb not null check (jsonb_typeof(context) = 'object' and octet_length(context::text) <= 2000),
  actor_id uuid not null,
  actor_name text not null check (length(actor_name) <= 320),
  request_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, opportunity_id, revision),
  unique (organization_id, opportunity_id, actor_id, request_id),
  foreign key (organization_id, opportunity_id) references public.romax_opportunities(organization_id, id) on delete restrict
);

create table public.romax_quote_sent_events (
  organization_id uuid not null,
  opportunity_id uuid not null,
  revision integer not null check (revision > 0),
  action text not null check (action in ('sent','reopened')),
  sent_at timestamptz,
  quote_version_id uuid references public.romax_opportunity_quote_versions(id) on delete restrict,
  note text not null check (length(note) <= 500),
  previous_status text not null check (previous_status in ('new','reviewing','ready_for_analysis','in_analysis','quoted')),
  actor_id uuid not null,
  actor_name text not null check (length(actor_name) <= 320),
  request_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, opportunity_id, revision),
  unique (organization_id, opportunity_id, actor_id, request_id),
  foreign key (organization_id, opportunity_id) references public.romax_opportunities(organization_id, id) on delete restrict,
  check ((action = 'sent') = (sent_at is not null)),
  check (action = 'sent' or (quote_version_id is null and length(note) >= 3))
);

-- A readjustment counts only when a person confirms it; reading the mail never writes here.
create table public.romax_readjustment_events (
  organization_id uuid not null,
  opportunity_id uuid not null,
  revision integer not null check (revision > 0),
  -- "answered" is written when a quote is sent after a confirmation.
  action text not null check (action in ('confirmed','reverted','answered')),
  reason text not null check (length(reason) between 3 and 500),
  -- Revision of the send record that this confirmation reopened, so reverting it can close it again.
  reopened_revision integer,
  actor_id uuid not null,
  actor_name text not null check (length(actor_name) <= 320),
  request_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, opportunity_id, revision),
  unique (organization_id, opportunity_id, actor_id, request_id),
  foreign key (organization_id, opportunity_id) references public.romax_opportunities(organization_id, id) on delete restrict
);

do $$
declare t text;
begin
  foreach t in array array['romax_priority_adjustments','romax_quote_sent_events','romax_readjustment_events'] loop
    execute format('create trigger %I before update or delete or truncate on public.%I for each statement execute function public.romax_guard_gmail_import_audit()', t || '_immutable', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public,anon,authenticated,service_role', t);
    execute format('grant select on public.%I to authenticated,service_role', t);
    execute format($p$create policy %I on public.%I for select to authenticated
      using (public.has_organization_role(organization_id, array['owner','admin','manager','quote_manager']::public.organization_member_role[])
        and exists(select 1 from public.organizations o where o.id = %I.organization_id
          and o.organization_type = 'provider_company' and o.status = 'active'))$p$, t || '_read', t, t);
  end loop;
end $$;

create view public.romax_priority_current with (security_invoker = true) as
  select distinct on (organization_id, opportunity_id) * from public.romax_priority_adjustments
  order by organization_id, opportunity_id, revision desc;
create view public.romax_quote_sent_current with (security_invoker = true) as
  select distinct on (organization_id, opportunity_id) * from public.romax_quote_sent_events
  order by organization_id, opportunity_id, revision desc;
create view public.romax_readjustment_current with (security_invoker = true) as
  select distinct on (organization_id, opportunity_id) * from public.romax_readjustment_events
  order by organization_id, opportunity_id, revision desc;
revoke all on public.romax_priority_current, public.romax_quote_sent_current, public.romax_readjustment_current from public,anon,authenticated,service_role;
grant select on public.romax_priority_current, public.romax_quote_sent_current, public.romax_readjustment_current to authenticated,service_role;

-- SECURITY DEFINER on purpose: clients cannot write these tables, so membership, tenant and state are
-- all checked here. Same roles as the request inbox.
create function public.romax_priority_adjust(
  p_org uuid, p_opportunity uuid, p_expected integer, p_request uuid, p_level text, p_reason text,
  p_computed_level text, p_computed_reason text, p_config_version text, p_context jsonb, p_criticality text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_row public.romax_opportunities%rowtype;
  v_prior public.romax_priority_adjustments%rowtype;
  v_current integer;
begin
  if v_actor is null then raise exception 'Access denied' using errcode = '42501'; end if;
  perform 1 from public.organization_members m join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org and m.user_id = v_actor and m.is_active
      and m.role in ('owner','admin','manager','quote_manager')
      and o.organization_type = 'provider_company' and o.status = 'active'
    for share of m;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  if p_request is null or p_expected is null or p_expected < 0 or length(v_reason) not between 3 and 500 then
    raise exception 'invalid adjustment' using errcode = '22023';
  end if;
  -- The row lock serializes every decision about one request.
  select * into v_row from public.romax_opportunities o where o.organization_id = p_org and o.id = p_opportunity for update;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  select * into v_prior from public.romax_priority_adjustments a
    where a.organization_id = p_org and a.opportunity_id = p_opportunity and a.actor_id = v_actor and a.request_id = p_request;
  if found then
    if v_prior.level is distinct from p_level or v_prior.criticality is distinct from p_criticality or v_prior.reason <> v_reason then
      raise exception 'Idempotency key reused' using errcode = '22023';
    end if;
    return jsonb_build_object('outcome', 'unchanged', 'revision', v_prior.revision);
  end if;
  select coalesce(max(a.revision), 0) into v_current from public.romax_priority_adjustments a
    where a.organization_id = p_org and a.opportunity_id = p_opportunity;
  if v_current <> p_expected then raise exception 'Priority revision conflict' using errcode = '40001'; end if;
  if v_row.status in ('quoted','discarded') then return jsonb_build_object('outcome', 'status_locked'); end if;

  insert into public.romax_priority_adjustments(organization_id, opportunity_id, revision, level, criticality, reason,
    computed_level, computed_reason, config_version, context, actor_id, actor_name, request_id)
  values (p_org, p_opportunity, v_current + 1, p_level, p_criticality, v_reason, p_computed_level, coalesce(p_computed_reason, ''),
    p_config_version, p_context, v_actor,
    coalesce((select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = v_actor), 'Usuario sin nombre'),
    p_request);
  return jsonb_build_object('outcome', 'saved', 'revision', v_current + 1);
end $$;

-- Approving a quote is not sending it: only this explicit confirmation takes a request out of the queue.
create function public.romax_quote_sent_record(
  p_org uuid, p_opportunity uuid, p_expected integer, p_request uuid, p_action text,
  p_sent_at timestamptz, p_quote_version uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_note text := btrim(coalesce(p_note, ''));
  v_row public.romax_opportunities%rowtype;
  v_prior public.romax_quote_sent_events%rowtype;
  v_last public.romax_quote_sent_events%rowtype;
begin
  if v_actor is null then raise exception 'Access denied' using errcode = '42501'; end if;
  perform 1 from public.organization_members m join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org and m.user_id = v_actor and m.is_active
      and m.role in ('owner','admin','manager','quote_manager')
      and o.organization_type = 'provider_company' and o.status = 'active'
    for share of m;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  if p_request is null or p_expected is null or p_expected < 0 or p_action is null or p_action not in ('sent','reopened')
     or length(v_note) > 500
     or (p_action = 'sent' and (p_sent_at is null or p_sent_at > clock_timestamp() + interval '5 minutes'
         -- Without a system version the person must say what was sent.
         or (p_quote_version is null and length(v_note) < 3)))
     or (p_action = 'reopened' and (p_sent_at is not null or p_quote_version is not null or length(v_note) < 3)) then
    raise exception 'invalid send record' using errcode = '22023';
  end if;
  select * into v_row from public.romax_opportunities o where o.organization_id = p_org and o.id = p_opportunity for update;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  select * into v_prior from public.romax_quote_sent_events e
    where e.organization_id = p_org and e.opportunity_id = p_opportunity and e.actor_id = v_actor and e.request_id = p_request;
  if found then
    if v_prior.action <> p_action or v_prior.note <> v_note or v_prior.sent_at is distinct from p_sent_at
       or v_prior.quote_version_id is distinct from p_quote_version then
      raise exception 'Idempotency key reused' using errcode = '22023';
    end if;
    return jsonb_build_object('outcome', 'unchanged', 'revision', v_prior.revision);
  end if;
  select * into v_last from public.romax_quote_sent_events e
    where e.organization_id = p_org and e.opportunity_id = p_opportunity order by e.revision desc limit 1;
  if coalesce(v_last.revision, 0) <> p_expected then raise exception 'Send record conflict' using errcode = '40001'; end if;

  if p_action = 'sent' then
    if v_row.status in ('quoted','discarded') then return jsonb_build_object('outcome', 'status_locked'); end if;
    if p_quote_version is not null and not exists (select 1 from public.romax_opportunity_quote_versions q
        where q.id = p_quote_version and q.organization_id = p_org and q.opportunity_id = p_opportunity
          and q.quote_status = 'approved' and not q.is_simulation) then
      raise exception 'Quote version is not an approved version of this request' using errcode = '22023';
    end if;
  elsif v_row.status <> 'quoted' or v_last.action is distinct from 'sent' then
    -- Only what this record closed can be reopened from here.
    return jsonb_build_object('outcome', 'status_locked');
  end if;

  insert into public.romax_quote_sent_events(organization_id, opportunity_id, revision, action, sent_at,
    quote_version_id, note, previous_status, actor_id, actor_name, request_id)
  values (p_org, p_opportunity, p_expected + 1, p_action, p_sent_at, p_quote_version, v_note, v_row.status, v_actor,
    coalesce((select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = v_actor), 'Usuario sin nombre'),
    p_request);
  update public.romax_opportunities
    set status = case when p_action = 'sent' then 'quoted' else v_last.previous_status end
    where organization_id = p_org and id = p_opportunity;
  if p_action = 'sent' then
    -- A confirmed readjustment is answered by this send.
    insert into public.romax_readjustment_events(organization_id, opportunity_id, revision, action, reason, actor_id, actor_name, request_id)
    select p_org, p_opportunity, r.revision + 1, 'answered', 'Cotización enviada', v_actor,
      coalesce((select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = v_actor), 'Usuario sin nombre'), p_request
    from (select * from public.romax_readjustment_events x where x.organization_id = p_org and x.opportunity_id = p_opportunity
          order by x.revision desc limit 1) r
    where r.action = 'confirmed';
  end if;
  return jsonb_build_object('outcome', 'saved', 'revision', p_expected + 1);
end $$;

-- Confirming raises the request; the reason or mail reference is mandatory. Reverting is a new record.
create function public.romax_readjustment_record(
  p_org uuid, p_opportunity uuid, p_expected integer, p_request uuid, p_action text, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_name text;
  v_row public.romax_opportunities%rowtype;
  v_prior public.romax_readjustment_events%rowtype;
  v_current public.romax_readjustment_events%rowtype;
  v_sent public.romax_quote_sent_events%rowtype;
  v_previous public.romax_quote_sent_events%rowtype;
  v_reopened integer;
begin
  if v_actor is null then raise exception 'Access denied' using errcode = '42501'; end if;
  perform 1 from public.organization_members m join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org and m.user_id = v_actor and m.is_active
      and m.role in ('owner','admin','manager','quote_manager')
      and o.organization_type = 'provider_company' and o.status = 'active'
    for share of m;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  if p_request is null or p_expected is null or p_expected < 0 or p_action is null or p_action not in ('confirmed','reverted')
     or length(v_reason) not between 3 and 500 then
    raise exception 'invalid readjustment' using errcode = '22023';
  end if;
  select * into v_row from public.romax_opportunities o where o.organization_id = p_org and o.id = p_opportunity for update;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  select * into v_prior from public.romax_readjustment_events r
    where r.organization_id = p_org and r.opportunity_id = p_opportunity and r.actor_id = v_actor and r.request_id = p_request;
  if found then
    if v_prior.action <> p_action or v_prior.reason <> v_reason then
      raise exception 'Idempotency key reused' using errcode = '22023';
    end if;
    return jsonb_build_object('outcome', 'unchanged', 'revision', v_prior.revision);
  end if;
  select * into v_current from public.romax_readjustment_events r
    where r.organization_id = p_org and r.opportunity_id = p_opportunity order by r.revision desc limit 1;
  if coalesce(v_current.revision, 0) <> p_expected then raise exception 'Readjustment revision conflict' using errcode = '40001'; end if;
  if v_row.status = 'discarded' or (p_action = 'reverted' and v_current.action is distinct from 'confirmed') then
    return jsonb_build_object('outcome', 'status_locked');
  end if;
  v_name := coalesce((select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = v_actor), 'Usuario sin nombre');
  select * into v_sent from public.romax_quote_sent_events e
    where e.organization_id = p_org and e.opportunity_id = p_opportunity order by e.revision desc limit 1;

  if p_action = 'confirmed' and v_row.status = 'quoted' then
    -- Only what a send record closed can be reopened: a state set otherwise has no previous state to restore.
    if v_sent.action is distinct from 'sent' then return jsonb_build_object('outcome', 'status_locked'); end if;
    v_reopened := v_sent.revision + 1;
    insert into public.romax_quote_sent_events(organization_id, opportunity_id, revision, action, note, previous_status, actor_id, actor_name, request_id)
    values (p_org, p_opportunity, v_reopened, 'reopened', v_reason, v_row.status, v_actor, v_name, p_request);
    update public.romax_opportunities set status = v_sent.previous_status where organization_id = p_org and id = p_opportunity;
  elsif p_action = 'reverted' then
    -- Close it again only if a confirmation being reverted reopened it and nothing was recorded since.
    select max(r.reopened_revision) into v_reopened from public.romax_readjustment_events r
      where r.organization_id = p_org and r.opportunity_id = p_opportunity
        and r.revision > coalesce((select max(x.revision) from public.romax_readjustment_events x
          where x.organization_id = p_org and x.opportunity_id = p_opportunity and x.action <> 'confirmed'), 0);
    if v_reopened = v_sent.revision and v_sent.action = 'reopened' and v_row.status not in ('quoted','discarded') then
      select * into v_previous from public.romax_quote_sent_events e
        where e.organization_id = p_org and e.opportunity_id = p_opportunity and e.revision = v_reopened - 1;
      insert into public.romax_quote_sent_events(organization_id, opportunity_id, revision, action, sent_at, quote_version_id,
        note, previous_status, actor_id, actor_name, request_id)
      values (p_org, p_opportunity, v_reopened + 1, 'sent', v_previous.sent_at, v_previous.quote_version_id,
        v_previous.note, v_row.status, v_actor, v_name, p_request);
      update public.romax_opportunities set status = 'quoted' where organization_id = p_org and id = p_opportunity;
    end if;
    v_reopened := null;
  end if;

  insert into public.romax_readjustment_events(organization_id, opportunity_id, revision, action, reason, reopened_revision, actor_id, actor_name, request_id)
  values (p_org, p_opportunity, p_expected + 1, p_action, v_reason, v_reopened, v_actor, v_name, p_request);
  return jsonb_build_object('outcome', 'saved', 'revision', p_expected + 1);
end $$;

revoke all on function public.romax_readjustment_record(uuid,uuid,integer,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.romax_readjustment_record(uuid,uuid,integer,uuid,text,text) to authenticated;

revoke all on function public.romax_priority_adjust(uuid,uuid,integer,uuid,text,text,text,text,text,jsonb,text),
  public.romax_quote_sent_record(uuid,uuid,integer,uuid,text,timestamptz,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.romax_priority_adjust(uuid,uuid,integer,uuid,text,text,text,text,text,jsonb,text),
  public.romax_quote_sent_record(uuid,uuid,integer,uuid,text,timestamptz,uuid,text) to authenticated;
