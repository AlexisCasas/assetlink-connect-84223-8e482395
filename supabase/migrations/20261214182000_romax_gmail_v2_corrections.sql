-- GMAIL-V2-04: audited human correction of requests the AI confirmed. Requires 20261212200000.
-- The model's classification in romax_gmail_ai_decisions is never touched. Turns nothing on.
create table public.romax_gmail_ai_corrections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  opportunity_id uuid not null,
  action text not null check (action in ('confirm','reclassify','discard')),
  original_intent text check (length(original_intent)<=40),
  original_reason text not null,
  previous_classification text not null,
  previous_status text not null,
  corrected_intent text not null check (corrected_intent in ('quote_request','follow_up','adjustment','quoted','operational','award','promotion','spam','other')),
  reason text not null check (length(reason) between 3 and 500),
  actor_id uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id,opportunity_id) references public.romax_opportunities(organization_id,id)
);
create index romax_gmail_ai_corrections_opportunity on public.romax_gmail_ai_corrections (organization_id,opportunity_id,created_at);
create trigger romax_gmail_ai_corrections_immutable before update or delete or truncate
on public.romax_gmail_ai_corrections for each statement execute function public.romax_guard_gmail_import_audit();
alter table public.romax_gmail_ai_corrections enable row level security;
revoke all on public.romax_gmail_ai_corrections from public,anon,authenticated,service_role;
grant select on public.romax_gmail_ai_corrections to authenticated,service_role;
create policy romax_gmail_ai_corrections_read on public.romax_gmail_ai_corrections for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin','manager','quote_manager']::public.organization_member_role[])
  and exists(select 1 from public.organizations o where o.id=romax_gmail_ai_corrections.organization_id
    and o.organization_type='provider_company' and o.status='active'));

-- SECURITY DEFINER for the same reason as romax_commercial_alert_resolve: clients cannot write the audit table.
create function public.romax_commercial_confirmation_correct(p_org uuid,p_opportunity uuid,p_action text,p_intent text,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason,''));
  v_row public.romax_opportunities%rowtype;
  v_decision record;
  v_last public.romax_gmail_ai_corrections%rowtype;
begin
  if v_actor is null then raise exception 'Access denied' using errcode='42501'; end if;
  perform 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
    where m.organization_id=p_org and m.user_id=v_actor and m.is_active
      and m.role in ('owner','admin','manager','quote_manager')
      and o.organization_type='provider_company' and o.status='active'
    for share of m;
  if not found then raise exception 'Access denied' using errcode='42501'; end if;
  if p_action is null or p_action not in ('confirm','reclassify','discard')
     or p_intent is null or p_intent not in ('quote_request','follow_up','adjustment','quoted','operational','award','promotion','spam','other')
     or length(v_reason) not between 3 and 500
     or (p_action='confirm' and p_intent<>'quote_request')
     or (p_action='reclassify' and p_intent in ('promotion','spam')) then
    raise exception 'invalid correction' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('romax_gmail_ai:'||p_org::text,0));
  select * into v_row from public.romax_opportunities o where o.organization_id=p_org and o.id=p_opportunity for update;
  if not found then raise exception 'Opportunity unavailable' using errcode='P0002'; end if;
  select d.intent,d.reason into v_decision from public.romax_gmail_ai_decisions d
    where d.organization_id=p_org and d.opportunity_id=p_opportunity and d.action='create';
  if not found then raise exception 'Not confirmed by the AI' using errcode='22023'; end if;

  select * into v_last from public.romax_gmail_ai_corrections c
    where c.organization_id=p_org and c.opportunity_id=p_opportunity order by c.created_at desc,c.id limit 1;
  if v_last.actor_id=v_actor and v_last.action=p_action and v_last.corrected_intent=p_intent and v_last.reason=v_reason then
    return jsonb_build_object('outcome','unchanged');
  end if;
  -- Work already done on a request is never thrown away from here.
  if p_action='discard' and v_row.status not in ('new','reviewing','discarded') then
    return jsonb_build_object('outcome','status_locked');
  end if;

  insert into public.romax_gmail_ai_corrections(organization_id,opportunity_id,action,original_intent,original_reason,
    previous_classification,previous_status,corrected_intent,reason,actor_id)
  values(p_org,p_opportunity,p_action,v_decision.intent,v_decision.reason,v_row.classification,v_row.status,p_intent,v_reason,v_actor);
  if p_action='reclassify' then
    update public.romax_opportunities set classification=case when p_intent='quote_request' then 'quote_request'
      when p_intent in ('follow_up','adjustment') then 'follow_up' else 'other' end
      where organization_id=p_org and id=p_opportunity;
  elsif p_action='discard' then
    update public.romax_opportunities set status='discarded' where organization_id=p_org and id=p_opportunity;
  end if;
  return jsonb_build_object('outcome','corrected');
end $$;
revoke all on function public.romax_commercial_confirmation_correct(uuid,uuid,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.romax_commercial_confirmation_correct(uuid,uuid,text,text,text) to authenticated;

-- A fixed rule over what people decided, not model training.
create or replace function public.romax_gmail_ai_sender_feedback(p_org uuid,p_sender text)
returns text language sql stable security invoker set search_path='' as $$
  with s as (select lower(trim(coalesce(p_sender,''))) as address),
  -- Requests a person later discarded as not commercial count like a dismissal.
  rejected as (
    select distinct c.opportunity_id from public.romax_gmail_ai_corrections c
    where c.organization_id=p_org and c.action='discard' and c.corrected_intent in ('promotion','spam','other')
  ),
  decided as (
    select h.action,h.corrected_intent from public.romax_gmail_ai_alert_resolutions h
    join public.romax_gmail_ai_alerts a on a.organization_id=h.organization_id and a.id=h.alert_id, s
    where h.organization_id=p_org and lower(a.sender_email)=s.address
    union all
    select 'dismiss','other' from rejected r
    join public.romax_opportunities o on o.organization_id=p_org and o.id=r.opportunity_id, s
    where lower(o.sender_email)=s.address
  )
  select case
    when (select address from s)='' then 'none'
    when exists(select 1 from decided where action<>'dismiss' or corrected_intent not in ('promotion','spam','other'))
      or exists(select 1 from public.romax_opportunities o, s where o.organization_id=p_org and lower(o.sender_email)=s.address
        and o.id not in (select r.opportunity_id from rejected r))
      or exists(select 1 from public.romax_gmail_ai_exclusions x, s
        where x.organization_id=p_org and x.recovered_at is not null and lower(x.sender_email)=s.address)
      then 'commercial'
    -- One dismissal can be a mistake; two agree.
    when (select count(*) from decided)>=2 then 'noncommercial'
    else 'none' end
$$;
