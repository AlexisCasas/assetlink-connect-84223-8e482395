-- GMAIL-IA-03A: shadow evaluation of the AI classifier. Additive and independent of the
-- GMAIL-IA action engine: nothing here reads from or writes to opportunities, alerts or queue.
-- Not applied to Cloud.
--
-- Rules enforced here, not only in the application:
--   * one conversation is sampled once, ever, so pilot and evaluation never share one;
--   * predictions are unreadable until every item of the run has a human label;
--   * labels and predictions are append-only, corrections are new versions;
--   * only pilot items can become examples, so the evaluation sample stays clean;
--   * total AI spend of an organization's evaluations never exceeds USD 2.

create table public.romax_ai_shadow_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  kind text not null check (kind in ('pilot','evaluation')),
  status text not null default 'sampling' check (status in ('sampling','labeling','review','closed')),
  seed text not null check (seed ~ '^[A-Za-z0-9_-]{8,64}$'),
  window_start timestamptz not null,
  window_end timestamptz not null,
  quotas jsonb not null check (jsonb_typeof(quotas)='object'),
  pool_hash text check (pool_hash ~ '^[0-9a-f]{64}$'),
  sample_position integer not null default 0 check (sample_position>=0),
  model text not null check (length(model) between 1 and 100),
  prompt_version text not null check (length(prompt_version) between 1 and 40),
  budget_usd numeric(8,4) not null default 2 check (budget_usd>0 and budget_usd<=2),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  revealed_by uuid,
  revealed_at timestamptz,
  closed_by uuid,
  closed_at timestamptz,
  unique (organization_id,id),
  check (window_end>window_start)
);

create table public.romax_ai_shadow_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  run_id uuid not null,
  message_id text not null check (message_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  thread_id text not null check (thread_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  -- Hash of sender, subject and opening text: the same mail sent twice is sampled once.
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  -- Preselection group, hidden from the person labelling because it hints at an answer.
  stratum text not null check (stratum in ('likely_request','commercial_other','non_commercial','hard')),
  position integer not null check (position>0),
  received_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  unique (organization_id,id),
  unique (organization_id,thread_id),
  unique (organization_id,fingerprint),
  unique (run_id,position),
  foreign key (organization_id,run_id) references public.romax_ai_shadow_runs(organization_id,id)
);

create table public.romax_ai_shadow_labels (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  item_id uuid not null,
  version integer not null check (version>0),
  intent text not null check (intent in ('quote_request','follow_up','adjustment','quoted','operational','award','promotion','spam','other','ambiguous','not_evaluable')),
  should_create boolean not null,
  note text check (length(note)<=300),
  -- True when the person had already seen the prediction: not a blind label.
  after_reveal boolean not null,
  labeled_by uuid not null,
  labeled_at timestamptz not null default clock_timestamp(),
  unique (organization_id,id),
  unique (item_id,version),
  foreign key (organization_id,item_id) references public.romax_ai_shadow_items(organization_id,id),
  check (intent<>'not_evaluable' or not should_create)
);

create table public.romax_ai_shadow_predictions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  item_id uuid not null unique,
  model text not null check (length(model) between 1 and 100),
  prompt_version text not null check (length(prompt_version) between 1 and 40),
  classifier_called boolean not null,
  valid boolean not null,
  error_code text check (error_code ~ '^[a-z_]{1,64}$'),
  intent text check (intent in ('quote_request','follow_up','adjustment','quoted','operational','award','promotion','spam','other','ambiguous')),
  -- What the engine would have done. Recorded only.
  would_action text check (would_action in ('create','link','alert','exclude')),
  would_reason text check (would_reason ~ '^[a-z_]{1,64}$'),
  rules_category text not null check (rules_category in ('quote_request','follow_up','adjustment','quoted','operational','other','review')),
  sender_status text not null check (sender_status in ('authenticated','failed','unknown')),
  sender_reason text not null check (sender_reason ~ '^[a-z_]{1,64}$'),
  input_tokens integer not null default 0 check (input_tokens>=0),
  output_tokens integer not null default 0 check (output_tokens>=0),
  cost_usd numeric(14,6) not null default 0 check (cost_usd>=0),
  latency_ms integer not null default 0 check (latency_ms>=0),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id,item_id) references public.romax_ai_shadow_items(organization_id,id)
);

