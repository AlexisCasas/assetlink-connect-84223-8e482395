-- GMAIL-IA-02A: AI usage ledger, spending limits and pausing. Migration candidate.
-- Requires the earlier GMAIL-IA parts. Provider independent: it stores names and numbers only.
begin;

create table public.romax_gmail_ai_usage (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  queue_id uuid not null,
  provider text not null check (length(provider) between 1 and 32),
  model text not null check (length(model) between 1 and 100),
  status text not null default 'reserved' check (status in ('reserved','ok','error')),
  code text check (code ~ '^[a-z0-9_]{1,64}$'),
  input_tokens integer check (input_tokens>=0),
  output_tokens integer check (output_tokens>=0),
  -- The estimate while reserved or unknown; the real cost once reported.
  cost_usd numeric(14,6) not null check (cost_usd>=0),
  created_at timestamptz not null default clock_timestamp(),
  settled_at timestamptz,
  foreign key (organization_id,queue_id) references public.romax_gmail_ai_queue(organization_id,id)
);
create index romax_gmail_ai_usage_period on public.romax_gmail_ai_usage (organization_id,created_at);
alter table public.romax_gmail_ai_usage enable row level security;
revoke all on public.romax_gmail_ai_usage from public,anon,authenticated,service_role;
grant select,insert,update on public.romax_gmail_ai_usage to service_role;

-- Reserves before calling the provider, so concurrent workers cannot overspend together.
create function public.romax_gmail_ai_reserve(
  p_org uuid,p_queue uuid,p_provider text,p_model text,p_estimate numeric,p_daily numeric,p_monthly numeric)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_day timestamptz; v_month timestamptz; v_today numeric; v_total numeric; v_id uuid;
begin
  if current_user<>'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  if p_org is null or p_queue is null or p_estimate is null or p_estimate<0
     or p_daily is null or p_daily<0 or p_monthly is null or p_monthly<0 then
    raise exception 'invalid reservation' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('romax_gmail_ai_budget:'||p_org::text,0));
  v_day:=date_trunc('day',clock_timestamp() at time zone 'America/Lima') at time zone 'America/Lima';
  v_month:=date_trunc('month',clock_timestamp() at time zone 'America/Lima') at time zone 'America/Lima';
  select coalesce(sum(u.cost_usd) filter (where u.created_at>=v_day),0), coalesce(sum(u.cost_usd),0)
    into v_today, v_total from public.romax_gmail_ai_usage u
    where u.organization_id=p_org and u.created_at>=v_month;
  if v_today+p_estimate>p_daily or v_total+p_estimate>p_monthly then return null; end if;
  insert into public.romax_gmail_ai_usage(organization_id,queue_id,provider,model,cost_usd)
    values(p_org,p_queue,p_provider,p_model,p_estimate) returning id into v_id;
  return v_id;
end $$;

create function public.romax_gmail_ai_settle(
  p_org uuid,p_id uuid,p_status text,p_code text,p_input integer,p_output integer,p_cost numeric)
returns boolean language plpgsql security invoker set search_path='' as $$
declare v_count integer;
begin
  if current_user<>'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  if p_status is null or p_status not in ('ok','error') then raise exception 'invalid status' using errcode='22023'; end if;
  update public.romax_gmail_ai_usage
    set status=p_status,code=p_code,input_tokens=p_input,output_tokens=p_output,
        cost_usd=coalesce(p_cost,cost_usd),settled_at=clock_timestamp()
    where organization_id=p_org and id=p_id and status='reserved';
  get diagnostics v_count=row_count;
  return v_count=1;
end $$;

-- Returns a job untouched when the provider cannot be used at all (budget, key, rate limit).
-- The attempt is given back: an outage of ours must not send requests to dead-letter.
create function public.romax_gmail_ai_release(p_org uuid,p_job uuid,p_token uuid,p_delay integer)
returns boolean language plpgsql security invoker set search_path='' as $$
declare v_count integer;
begin
  if current_user<>'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  update public.romax_gmail_ai_queue
    set state='retry',attempts=attempts-1,error_code='provider',lease_token=null,lease_until=null,
        available_at=clock_timestamp()+make_interval(secs=>greatest(30,least(86400,coalesce(p_delay,3600))))
    where organization_id=p_org and id=p_job and state='processing' and attempts>0
      and lease_token=p_token and lease_until>clock_timestamp();
  get diagnostics v_count=row_count;
  return v_count=1;
end $$;

revoke all on function public.romax_gmail_ai_reserve(uuid,uuid,text,text,numeric,numeric,numeric),
  public.romax_gmail_ai_settle(uuid,uuid,text,text,integer,integer,numeric),
  public.romax_gmail_ai_release(uuid,uuid,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.romax_gmail_ai_reserve(uuid,uuid,text,text,numeric,numeric,numeric),
  public.romax_gmail_ai_settle(uuid,uuid,text,text,integer,integer,numeric),
  public.romax_gmail_ai_release(uuid,uuid,uuid,integer) to service_role;
commit;
