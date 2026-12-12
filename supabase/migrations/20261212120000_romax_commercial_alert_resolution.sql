-- GMAIL-IA-03F: people resolve AI alerts, and their correction is recorded.
-- Requires 20261211190000_romax_gmail_ia_foundation.sql. Not applied to Cloud.
-- Gemini's original classification stays untouched in romax_gmail_ai_decisions (append-only).

-- What the person needs to see. Alerts raised without a message (dead letter) stay empty.
alter table public.romax_gmail_ai_alerts
  add column subject text check (length(subject)<=500),
  add column sender_email text check (length(sender_email)<=320),
  add column received_at timestamptz,
  add column snippet text check (length(snippet)<=500);
grant update (subject,sender_email,received_at,snippet) on public.romax_gmail_ai_alerts to service_role;

-- The action engine is unchanged; a thin wrapper keeps the source data of the message that raised an alert.
alter function public.romax_gmail_ai_apply(uuid,uuid,uuid,jsonb) rename to romax_gmail_ai_apply_core;
create function public.romax_gmail_ai_apply(p_org uuid,p_job uuid,p_token uuid,p_decision jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_result jsonb; v_source jsonb;
begin
  v_result:=public.romax_gmail_ai_apply_core(p_org,p_job,p_token,p_decision);
  v_source:=p_decision->'source';
  if v_result->>'action'='alert' and jsonb_typeof(v_source)='object' then
    update public.romax_gmail_ai_alerts a set
      subject=left(v_source->>'subject',500),
      sender_email=left(v_source->>'sender',320),
      received_at=(v_source->>'received_at')::timestamptz,
      snippet=left(v_source->>'snippet',500)
    where a.organization_id=p_org and a.id=(v_result->>'alert_id')::uuid and a.subject is null;
  end if;
  return v_result;
end $$;
revoke all on function public.romax_gmail_ai_apply(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.romax_gmail_ai_apply(uuid,uuid,uuid,jsonb) to service_role;

-- One human decision per alert, append-only.
create table public.romax_gmail_ai_alert_resolutions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  alert_id uuid not null,
  action text not null check (action in ('create','link','dismiss')),
  original_intent text check (length(original_intent)<=40),
  original_reason text not null,
  corrected_intent text not null check (corrected_intent in ('quote_request','follow_up','adjustment','quoted','operational','award','promotion','spam','other')),
  reason text not null check (length(reason) between 3 and 500),
  opportunity_id uuid,
  actor_id uuid not null references auth.users(id),
  created_at timestamptz not null default clock_timestamp(),
  unique (organization_id,alert_id),
  foreign key (organization_id,alert_id) references public.romax_gmail_ai_alerts(organization_id,id),
  foreign key (organization_id,opportunity_id) references public.romax_opportunities(organization_id,id),
  check ((action='dismiss') = (opportunity_id is null))
);
create index romax_gmail_ai_alert_resolutions_opportunity
  on public.romax_gmail_ai_alert_resolutions (organization_id,opportunity_id) where opportunity_id is not null;
create trigger romax_gmail_ai_alert_resolutions_immutable before update or delete or truncate
on public.romax_gmail_ai_alert_resolutions for each statement execute function public.romax_guard_gmail_import_audit();
alter table public.romax_gmail_ai_alert_resolutions enable row level security;
revoke all on public.romax_gmail_ai_alert_resolutions from public,anon,authenticated,service_role;
grant select on public.romax_gmail_ai_alert_resolutions to authenticated,service_role;
create policy romax_gmail_ai_alert_resolutions_read on public.romax_gmail_ai_alert_resolutions for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin','manager','quote_manager']::public.organization_member_role[])
  and exists(select 1 from public.organizations o where o.id=romax_gmail_ai_alert_resolutions.organization_id
    and o.organization_type='provider_company' and o.status='active'));

-- The only way a signed-in person changes an alert. SECURITY DEFINER on purpose: clients have no
-- write privilege on these tables, so membership, tenant and state are all checked here.
create function public.romax_commercial_alert_resolve(
  p_org uuid,p_alert uuid,p_action text,p_intent text,p_reason text,p_opportunity uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason,''));
  v_alert public.romax_gmail_ai_alerts%rowtype;
  v_prior public.romax_gmail_ai_alert_resolutions%rowtype;
  v_opportunity uuid;
  v_intent text;