create table public.romax_ai_shadow_usage (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  item_id uuid not null,
  status text not null default 'reserved' check (status in ('reserved','ok','error')),
  cost_usd numeric(14,6) not null check (cost_usd>=0),
  input_tokens integer check (input_tokens>=0),
  output_tokens integer check (output_tokens>=0),
  created_at timestamptz not null default clock_timestamp(),
  settled_at timestamptz,
  foreign key (organization_id,item_id) references public.romax_ai_shadow_items(organization_id,id)
);
create index romax_ai_shadow_usage_org on public.romax_ai_shadow_usage (organization_id);

-- Masked evidence excerpt. Kept apart so it can be deleted without rewriting results.
create table public.romax_ai_shadow_evidence (
  item_id uuid primary key,
  organization_id uuid not null,
  excerpt text not null check (length(excerpt) between 1 and 300),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id,item_id) references public.romax_ai_shadow_items(organization_id,id)
);

-- Human-validated examples for future prompts, versioned per organization.
create table public.romax_ai_shadow_examples (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  item_id uuid not null,
  label_id uuid not null unique,
  dataset_version integer not null check (dataset_version>0),
  intent text not null,
  should_create boolean not null,
  masked_text text check (length(masked_text) between 1 and 1500),
  created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  retired_at timestamptz,
  unique (organization_id,dataset_version),
  foreign key (organization_id,item_id) references public.romax_ai_shadow_items(organization_id,id),
  foreign key (organization_id,label_id) references public.romax_ai_shadow_labels(organization_id,id)
);

create trigger romax_ai_shadow_labels_immutable before update or delete or truncate
on public.romax_ai_shadow_labels for each statement execute function public.romax_guard_gmail_import_audit();
create trigger romax_ai_shadow_predictions_immutable before update or delete or truncate
on public.romax_ai_shadow_predictions for each statement execute function public.romax_guard_gmail_import_audit();

create function public.romax_ai_shadow_example_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if not exists(select 1 from public.romax_ai_shadow_items i
      join public.romax_ai_shadow_runs r on r.id=i.run_id
      where i.id=new.item_id and i.organization_id=new.organization_id
        and r.kind='pilot' and r.status in ('review','closed')) then
    raise exception 'only reviewed pilot items can become examples' using errcode='23514';
  end if;
  return new;
end $$;
create trigger romax_ai_shadow_examples_pilot_only before insert on public.romax_ai_shadow_examples
for each row execute function public.romax_ai_shadow_example_guard();

alter table public.romax_ai_shadow_runs enable row level security;
alter table public.romax_ai_shadow_items enable row level security;
alter table public.romax_ai_shadow_labels enable row level security;
alter table public.romax_ai_shadow_predictions enable row level security;
alter table public.romax_ai_shadow_usage enable row level security;
alter table public.romax_ai_shadow_evidence enable row level security;
alter table public.romax_ai_shadow_examples enable row level security;

revoke all on public.romax_ai_shadow_runs, public.romax_ai_shadow_items, public.romax_ai_shadow_labels,
  public.romax_ai_shadow_predictions, public.romax_ai_shadow_usage, public.romax_ai_shadow_evidence,
  public.romax_ai_shadow_examples from public,anon,authenticated,service_role;
grant select,insert,update on public.romax_ai_shadow_runs, public.romax_ai_shadow_usage to service_role;
grant select,insert on public.romax_ai_shadow_items, public.romax_ai_shadow_labels, public.romax_ai_shadow_predictions to service_role;
grant select,insert,delete on public.romax_ai_shadow_evidence to service_role;
grant select,insert on public.romax_ai_shadow_examples to service_role;
grant update (masked_text,retired_at) on public.romax_ai_shadow_examples to service_role;

