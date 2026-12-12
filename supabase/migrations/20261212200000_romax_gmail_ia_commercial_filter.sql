-- GMAIL-IA-05: recoverable exclusion history and validated human feedback. Not applied to Cloud.
-- Requires 20261211190000, 20261212120000 and 20261212180000. Turns nothing on.

-- What was left out, with enough to recognise it. The mail itself is never touched.
create table public.romax_gmail_ai_exclusions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  thread_id text not null,
  message_id text not null,
  reason text not null check (reason ~ '^[a-z_]{1,64}$'),
  intent text check (length(intent)<=40),
  subject text check (length(subject)<=500),
  sender_email text check (length(sender_email)<=320),
  received_at timestamptz,
  snippet text check (length(snippet)<=500),
  created_at timestamptz not null default clock_timestamp(),
  recovered_at timestamptz,
  recovered_by uuid references auth.users(id),
  alert_id uuid,
  unique (organization_id,message_id),
  foreign key (organization_id,alert_id) references public.romax_gmail_ai_alerts(organization_id,id),
  check ((recovered_at is null) = (recovered_by is null) and (recovered_at is null) = (alert_id is null))
);
create index romax_gmail_ai_exclusions_recent on public.romax_gmail_ai_exclusions (organization_id,created_at desc)
  where recovered_at is null;
alter table public.romax_gmail_ai_exclusions enable row level security;
revoke all on public.romax_gmail_ai_exclusions from public,anon,authenticated,service_role;
grant select,insert on public.romax_gmail_ai_exclusions to service_role;
grant select on public.romax_gmail_ai_exclusions to authenticated;
create policy romax_gmail_ai_exclusions_read on public.romax_gmail_ai_exclusions for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin','manager','quote_manager']::public.organization_member_role[])
  and exists(select 1 from public.organizations o where o.id=romax_gmail_ai_exclusions.organization_id
    and o.organization_type='provider_company' and o.status='active'));

-- The 03F wrapper, plus the exclusion record in the same transaction.
create or replace function public.romax_gmail_ai_apply(p_org uuid,p_job uuid,p_token uuid,p_decision jsonb)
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
  elsif v_result->>'action'='exclude' and jsonb_typeof(v_source)='object' then
    insert into public.romax_gmail_ai_exclusions(organization_id,thread_id,message_id,reason,intent,
      subject,sender_email,received_at,snippet)
    select d.organization_id,d.thread_id,d.message_id,d.reason,d.intent,
      left(v_source->>'subject',500),left(v_source->>'sender',320),
      (v_source->>'received_at')::timestamptz,left(v_source->>'snippet',500)
    from public.romax_gmail_ai_decisions d
    where d.organization_id=p_org and d.queue_id=p_job and d.action='exclude'
    on conflict (organization_id,message_id) do nothing;
  end if;
  return v_result;
end $$;

-- What people already decided about one sender. A fixed rule over their decisions, not model training.
create function public.romax_gmail_ai_sender_feedback(p_org uuid,p_sender text)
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
revoke all on function public.romax_gmail_ai_sender_feedback(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.romax_gmail_ai_sender_feedback(uuid,text) to service_role;

-- A person brings an excluded message back as a pending alert, then decides it like any other.
-- SECURITY DEFINER for the same reason as romax_commercial_alert_resolve.
create function public.romax_commercial_exclusion_recover(p_org uuid,p_exclusion uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_actor uuid := auth.uid();
  v_row public.romax_gmail_ai_exclusions%rowtype;
  v_alert uuid;
begin
  if v_actor is null then raise exception 'Access denied' using errcode='42501'; end if;
  perform 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
    where m.organization_id=p_org and m.user_id=v_actor and m.is_active
      and m.role in ('owner','admin','manager','quote_manager')
      and o.organization_type='provider_company' and o.status='active'
    for share of m;
  if not found then raise exception 'Access denied' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended('romax_gmail_ai:'||p_org::text,0));
  select * into v_row from public.romax_gmail_ai_exclusions x
    where x.organization_id=p_org and x.id=p_exclusion for update;
  if not found then raise exception 'Exclusion not found' using errcode='P0002'; end if;
  if v_row.recovered_at is not null then
    return jsonb_build_object('outcome','unchanged','alert_id',v_row.alert_id);
  end if;

  insert into public.romax_gmail_ai_alerts(organization_id,thread_id,first_message_id,reason,
    subject,sender_email,received_at,snippet)
  values(p_org,v_row.thread_id,v_row.message_id,'recovered_from_exclusion',
    v_row.subject,v_row.sender_email,v_row.received_at,v_row.snippet)
  on conflict (organization_id,thread_id) where status='pending' do nothing
  returning id into v_alert;
  if v_alert is null then
    select a.id into strict v_alert from public.romax_gmail_ai_alerts a
      where a.organization_id=p_org and a.thread_id=v_row.thread_id and a.status='pending';
  end if;
  update public.romax_gmail_ai_exclusions set recovered_at=clock_timestamp(),recovered_by=v_actor,alert_id=v_alert
    where id=v_row.id;
  return jsonb_build_object('outcome','recovered','alert_id',v_alert);
end $$;
revoke all on function public.romax_commercial_exclusion_recover(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.romax_commercial_exclusion_recover(uuid,uuid) to authenticated;
