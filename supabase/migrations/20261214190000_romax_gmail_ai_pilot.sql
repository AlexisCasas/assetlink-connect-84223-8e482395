-- ACT-04A: hard limits for the automatic creation and linking pilot. Requires 20261214182000.
-- Fail closed: with auto_actions_enabled but no pilot in force, nothing is created or linked and the
-- message goes to a person. Turns nothing on and starts no pilot.
create table public.romax_gmail_ai_pilots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  daily_limit integer not null check (daily_limit between 0 and 20),
  total_limit integer not null check (total_limit between 0 and 100),
  business_days integer not null check (business_days between 1 and 30),
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  stopped_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check (expires_at>starts_at)
);
create index romax_gmail_ai_pilots_latest on public.romax_gmail_ai_pilots (organization_id,created_at desc);
alter table public.romax_gmail_ai_pilots enable row level security;
revoke all on public.romax_gmail_ai_pilots from public,anon,authenticated,service_role;
grant select on public.romax_gmail_ai_pilots to authenticated,service_role;
create policy romax_gmail_ai_pilots_read on public.romax_gmail_ai_pilots for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin']::public.organization_member_role[])
  and exists(select 1 from public.organizations o where o.id=romax_gmail_ai_pilots.organization_id
    and o.organization_type='provider_company' and o.status='active'));

-- The limits count decisions by date. A transaction's start time could predate the pilot (it may wait
-- for the organization lock), so a decision is dated when it is written.
alter table public.romax_gmail_ai_decisions alter column created_at set default clock_timestamp();

-- Midnight (Lima) that closes the Nth business day after the starting day. Saturdays, Sundays and
-- the holidays given do not count; mail received on them is still covered while the pilot runs.
create function public.romax_gmail_ai_pilot_expiry(p_start timestamptz,p_business_days integer,p_holidays date[])
returns timestamptz language plpgsql immutable security invoker set search_path='' as $$
declare v_day date:=(p_start at time zone 'America/Lima')::date; v_left integer:=p_business_days;
begin
  if p_start is null or p_business_days is null or p_business_days not between 1 and 30 then
    raise exception 'invalid pilot window' using errcode='22023';
  end if;
  while v_left>0 loop
    v_day:=v_day+1;
    if extract(isodow from v_day)<6 and not v_day=any(coalesce(p_holidays,'{}'::date[])) then v_left:=v_left-1; end if;
  end loop;
  return (v_day+1)::timestamp at time zone 'America/Lima';
end $$;

-- Null means allowed. Called by the engine while it holds the organization lock, so counts are exact.
create function public.romax_gmail_ai_pilot_gate(p_org uuid,p_action text,p_sender text)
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

-- Operator only (SQL editor). Starting a pilot does not enable automatic actions; that stays a
-- separate, explicit switch. Both functions take the engine's lock: once stop returns, nothing more
-- is created or linked.
create function public.romax_gmail_ai_pilot_start(p_org uuid,p_business_days integer default 5,
  p_daily_limit integer default 3,p_total_limit integer default 10,p_holidays date[] default '{}')
returns timestamptz language plpgsql security invoker set search_path='' as $$
declare v_now timestamptz; v_expires timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('romax_gmail_ai:'||p_org::text,0));
  perform 1 from public.organizations o
    where o.id=p_org and o.organization_type='provider_company' and o.status='active';
  if not found then raise exception 'Provider inactive' using errcode='42501'; end if;
  v_now:=clock_timestamp();
  v_expires:=public.romax_gmail_ai_pilot_expiry(v_now,p_business_days,p_holidays);
  update public.romax_gmail_ai_pilots set stopped_at=v_now where organization_id=p_org and stopped_at is null;
  insert into public.romax_gmail_ai_pilots(organization_id,daily_limit,total_limit,business_days,starts_at,expires_at,created_at)
    values(p_org,p_daily_limit,p_total_limit,p_business_days,v_now,v_expires,v_now);
  return v_expires;
end $$;