grant select on public.romax_ai_shadow_runs, public.romax_ai_shadow_labels, public.romax_ai_shadow_predictions,
  public.romax_ai_shadow_evidence, public.romax_ai_shadow_examples to authenticated;
grant select (id,organization_id,run_id,message_id,thread_id,position,received_at,created_at)
  on public.romax_ai_shadow_items to authenticated;

create policy romax_ai_shadow_runs_read on public.romax_ai_shadow_runs for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin']::public.organization_member_role[]));
create policy romax_ai_shadow_items_read on public.romax_ai_shadow_items for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin']::public.organization_member_role[]));
create policy romax_ai_shadow_labels_read on public.romax_ai_shadow_labels for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin']::public.organization_member_role[]));
create policy romax_ai_shadow_examples_read on public.romax_ai_shadow_examples for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin']::public.organization_member_role[]));
-- Blind labelling.
create policy romax_ai_shadow_predictions_read on public.romax_ai_shadow_predictions for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin']::public.organization_member_role[])
  and exists(select 1 from public.romax_ai_shadow_items i join public.romax_ai_shadow_runs r on r.id=i.run_id
    where i.id=romax_ai_shadow_predictions.item_id and r.status in ('review','closed')));
create policy romax_ai_shadow_evidence_read on public.romax_ai_shadow_evidence for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin']::public.organization_member_role[])
  and exists(select 1 from public.romax_ai_shadow_items i join public.romax_ai_shadow_runs r on r.id=i.run_id
    where i.id=romax_ai_shadow_evidence.item_id and r.status in ('review','closed')));

-- Server only, on behalf of a verified owner or admin.
create function public.romax_ai_shadow_actor(p_org uuid,p_actor uuid) returns void
language plpgsql stable security invoker set search_path='' as $$
begin
  if current_user<>'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  if not exists(select 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
      where m.organization_id=p_org and m.user_id=p_actor and m.is_active and m.role in ('owner','admin')
        and o.organization_type='provider_company' and o.status='active') then
    raise exception 'Not allowed' using errcode='42501';
  end if;
end $$;