begin
  if v_actor is null then raise exception 'Access denied' using errcode='42501'; end if;
  perform 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
    where m.organization_id=p_org and m.user_id=v_actor and m.is_active
      and m.role in ('owner','admin','manager','quote_manager')
      and o.organization_type='provider_company' and o.status='active'
    for share of m;
  if not found then raise exception 'Access denied' using errcode='42501'; end if;

  if p_action is null or p_action not in ('create','link','dismiss')
     or p_intent is null or p_intent not in ('quote_request','follow_up','adjustment','quoted','operational','award','promotion','spam','other')
     or length(v_reason) not between 3 and 500
     or ((p_action='link') <> (p_opportunity is not null))
     or (p_action='create' and p_intent not in ('quote_request','follow_up','adjustment'))
     or (p_action='link' and p_intent in ('promotion','spam')) then
    raise exception 'invalid resolution' using errcode='22023';
  end if;

  -- Same lock as the action engine: a person and the worker never decide at the same time.
  perform pg_advisory_xact_lock(hashtextextended('romax_gmail_ai:'||p_org::text,0));
  select * into v_alert from public.romax_gmail_ai_alerts a where a.organization_id=p_org and a.id=p_alert for update;
  if not found then raise exception 'Alert not found' using errcode='P0002'; end if;

  if v_alert.status<>'pending' then
    select * into v_prior from public.romax_gmail_ai_alert_resolutions r
      where r.organization_id=p_org and r.alert_id=p_alert;
    -- A repeated click or retry of the same decision changes nothing and is not an error.
    if v_prior.actor_id=v_actor and v_prior.action=p_action and v_prior.corrected_intent=p_intent
       and v_prior.reason=v_reason and (p_action<>'link' or v_prior.opportunity_id=p_opportunity) then
      return jsonb_build_object('outcome','unchanged','opportunity_id',v_prior.opportunity_id);
    end if;
    return jsonb_build_object('outcome','already_resolved','opportunity_id',v_prior.opportunity_id);
  end if;

  if p_action='create' then
    select o.id into v_opportunity from public.romax_opportunities o
      where o.organization_id=p_org and o.source_system='gmail'
        and (o.source_thread_id=v_alert.thread_id or o.source_message_id=v_alert.first_message_id)
      limit 1;
    if v_opportunity is not null then
      return jsonb_build_object('outcome','opportunity_exists','opportunity_id',v_opportunity);
    end if;
    insert into public.romax_opportunities(organization_id,source_system,source_thread_id,source_message_id,
      subject,sender_email,received_at,snippet,classification,classification_reason,status,match_status,created_by)
    values(p_org,'gmail',v_alert.thread_id,v_alert.first_message_id,
      coalesce(v_alert.subject,'Sin asunto'),v_alert.sender_email,v_alert.received_at,v_alert.snippet,
      case when p_intent='quote_request' then 'quote_request' else 'follow_up' end,
      'human_alert_resolution','new','unmatched',v_actor)
    on conflict do nothing returning id into v_opportunity;
    if v_opportunity is null then
      -- A manual import won the race; the person can now link to it.
      select o.id into v_opportunity from public.romax_opportunities o
        where o.organization_id=p_org and o.source_system='gmail' and o.source_thread_id=v_alert.thread_id;
      return jsonb_build_object('outcome','opportunity_exists','opportunity_id',v_opportunity);
    end if;
  elsif p_action='link' then
    select o.id into v_opportunity from public.romax_opportunities o
      where o.organization_id=p_org and o.id=p_opportunity and o.status<>'discarded' for share;
    if v_opportunity is null then raise exception 'Opportunity unavailable' using errcode='22023'; end if;
  end if;

  select d.intent into v_intent from public.romax_gmail_ai_decisions d
    where d.organization_id=p_org and d.alert_id=p_alert order by d.created_at limit 1;
  insert into public.romax_gmail_ai_alert_resolutions(organization_id,alert_id,action,original_intent,original_reason,
    corrected_intent,reason,opportunity_id,actor_id)
  values(p_org,p_alert,p_action,v_intent,v_alert.reason,p_intent,v_reason,v_opportunity,v_actor);
  update public.romax_gmail_ai_alerts set
    status=case p_action when 'create' then 'confirmed' when 'link' then 'linked' else 'dismissed' end
    where organization_id=p_org and id=p_alert;
  return jsonb_build_object('outcome','resolved','opportunity_id',v_opportunity);
