-- GMAIL-IA-01C: commercial action engine. Migration candidate; disposable QA only.
-- Requires the full One Facility schema plus supabase/qa/gmail-ia-01b/queue.sql.
-- Every commercial effect and the queue completion happen in ONE transaction.
begin;

alter table public.romax_gmail_ai_queue
  add constraint romax_gmail_ai_queue_tenant_unique unique (organization_id,id);

-- Feature flag. No row means OFF. The worker can read it but never change it.
create table public.romax_gmail_ai_settings (
  organization_id uuid primary key references public.organizations(id),
  auto_actions_enabled boolean not null default false
);
alter table public.romax_gmail_ai_settings enable row level security;
revoke all on public.romax_gmail_ai_settings from public,anon,authenticated,service_role;
grant select on public.romax_gmail_ai_settings to service_role;

create table public.romax_gmail_ai_alerts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  thread_id text not null,
  first_message_id text not null,
  reason text not null check (reason ~ '^[a-z_]{1,64}$'),
  evidence jsonb not null default '[]'::jsonb,
  candidate_opportunity_ids uuid[] not null default '{}',
  status text not null default 'pending' check (status in ('pending','confirmed','linked','dismissed')),
  created_at timestamptz not null default now(),
  unique (organization_id,id)
);
-- One open alert per conversation.
create unique index romax_gmail_ai_alerts_pending_uidx
  on public.romax_gmail_ai_alerts (organization_id,thread_id) where status='pending';

-- Append-only audit: exactly one terminal decision per queued message.
create table public.romax_gmail_ai_decisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  queue_id uuid not null,
  message_id text not null,
  thread_id text not null,
  requested_action text not null check (requested_action in ('create','link','alert','exclude')),
  action text not null check (action in ('create','link','alert','exclude')),
  reason text not null check (reason ~ '^[a-z_]{1,64}$'),
  intent text check (intent in ('quote_request','follow_up','adjustment','quoted','operational','award','promotion','spam','other','ambiguous')),
  classifier_version text not null check (length(classifier_version) between 1 and 80),
  evidence jsonb not null default '[]'::jsonb,
  refs text[] not null default '{}',
  opportunity_id uuid,
  alert_id uuid,
  created_at timestamptz not null default now(),
  unique (organization_id,queue_id),
  unique (organization_id,message_id),
  foreign key (organization_id,queue_id) references public.romax_gmail_ai_queue(organization_id,id),
  foreign key (organization_id,opportunity_id) references public.romax_opportunities(organization_id,id),
  foreign key (organization_id,alert_id) references public.romax_gmail_ai_alerts(organization_id,id),
  check ((action in ('create','link')) = (opportunity_id is not null)),
  check ((action='alert') = (alert_id is not null))
);
create index romax_gmail_ai_decisions_opportunity on public.romax_gmail_ai_decisions (organization_id,opportunity_id)
  where opportunity_id is not null;
create trigger romax_gmail_ai_decisions_immutable before update or delete or truncate
on public.romax_gmail_ai_decisions for each statement execute function public.romax_guard_gmail_import_audit();

create table public.romax_gmail_ai_recoveries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  queue_id uuid not null,
  actor_id uuid not null,
  previous_error text,
  recovered_at timestamptz not null default now(),
  foreign key (organization_id,queue_id) references public.romax_gmail_ai_queue(organization_id,id)
);
create trigger romax_gmail_ai_recoveries_immutable before update or delete or truncate
on public.romax_gmail_ai_recoveries for each statement execute function public.romax_guard_gmail_import_audit();

alter table public.romax_gmail_ai_alerts enable row level security;
alter table public.romax_gmail_ai_decisions enable row level security;
alter table public.romax_gmail_ai_recoveries enable row level security;
revoke all on public.romax_gmail_ai_alerts, public.romax_gmail_ai_decisions, public.romax_gmail_ai_recoveries
  from public,anon,authenticated,service_role;
grant select,insert on public.romax_gmail_ai_alerts, public.romax_gmail_ai_decisions, public.romax_gmail_ai_recoveries
  to service_role;
grant select on public.romax_gmail_ai_alerts, public.romax_gmail_ai_decisions to authenticated;

create policy romax_gmail_ai_alerts_read on public.romax_gmail_ai_alerts for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin','manager','quote_manager']::public.organization_member_role[])
  and exists(select 1 from public.organizations o where o.id=romax_gmail_ai_alerts.organization_id
    and o.organization_type='provider_company' and o.status='active'));
create policy romax_gmail_ai_decisions_read on public.romax_gmail_ai_decisions for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin','manager','quote_manager']::public.organization_member_role[])
  and exists(select 1 from public.organizations o where o.id=romax_gmail_ai_decisions.organization_id
    and o.organization_type='provider_company' and o.status='active'));

create function public.romax_gmail_ai_ref(p text) returns text
language sql immutable security invoker set search_path='' as $$
  select regexp_replace(regexp_replace(upper(trim(p)),'[[:space:]]+','-','g'),'^(SC|RMX)-*','\1-')
$$;

-- Resolves the opportunity for a message from exact identifiers only (thread or reference code).
create function public.romax_gmail_ai_match(p_org uuid,p_thread text,p_refs text[])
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

-- Applies a server-built decision and completes the job atomically.
-- The database re-checks flag, match, duplicates and lease; it can only make a decision MORE conservative.
create function public.romax_gmail_ai_apply(p_org uuid,p_job uuid,p_token uuid,p_decision jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_job public.romax_gmail_ai_queue%rowtype;
  v_action text; v_requested text; v_reason text; v_intent text; v_version text;
  v_evidence jsonb; v_refs text[]; v_source jsonb; v_match jsonb; v_status text;
  v_candidates uuid[]; v_opportunity uuid; v_alert uuid;
  v_subject text; v_sender text; v_received timestamptz; v_snippet text; v_own_evidence boolean;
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
    if cardinality(v_candidates)>0 then
      v_action:='alert'; v_reason:='possible_duplicate';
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

-- Controlled dead-letter recovery, requested by an owner or admin through the server.
create function public.romax_gmail_ai_requeue(p_org uuid,p_job uuid,p_actor uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare v_error text;
begin
  if current_user<>'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  perform 1 from public.organization_members m
    where m.organization_id=p_org and m.user_id=p_actor and m.is_active and m.role in ('owner','admin') for share;
  if not found then raise exception 'Access denied' using errcode='42501'; end if;
  select q.error_code into v_error from public.romax_gmail_ai_queue q
    where q.organization_id=p_org and q.id=p_job and q.state='dead' for update;
  if not found then return false; end if;
  update public.romax_gmail_ai_queue set state='retry',attempts=0,available_at=clock_timestamp(),error_code=null
    where organization_id=p_org and id=p_job;
  insert into public.romax_gmail_ai_recoveries(organization_id,queue_id,actor_id,previous_error)
    values(p_org,p_job,p_actor,v_error);
  return true;
end $$;

revoke all on function public.romax_gmail_ai_ref(text),
  public.romax_gmail_ai_match(uuid,text,text[]),
  public.romax_gmail_ai_apply(uuid,uuid,uuid,jsonb),
  public.romax_gmail_ai_requeue(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.romax_gmail_ai_ref(text),
  public.romax_gmail_ai_match(uuid,text,text[]),
  public.romax_gmail_ai_apply(uuid,uuid,uuid,jsonb),
  public.romax_gmail_ai_requeue(uuid,uuid,uuid) to service_role;
commit;