create function public.romax_ai_shadow_create(
  p_org uuid,p_actor uuid,p_kind text,p_seed text,p_start timestamptz,p_end timestamptz,p_quotas jsonb,p_model text,p_prompt text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_id uuid;
begin
  perform public.romax_ai_shadow_actor(p_org,p_actor);
  -- A closed window in the past keeps the candidate pool, and so the sample, reproducible.
  if p_end is null or p_start is null or p_end>clock_timestamp()-interval '1 hour' or p_end-p_start>interval '400 days' then
    raise exception 'invalid window' using errcode='22023';
  end if;
  insert into public.romax_ai_shadow_runs(organization_id,kind,seed,window_start,window_end,quotas,model,prompt_version,created_by)
    values(p_org,p_kind,p_seed,p_start,p_end,p_quotas,p_model,p_prompt,p_actor) returning id into v_id;
  return v_id;
end $$;

-- One batch of the sample and the position reached, together.
create function public.romax_ai_shadow_add_items(
  p_org uuid,p_actor uuid,p_run uuid,p_items jsonb,p_expected integer,p_position integer,p_pool text,p_done boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_run public.romax_ai_shadow_runs%rowtype; v_item jsonb; v_added integer:=0; v_count integer; v_next integer;
begin
  perform public.romax_ai_shadow_actor(p_org,p_actor);
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>100 then
    raise exception 'invalid batch' using errcode='22023';
  end if;
  select * into v_run from public.romax_ai_shadow_runs where organization_id=p_org and id=p_run for update;
  if not found or v_run.status<>'sampling' then raise exception 'run is not sampling' using errcode='55000'; end if;
  if v_run.sample_position<>p_expected or p_position<p_expected then
    raise exception 'sampling moved meanwhile' using errcode='40001';
  end if;
  if v_run.pool_hash is not null and v_run.pool_hash<>p_pool then
    raise exception 'candidate pool changed' using errcode='55000';
  end if;
  select coalesce(max(position),0) into v_next from public.romax_ai_shadow_items where run_id=p_run;
  for v_item in select value from jsonb_array_elements(p_items) loop
    insert into public.romax_ai_shadow_items(organization_id,run_id,message_id,thread_id,fingerprint,stratum,position,received_at)
    values(p_org,p_run,v_item->>'message_id',v_item->>'thread_id',v_item->>'fingerprint',v_item->>'stratum',v_next+1,
      (v_item->>'received_at')::timestamptz)
    on conflict do nothing;
    get diagnostics v_count=row_count;
    v_next:=v_next+v_count; v_added:=v_added+v_count;
  end loop;
  update public.romax_ai_shadow_runs
    set sample_position=p_position,pool_hash=p_pool,
        status=case when p_done and v_next>0 then 'labeling' else 'sampling' end
    where id=p_run;
  return jsonb_build_object('added',v_added,'total',v_next);
end $$;

create function public.romax_ai_shadow_label(
  p_org uuid,p_actor uuid,p_item uuid,p_intent text,p_should_create boolean,p_note text)
returns integer language plpgsql security invoker set search_path='' as $$
declare v_status text; v_version integer;
begin
  perform public.romax_ai_shadow_actor(p_org,p_actor);
  select r.status into v_status from public.romax_ai_shadow_items i
    join public.romax_ai_shadow_runs r on r.id=i.run_id
    where i.organization_id=p_org and i.id=p_item for update of r;
  if v_status is null or v_status not in ('labeling','review') then
    raise exception 'item cannot be labelled now' using errcode='55000';
  end if;
  select coalesce(max(version),0)+1 into v_version from public.romax_ai_shadow_labels where item_id=p_item;
  insert into public.romax_ai_shadow_labels(organization_id,item_id,version,intent,should_create,note,after_reveal,labeled_by)
    values(p_org,p_item,v_version,p_intent,p_should_create,nullif(trim(p_note),''),v_status='review',p_actor);
  return v_version;
end $$;

create function public.romax_ai_shadow_reveal(p_org uuid,p_actor uuid,p_run uuid)
returns void language plpgsql security invoker set search_path='' as $$
begin
  perform public.romax_ai_shadow_actor(p_org,p_actor);
  perform 1 from public.romax_ai_shadow_runs where organization_id=p_org and id=p_run and status='labeling' for update;
  if not found then raise exception 'run is not being labelled' using errcode='55000'; end if;
  if exists(select 1 from public.romax_ai_shadow_items i where i.run_id=p_run
      and not exists(select 1 from public.romax_ai_shadow_labels l where l.item_id=i.id)) then
    raise exception 'items still without label' using errcode='55000';
  end if;
  update public.romax_ai_shadow_runs set status='review',revealed_by=p_actor,revealed_at=clock_timestamp() where id=p_run;
end $$;

create function public.romax_ai_shadow_close(p_org uuid,p_actor uuid,p_run uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare v_count integer;
begin
  perform public.romax_ai_shadow_actor(p_org,p_actor);
  update public.romax_ai_shadow_runs set status='closed',closed_by=p_actor,closed_at=clock_timestamp()
    where organization_id=p_org and id=p_run and status='review';
  get diagnostics v_count=row_count;
  if v_count<>1 then raise exception 'run is not under review' using errcode='55000'; end if;
end $$;

-- Reserves before calling the provider. Null when the USD 2 evaluation budget would be exceeded.
create function public.romax_ai_shadow_reserve(p_org uuid,p_item uuid,p_estimate numeric)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_budget numeric; v_run uuid; v_spent numeric; v_run_spent numeric; v_id uuid;
begin
  if current_user<>'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  if p_estimate is null or p_estimate<0 then raise exception 'invalid estimate' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('romax_ai_shadow_budget:'||p_org::text,0));
  select r.budget_usd,r.id into v_budget,v_run from public.romax_ai_shadow_items i
    join public.romax_ai_shadow_runs r on r.id=i.run_id
    where i.organization_id=p_org and i.id=p_item and r.status in ('labeling','review');
  if v_run is null then raise exception 'item cannot be classified now' using errcode='55000'; end if;
  select coalesce(sum(u.cost_usd),0), coalesce(sum(u.cost_usd) filter (where i.run_id=v_run),0)
    into v_spent,v_run_spent
    from public.romax_ai_shadow_usage u join public.romax_ai_shadow_items i on i.id=u.item_id
    where u.organization_id=p_org;
  if v_spent+p_estimate>2 or v_run_spent+p_estimate>v_budget then return null; end if;
  insert into public.romax_ai_shadow_usage(organization_id,item_id,cost_usd) values(p_org,p_item,p_estimate) returning id into v_id;
  return v_id;
end $$;

create function public.romax_ai_shadow_settle(p_org uuid,p_id uuid,p_status text,p_input integer,p_output integer,p_cost numeric)
returns boolean language plpgsql security invoker set search_path='' as $$
declare v_count integer;
begin
  if current_user<>'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  if p_status is null or p_status not in ('ok','error') then raise exception 'invalid status' using errcode='22023'; end if;
  update public.romax_ai_shadow_usage
    set status=p_status,input_tokens=p_input,output_tokens=p_output,cost_usd=coalesce(p_cost,cost_usd),settled_at=clock_timestamp()
    where organization_id=p_org and id=p_id and status='reserved';
  get diagnostics v_count=row_count;
  return v_count=1;
end $$;

create function public.romax_ai_shadow_record(p_org uuid,p_item uuid,p jsonb,p_excerpt text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare v_count integer;
begin
  if current_user<>'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  insert into public.romax_ai_shadow_predictions(organization_id,item_id,model,prompt_version,classifier_called,valid,error_code,
    intent,would_action,would_reason,rules_category,sender_status,sender_reason,input_tokens,output_tokens,cost_usd,latency_ms)
  select p_org,p_item,r.model,r.prompt_version,(p->>'classifier_called')::boolean,(p->>'valid')::boolean,p->>'error_code',
    p->>'intent',p->>'would_action',p->>'would_reason',p->>'rules_category',p->>'sender_status',p->>'sender_reason',
    coalesce((p->>'input_tokens')::integer,0),coalesce((p->>'output_tokens')::integer,0),
    coalesce((p->>'cost_usd')::numeric,0),coalesce((p->>'latency_ms')::integer,0)
  from public.romax_ai_shadow_items i join public.romax_ai_shadow_runs r on r.id=i.run_id
  where i.organization_id=p_org and i.id=p_item and r.status in ('labeling','review')
  on conflict (item_id) do nothing;
  get diagnostics v_count=row_count;
  if v_count=1 and nullif(trim(coalesce(p_excerpt,'')),'') is not null then
    insert into public.romax_ai_shadow_evidence(item_id,organization_id,excerpt) values(p_item,p_org,left(p_excerpt,300))
    on conflict (item_id) do nothing;
  end if;
  return v_count=1;
end $$;

create function public.romax_ai_shadow_promote(p_org uuid,p_actor uuid,p_item uuid,p_text text)
returns integer language plpgsql security invoker set search_path='' as $$
declare v_label public.romax_ai_shadow_labels%rowtype; v_version integer;
begin
  perform public.romax_ai_shadow_actor(p_org,p_actor);
  perform pg_advisory_xact_lock(hashtextextended('romax_ai_shadow_examples:'||p_org::text,0));
  select * into v_label from public.romax_ai_shadow_labels where organization_id=p_org and item_id=p_item
    order by version desc limit 1;
  if not found or v_label.intent='not_evaluable' then raise exception 'no usable label' using errcode='55000'; end if;
  select dataset_version into v_version from public.romax_ai_shadow_examples where label_id=v_label.id;
  if v_version is not null then return v_version; end if;
  -- A newer correction replaces the example made from an older one.
  update public.romax_ai_shadow_examples set retired_at=clock_timestamp()
    where organization_id=p_org and item_id=p_item and retired_at is null;
  select coalesce(max(dataset_version),0)+1 into v_version from public.romax_ai_shadow_examples where organization_id=p_org;
  insert into public.romax_ai_shadow_examples(organization_id,item_id,label_id,dataset_version,intent,should_create,masked_text,created_by)
    values(p_org,p_item,v_label.id,v_version,v_label.intent,v_label.should_create,left(p_text,1500),p_actor);
  return v_version;
end $$;

-- Retention: excerpts 30 days after a run closes (90 days at most); example text one year,
-- or 30 days once replaced. Results and labels, which hold no message content, remain.
create function public.romax_ai_shadow_purge(p_org uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_evidence integer; v_examples integer;
begin
  if current_user<>'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  delete from public.romax_ai_shadow_evidence e
    using public.romax_ai_shadow_items i, public.romax_ai_shadow_runs r
    where e.organization_id=p_org and i.id=e.item_id and r.id=i.run_id
      and (r.closed_at<clock_timestamp()-interval '30 days' or e.created_at<clock_timestamp()-interval '90 days');
  get diagnostics v_evidence=row_count;
  update public.romax_ai_shadow_examples set masked_text=null
    where organization_id=p_org and masked_text is not null
      and (created_at<clock_timestamp()-interval '365 days' or retired_at<clock_timestamp()-interval '30 days');
  get diagnostics v_examples=row_count;
  return jsonb_build_object('evidence',v_evidence,'examples',v_examples);
end $$;

revoke all on function public.romax_ai_shadow_example_guard(),
  public.romax_ai_shadow_actor(uuid,uuid),
  public.romax_ai_shadow_create(uuid,uuid,text,text,timestamptz,timestamptz,jsonb,text,text),
  public.romax_ai_shadow_add_items(uuid,uuid,uuid,jsonb,integer,integer,text,boolean),
  public.romax_ai_shadow_label(uuid,uuid,uuid,text,boolean,text),
  public.romax_ai_shadow_reveal(uuid,uuid,uuid),
  public.romax_ai_shadow_close(uuid,uuid,uuid),
  public.romax_ai_shadow_reserve(uuid,uuid,numeric),
  public.romax_ai_shadow_settle(uuid,uuid,text,integer,integer,numeric),
  public.romax_ai_shadow_record(uuid,uuid,jsonb,text),
  public.romax_ai_shadow_promote(uuid,uuid,uuid,text),
  public.romax_ai_shadow_purge(uuid)
  from public,anon,authenticated,service_role;
grant execute on function
  public.romax_ai_shadow_actor(uuid,uuid),
  public.romax_ai_shadow_create(uuid,uuid,text,text,timestamptz,timestamptz,jsonb,text,text),
  public.romax_ai_shadow_add_items(uuid,uuid,uuid,jsonb,integer,integer,text,boolean),
  public.romax_ai_shadow_label(uuid,uuid,uuid,text,boolean,text),
  public.romax_ai_shadow_reveal(uuid,uuid,uuid),
  public.romax_ai_shadow_close(uuid,uuid,uuid),
  public.romax_ai_shadow_reserve(uuid,uuid,numeric),
  public.romax_ai_shadow_settle(uuid,uuid,text,integer,integer,numeric),
  public.romax_ai_shadow_record(uuid,uuid,jsonb,text),
  public.romax_ai_shadow_promote(uuid,uuid,uuid,text),
  public.romax_ai_shadow_purge(uuid)
  to service_role;