create function public.romax_gmail_ai_pilot_stop(p_org uuid)
returns void language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('romax_gmail_ai:'||p_org::text,0));
  update public.romax_gmail_ai_settings set auto_actions_enabled=false where organization_id=p_org;
  update public.romax_gmail_ai_pilots set stopped_at=clock_timestamp() where organization_id=p_org and stopped_at is null;
end $$;

revoke all on function public.romax_gmail_ai_pilot_expiry(timestamptz,integer,date[]) from public,anon,authenticated,service_role;
revoke all on function public.romax_gmail_ai_pilot_gate(uuid,text,text) from public,anon,authenticated,service_role;
revoke all on function public.romax_gmail_ai_pilot_start(uuid,integer,integer,integer,date[]) from public,anon,authenticated,service_role;
revoke all on function public.romax_gmail_ai_pilot_stop(uuid) from public,anon,authenticated,service_role;
grant execute on function public.romax_gmail_ai_pilot_gate(uuid,text,text) to service_role;

-- The action engine as installed, with the pilot gate on the two automatic effects.
create or replace function public.romax_gmail_ai_apply_core(p_org uuid,p_job uuid,p_token uuid,p_decision jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_job public.romax_gmail_ai_queue%rowtype;
  v_action text; v_requested text; v_reason text; v_intent text; v_version text;
  v_evidence jsonb; v_refs text[]; v_source jsonb; v_match jsonb; v_status text;
  v_candidates uuid[]; v_opportunity uuid; v_alert uuid;
  v_subject text; v_sender text; v_received timestamptz; v_snippet text; v_own_evidence boolean; v_pilot text;
begin
  if current_user<>'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  if p_org is null or p_job is null or p_token is null or p_decision is null
     or jsonb_typeof(p_decision)<>'object' or octet_length(p_decision::text)>16384 then
    raise exception 'invalid decision' using errcode='22023';
  end if;
  v_action:=p_decision->>'action';
  if v_action is null or v_action not in ('create','link','alert','exclude','retry') then
    raise exception 'invalid action' using errcode='22023';
  end if;

  -- Serialize commercial effects per organization: two threads quoting the same reference cannot both create.
  perform pg_advisory_xact_lock(hashtextextended('romax_gmail_ai:'||p_org::text,0));
  select * into v_job from public.romax_gmail_ai_queue where organization_id=p_org and id=p_job for update;
  if not found then return jsonb_build_object('outcome','lease_lost'); end if;
  if v_job.state='done' then
    return jsonb_build_object('outcome','noop','opportunity_id',
      (select d.opportunity_id from public.romax_gmail_ai_decisions d where d.organization_id=p_org and d.queue_id=p_job));
  end if;
  if v_job.state<>'processing' or v_job.lease_token is distinct from p_token or v_job.lease_until<=clock_timestamp() then
    return jsonb_build_object('outcome','lease_lost');
  end if;

  if v_action='retry' then
    if not public.romax_gmail_ai_finish(p_org,p_job,p_token,false,p_decision->>'error_code') then
      raise exception 'lease lost' using errcode='40001';
    end if;
    return jsonb_build_object('outcome','retry','state',
      (select q.state from public.romax_gmail_ai_queue q where q.id=p_job));
  end if;

  perform 1 from public.organizations o
    where o.id=p_org and o.organization_type='provider_company' and o.status='active' for share;
  if not found then raise exception 'Provider inactive' using errcode='42501'; end if;
  perform 1 from public.romax_gmail_connections c where c.organization_id=p_org and c.status='connected' for share;
  if not found then raise exception 'Mailbox not connected' using errcode='42501'; end if;

  v_requested:=v_action;
  v_reason:=p_decision->>'reason';
  v_intent:=p_decision->>'intent';
  v_version:=p_decision->>'classifier_version';
  v_evidence:=coalesce(p_decision->'evidence','[]'::jsonb);
  v_source:=p_decision->'source';
  if v_reason is null or v_reason !~ '^[a-z_]{1,64}$' or v_version is null
     or jsonb_typeof(v_evidence)<>'array' or jsonb_array_length(v_evidence)>5
     or jsonb_typeof(coalesce(p_decision->'references','[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(p_decision->'references','[]'::jsonb))>10 then
    raise exception 'invalid decision' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_array_elements(v_evidence) e
            where jsonb_typeof(e)<>'object' or coalesce(e->>'messageId','')='' or coalesce(e->>'excerpt','')='') then
    raise exception 'invalid evidence' using errcode='22023';
  end if;
  v_own_evidence:=exists(select 1 from jsonb_array_elements(v_evidence) e where e->>'messageId'=v_job.message_id);
  -- Minimum evidence only: short excerpts, never whole bodies.
  select coalesce(jsonb_agg(jsonb_build_object('messageId',left(e->>'messageId',200),'excerpt',left(e->>'excerpt',300))),'[]'::jsonb)
    into v_evidence from jsonb_array_elements(v_evidence) e;
  select coalesce(array_agg(distinct public.romax_gmail_ai_ref(x)),'{}') into v_refs
    from jsonb_array_elements_text(coalesce(p_decision->'references','[]'::jsonb)) x;

  v_match:=public.romax_gmail_ai_match(p_org,v_job.thread_id,v_refs);
  v_status:=v_match->>'status';
  select coalesce(array_agg(x::uuid),'{}') into v_candidates from jsonb_array_elements_text(v_match->'opportunity_ids') x;

  if v_action in ('create','link') then
    if not v_own_evidence then
      v_action:='alert'; v_reason:='evidence_not_from_message';
    elsif not coalesce((select s.auto_actions_enabled from public.romax_gmail_ai_settings s where s.organization_id=p_org),false) then
      v_action:='alert'; v_reason:='automation_disabled';
    elsif v_status='conflict' then
      v_action:='alert'; v_reason:='conflicting_match';
    elsif coalesce(v_source->>'sender_authenticated','')<>'true' then
      -- gmail-ia-03a: no commercial effect from a sender the server could not authenticate.
      v_action:='alert'; v_reason:='unauthenticated_sender';
    end if;
  end if;

  if v_action='create' then
    if v_intent is distinct from 'quote_request' then
      v_action:='alert'; v_reason:='not_a_new_request';
    elsif v_status='unique' then
      v_action:='link'; v_reason:='existing_opportunity';
    elsif exists(select 1 from public.romax_gmail_ai_alerts a
                 where a.organization_id=p_org and a.thread_id=v_job.thread_id and a.status='pending') then
      v_action:='alert'; v_reason:='pending_alert';
    end if;
  end if;

  if v_action='create' then
    v_subject:=v_source->>'subject';
    v_sender:=v_source->>'sender';
    v_received:=(v_source->>'received_at')::timestamptz;
    v_snippet:=v_source->>'snippet';
    if v_subject is null or length(v_subject)>500 or v_received is null or v_received>clock_timestamp()+interval '5 minutes'
       or length(coalesce(v_sender,''))>320 or length(coalesce(v_snippet,''))>500 then
      raise exception 'invalid source' using errcode='22023';
    end if;
    -- Same request sent again in a different conversation, with no reference code.
    select coalesce(array_agg(o.id),'{}') into v_candidates from public.romax_opportunities o
      where o.organization_id=p_org and o.status<>'discarded'
        and lower(o.sender_email)=lower(v_sender)
        and o.received_at between v_received-interval '30 days' and v_received+interval '30 days'
        and lower(trim(regexp_replace(coalesce(o.subject,''),'^[[:space:]]*((re|rv|fw|fwd|reenv)[[:space:]]*:[[:space:]]*)+','','i')))
          = lower(trim(regexp_replace(v_subject,'^[[:space:]]*((re|rv|fw|fwd|reenv)[[:space:]]*:[[:space:]]*)+','','i')));
    -- ACT-04A: the pilot gate runs last, so every earlier reason to ask a person still wins.
    v_pilot:=public.romax_gmail_ai_pilot_gate(p_org,'create',v_sender);
    if cardinality(v_candidates)>0 then
      v_action:='alert'; v_reason:='possible_duplicate';
    elsif v_pilot is not null then
      v_action:='alert'; v_reason:=v_pilot; v_candidates:='{}';
    else
      -- Client, site and contact stay unassigned until a person identifies them.
      insert into public.romax_opportunities(organization_id,source_system,source_thread_id,source_message_id,
        subject,sender_email,received_at,snippet,classification,classification_reason,status,match_status,created_by)
      values(p_org,'gmail',v_job.thread_id,v_job.message_id,v_subject,v_sender,v_received,v_snippet,
        'quote_request','gmail_ai:'||v_reason,'new','unmatched',null)
      on conflict do nothing returning id into v_opportunity;
      if v_opportunity is null then
        -- A manual import won the race.
        select o.id into v_opportunity from public.romax_opportunities o
          where o.organization_id=p_org and o.source_system='gmail' and o.source_thread_id=v_job.thread_id;
        if v_opportunity is null then raise exception 'Gmail identity conflict' using errcode='23505'; end if;
        v_action:='link'; v_reason:='existing_opportunity';
      end if;
    end if;
  elsif v_action='link' then
    if v_status<>'unique' then
      v_action:='alert'; v_reason:='no_unique_match';
    else
      v_opportunity:=v_candidates[1];
      if exists(select 1 from public.romax_opportunities o where o.id=v_opportunity and o.status='discarded') then
        v_action:='alert'; v_reason:='matched_discarded'; v_opportunity:=null;
      end if;
    end if;
  elsif v_action='exclude' and v_reason<>'confirmed_spam' and v_status<>'none' then
    v_action:='alert'; v_reason:='exclusion_matches_opportunity';
  end if;

  -- A reference code alone never links: the sender must be tied to that request (gmail-ia-01f).
  if v_action='link' and not public.romax_gmail_ai_sender_trusted(p_org,v_opportunity,v_job.thread_id,
       v_source->>'sender',coalesce(v_source->>'own_sent'='true',false)) then
    v_action:='alert'; v_reason:='unverified_sender'; v_candidates:=array[v_opportunity]; v_opportunity:=null;
  end if;

  if v_action='link' then
    v_pilot:=public.romax_gmail_ai_pilot_gate(p_org,'link',v_source->>'sender');
    if v_pilot is not null then
      v_action:='alert'; v_reason:=v_pilot; v_candidates:=array[v_opportunity]; v_opportunity:=null;
    end if;
  end if;

  -- Linking records the event only: opportunity status, dates and prices are never modified here.
  if v_action='alert' then
    insert into public.romax_gmail_ai_alerts(organization_id,thread_id,first_message_id,reason,evidence,candidate_opportunity_ids)
    values(p_org,v_job.thread_id,v_job.message_id,v_reason,v_evidence,v_candidates)
    on conflict (organization_id,thread_id) where status='pending' do nothing
    returning id into v_alert;
    if v_alert is null then
      select a.id into strict v_alert from public.romax_gmail_ai_alerts a
        where a.organization_id=p_org and a.thread_id=v_job.thread_id and a.status='pending';
    end if;
    v_opportunity:=null;
  end if;

  insert into public.romax_gmail_ai_decisions(organization_id,queue_id,message_id,thread_id,requested_action,action,
    reason,intent,classifier_version,evidence,refs,opportunity_id,alert_id)
  values(p_org,p_job,v_job.message_id,v_job.thread_id,v_requested,v_action,
    v_reason,v_intent,v_version,v_evidence,v_refs,v_opportunity,v_alert);

  -- If the lease expired while working, abort everything above.
  if not public.romax_gmail_ai_finish(p_org,p_job,p_token,true) then
    raise exception 'lease lost' using errcode='40001';
  end if;
  return jsonb_build_object('outcome','applied','action',v_action,'reason',v_reason,
    'opportunity_id',v_opportunity,'alert_id',v_alert);
end $$;
