-- VISIT-02: what the technical visit found, typed by a person. Append only.
-- Requires 20261222120000 (visit decisions). Additive: no backfill, no change to existing rows, policies, functions
-- or schedules. Not applied to Cloud. Nothing here sets a price, creates an analysis or blocks a quotation: the
-- analysis screen copies these values into an unsaved draft on request, and a person saves it.

create table public.romax_visit_results (
  organization_id uuid not null,
  opportunity_id uuid not null,
  revision integer not null check (revision > 0),
  visited_on date not null,
  technician text not null check (length(technician) between 2 and 200),
  summary text not null check (length(summary) between 3 and 2000),
  -- Access, safety or site conditions found.
  conditions text not null default '' check (length(conditions) <= 2000),
  -- What the visit could not establish, one per line. Never filled in by the system.
  missing text not null default '' check (length(missing) <= 2000),
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 60 and octet_length(items::text) <= 30000),
  actor_id uuid not null,
  actor_name text not null check (length(actor_name) <= 320),
  request_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, opportunity_id, revision),
  unique (organization_id, opportunity_id, actor_id, request_id),
  foreign key (organization_id, opportunity_id) references public.romax_opportunities(organization_id, id) on delete restrict
);
create trigger romax_visit_results_immutable before update or delete or truncate on public.romax_visit_results
  for each statement execute function public.romax_guard_gmail_import_audit();
alter table public.romax_visit_results enable row level security;
revoke all on public.romax_visit_results from public, anon, authenticated, service_role;
grant select on public.romax_visit_results to authenticated, service_role;
create policy romax_visit_results_read on public.romax_visit_results for select to authenticated
  using (public.has_organization_role(organization_id, array['owner','admin','manager','quote_manager']::public.organization_member_role[])
    and exists(select 1 from public.organizations o where o.id = romax_visit_results.organization_id
      and o.organization_type = 'provider_company' and o.status = 'active'));
create view public.romax_visit_results_current with (security_invoker = true) as
  select distinct on (organization_id, opportunity_id) * from public.romax_visit_results
  order by organization_id, opportunity_id, revision desc;
revoke all on public.romax_visit_results_current from public, anon, authenticated, service_role;
grant select on public.romax_visit_results_current to authenticated, service_role;

create function public.romax_visit_result_record(
  p_org uuid, p_opportunity uuid, p_expected integer, p_request uuid, p_visited_on date,
  p_technician text, p_summary text, p_conditions text, p_missing text, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_tech text := btrim(coalesce(p_technician, ''));
  v_summary text := btrim(coalesce(p_summary, ''));
  v_conditions text := btrim(coalesce(p_conditions, ''));
  v_missing text := btrim(coalesce(p_missing, ''));
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
  v_prior public.romax_visit_results%rowtype;
  v_decision text;
  v_current integer;
  v_item jsonb;
begin
  if v_actor is null then raise exception 'Access denied' using errcode = '42501'; end if;
  perform 1 from public.organization_members m join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org and m.user_id = v_actor and m.is_active
      and m.role in ('owner','admin','manager','quote_manager')
      and o.organization_type = 'provider_company' and o.status = 'active'
    for share of m;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  if p_request is null or p_expected is null or p_expected < 0 or p_visited_on is null
     or p_visited_on > (clock_timestamp() at time zone 'America/Lima')::date or p_visited_on < date '2020-01-01'
     or length(v_tech) not between 2 and 200 or length(v_summary) not between 3 and 2000
     or length(v_conditions) > 2000 or length(v_missing) > 2000
     or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) > 60 or octet_length(v_items::text) > 30000 then
    raise exception 'invalid visit result' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(v_items) loop
    if jsonb_typeof(v_item) <> 'object'
       or coalesce(v_item->>'item_type', '') not in ('service','material','equipment','labor','mobilization','other')
       or length(btrim(coalesce(v_item->>'description', ''))) not between 2 and 300
       or length(coalesce(v_item->>'unit_code', '')) > 20
       or length(coalesce(v_item->>'note', '')) > 500
       or (v_item->>'quantity' is not null and v_item->>'quantity' !~ '^\d{1,12}(\.\d{1,8})?$') then
      raise exception 'invalid visit item' using errcode = '22023';
    end if;
  end loop;
  perform 1 from public.romax_opportunities o where o.organization_id = p_org and o.id = p_opportunity for update;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  select * into v_prior from public.romax_visit_results r
    where r.organization_id = p_org and r.opportunity_id = p_opportunity and r.actor_id = v_actor and r.request_id = p_request;
  if found then
    if v_prior.visited_on <> p_visited_on or v_prior.technician <> v_tech or v_prior.summary <> v_summary
       or v_prior.conditions <> v_conditions or v_prior.missing <> v_missing or v_prior.items <> v_items then
      raise exception 'Idempotency key reused' using errcode = '22023';
    end if;
    return jsonb_build_object('outcome', 'unchanged', 'revision', v_prior.revision);
  end if;
  -- Results belong to a visit a person decided was needed.
  select d.decision into v_decision from public.romax_visit_decisions d
    where d.organization_id = p_org and d.opportunity_id = p_opportunity order by d.revision desc limit 1;
  if v_decision is distinct from 'required' then return jsonb_build_object('outcome', 'visit_not_required'); end if;
  select coalesce(max(r.revision), 0) into v_current from public.romax_visit_results r
    where r.organization_id = p_org and r.opportunity_id = p_opportunity;
  if v_current <> p_expected then raise exception 'Visit result revision conflict' using errcode = '40001'; end if;
  insert into public.romax_visit_results(organization_id, opportunity_id, revision, visited_on, technician, summary,
    conditions, missing, items, actor_id, actor_name, request_id)
  values (p_org, p_opportunity, v_current + 1, p_visited_on, v_tech, v_summary, v_conditions, v_missing, v_items, v_actor,
    coalesce((select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = v_actor), 'Usuario sin nombre'),
    p_request);
  return jsonb_build_object('outcome', 'saved', 'revision', v_current + 1);
end $$;
revoke all on function public.romax_visit_result_record(uuid, uuid, integer, uuid, date, text, text, text, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.romax_visit_result_record(uuid, uuid, integer, uuid, date, text, text, text, text, jsonb) to authenticated;
