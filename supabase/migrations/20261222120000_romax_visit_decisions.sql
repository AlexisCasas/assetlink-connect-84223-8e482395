-- VISIT-01: a person's answer to "does this request need a technical visit?". Append only.
-- Additive: no backfill, no change to existing rows, policies, functions or schedules. Not applied to Cloud.
-- The system's suggestion is calculated on screen from stored text and is never stored as a fact: only what a
-- person decided is stored, with what the screen suggested at that moment (audit context, never an authority).
-- Nothing here touches quotations, request status or any schedule: a decision does not block or start anything.

create table public.romax_visit_decisions (
  organization_id uuid not null,
  opportunity_id uuid not null,
  revision integer not null check (revision > 0),
  decision text not null check (decision in ('required','not_required','undefined')),
  -- What the screen suggested when the person decided, and with which rules.
  suggested text not null check (suggested in ('required','probably_not','undefined')),
  rules_version text not null check (length(rules_version) between 1 and 40),
  -- True when the decision is the suggestion confirmed; computed here, never taken from the client.
  agreed boolean not null,
  -- Mandatory when the person corrects the suggestion.
  reason text not null default '' check (length(reason) <= 500),
  evidence jsonb not null default '[]' check (jsonb_typeof(evidence) = 'array' and octet_length(evidence::text) <= 2000),
  actor_id uuid not null,
  actor_name text not null check (length(actor_name) <= 320),
  request_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, opportunity_id, revision),
  unique (organization_id, opportunity_id, actor_id, request_id),
  foreign key (organization_id, opportunity_id) references public.romax_opportunities(organization_id, id) on delete restrict,
  check (agreed or length(reason) >= 3)
);

create trigger romax_visit_decisions_immutable before update or delete or truncate on public.romax_visit_decisions
  for each statement execute function public.romax_guard_gmail_import_audit();
alter table public.romax_visit_decisions enable row level security;
revoke all on public.romax_visit_decisions from public, anon, authenticated, service_role;
grant select on public.romax_visit_decisions to authenticated, service_role;
create policy romax_visit_decisions_read on public.romax_visit_decisions for select to authenticated
  using (public.has_organization_role(organization_id, array['owner','admin','manager','quote_manager']::public.organization_member_role[])
    and exists(select 1 from public.organizations o where o.id = romax_visit_decisions.organization_id
      and o.organization_type = 'provider_company' and o.status = 'active'));

create view public.romax_visit_current with (security_invoker = true) as
  select distinct on (organization_id, opportunity_id) * from public.romax_visit_decisions
  order by organization_id, opportunity_id, revision desc;
revoke all on public.romax_visit_current from public, anon, authenticated, service_role;
grant select on public.romax_visit_current to authenticated, service_role;

-- SECURITY DEFINER on purpose: clients cannot write the table, so membership, tenant and the revision are all
-- checked here. Same roles as the request inbox.
create function public.romax_visit_decide(
  p_org uuid, p_opportunity uuid, p_expected integer, p_request uuid, p_decision text, p_suggested text,
  p_rules_version text, p_evidence jsonb, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_evidence jsonb := coalesce(p_evidence, '[]'::jsonb);
  v_agreed boolean;
  v_prior public.romax_visit_decisions%rowtype;
  v_current integer;
begin
  if v_actor is null then raise exception 'Access denied' using errcode = '42501'; end if;
  perform 1 from public.organization_members m join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org and m.user_id = v_actor and m.is_active
      and m.role in ('owner','admin','manager','quote_manager')
      and o.organization_type = 'provider_company' and o.status = 'active'
    for share of m;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  if p_request is null or p_expected is null or p_expected < 0
     or p_decision is null or p_decision not in ('required','not_required','undefined')
     or p_suggested is null or p_suggested not in ('required','probably_not','undefined')
     or p_rules_version is null or length(p_rules_version) not between 1 and 40
     or jsonb_typeof(v_evidence) <> 'array' or length(v_reason) > 500 then
    raise exception 'invalid visit decision' using errcode = '22023';
  end if;
  v_agreed := (p_suggested = 'required' and p_decision = 'required')
           or (p_suggested = 'probably_not' and p_decision = 'not_required')
           or (p_suggested = 'undefined' and p_decision = 'undefined');
  if not v_agreed and length(v_reason) < 3 then
    raise exception 'A correction needs a reason' using errcode = '22023';
  end if;
  -- The row lock serializes every decision about one request.
  perform 1 from public.romax_opportunities o where o.organization_id = p_org and o.id = p_opportunity for update;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  select * into v_prior from public.romax_visit_decisions d
    where d.organization_id = p_org and d.opportunity_id = p_opportunity and d.actor_id = v_actor and d.request_id = p_request;
  if found then
    if v_prior.decision <> p_decision or v_prior.suggested <> p_suggested or v_prior.reason <> v_reason then
      raise exception 'Idempotency key reused' using errcode = '22023';
    end if;
    return jsonb_build_object('outcome', 'unchanged', 'revision', v_prior.revision);
  end if;
  select coalesce(max(d.revision), 0) into v_current from public.romax_visit_decisions d
    where d.organization_id = p_org and d.opportunity_id = p_opportunity;
  if v_current <> p_expected then raise exception 'Visit revision conflict' using errcode = '40001'; end if;
  insert into public.romax_visit_decisions(organization_id, opportunity_id, revision, decision, suggested, rules_version,
    agreed, reason, evidence, actor_id, actor_name, request_id)
  values (p_org, p_opportunity, v_current + 1, p_decision, p_suggested, p_rules_version, v_agreed, v_reason, v_evidence, v_actor,
    coalesce((select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = v_actor), 'Usuario sin nombre'),
    p_request);
  return jsonb_build_object('outcome', 'saved', 'revision', v_current + 1);
end $$;
revoke all on function public.romax_visit_decide(uuid, uuid, integer, uuid, text, text, text, jsonb, text) from public, anon, authenticated, service_role;
grant execute on function public.romax_visit_decide(uuid, uuid, integer, uuid, text, text, text, jsonb, text) to authenticated;