end $$;
revoke all on function public.romax_commercial_alert_resolve(uuid,uuid,text,text,text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.romax_commercial_alert_resolve(uuid,uuid,text,text,text,uuid) to authenticated;

-- A conversation that a person tied to an opportunity stays tied: later messages in it are follow-ups.
create or replace function public.romax_gmail_ai_match(p_org uuid,p_thread text,p_refs text[])
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_refs text[]; v_ids uuid[]; v_matched text[];
begin
  select coalesce(array_agg(distinct public.romax_gmail_ai_ref(x)),'{}') into v_refs
    from unnest(coalesce(p_refs,'{}')) x;
  if exists(select 1 from unnest(v_refs) r where r !~ '^(SC-[0-9]{4,12}(-[0-9]{4})?|RMX-[0-9]{4}-[0-9]{3,12})$') then
    raise exception 'invalid reference' using errcode='22023';
  end if;
  with refs as (select unnest(v_refs) as r),
  hits as (
    select o.id, null::text as r from public.romax_opportunities o
      where o.organization_id=p_org and o.source_system='gmail' and o.source_thread_id=p_thread
    union
    select h.opportunity_id, null::text from public.romax_gmail_ai_alert_resolutions h
      join public.romax_gmail_ai_alerts a on a.organization_id=h.organization_id and a.id=h.alert_id
      where h.organization_id=p_org and a.thread_id=p_thread and h.opportunity_id is not null
    union
    select d.opportunity_id, refs.r from public.romax_gmail_ai_decisions d join refs on refs.r=any(d.refs)
      where d.organization_id=p_org and d.opportunity_id is not null
    union
    select c.opportunity_id, refs.r from public.romax_request_current c
      join refs on public.romax_gmail_ai_ref(c.snapshot->>'reference')=refs.r
      where c.organization_id=p_org
    union
    select o.id, refs.r from public.romax_opportunities o
      join refs on upper(coalesce(o.subject,'')) ~ ('\m'||replace(refs.r,'-','[-[:space:]]?')||'(?![-0-9])')
      where o.organization_id=p_org
  )
  select coalesce(array_agg(distinct h.id),'{}'), coalesce(array_agg(distinct h.r) filter (where h.r is not null),'{}')
    into v_ids, v_matched from hits h;
  return jsonb_build_object(
    'status', case
      when cardinality(v_ids)>1 or (cardinality(v_refs)>1 and not v_refs <@ v_matched) then 'conflict'
      when cardinality(v_ids)=1 then 'unique'
      else 'none' end,
    'opportunity_ids', to_jsonb(v_ids));
end $$;

create or replace function public.romax_gmail_ai_sender_trusted(
  p_org uuid,p_opportunity uuid,p_thread text,p_sender text,p_own_sent boolean)
returns boolean language sql stable security invoker set search_path='' as $$
  with s as (
    select lower(trim(coalesce(p_sender,''))) as address,
           split_part(lower(trim(coalesce(p_sender,''))),'@',2) as domain
  )
  select
    exists(select 1 from public.romax_opportunities o
      where o.organization_id=p_org and o.id=p_opportunity
        and o.source_system='gmail' and o.source_thread_id=p_thread)
    or exists(select 1 from public.romax_gmail_ai_decisions d
      where d.organization_id=p_org and d.opportunity_id=p_opportunity and d.thread_id=p_thread)
    or exists(select 1 from public.romax_gmail_ai_alert_resolutions h
      join public.romax_gmail_ai_alerts a on a.organization_id=h.organization_id and a.id=h.alert_id
      where h.organization_id=p_org and h.opportunity_id=p_opportunity and a.thread_id=p_thread)
    or exists(select 1 from s where coalesce(p_own_sent,false) and s.domain='romaxfm.com')
    or exists(select 1 from public.romax_opportunities o, s
      where o.organization_id=p_org and o.id=p_opportunity
        and s.address ~ '^[^@[:space:]]+@[^@[:space:]]+$' and s.domain<>'romaxfm.com'
        and (lower(o.sender_email)=s.address
          or (split_part(lower(o.sender_email),'@',2)=s.domain and s.domain not in (
            'gmail.com','googlemail.com','hotmail.com','hotmail.es','outlook.com','outlook.es','live.com',
            'msn.com','yahoo.com','yahoo.es','icloud.com','me.com','aol.com','proton.me','protonmail.com'))))
$$;
