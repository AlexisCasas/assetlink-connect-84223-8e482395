-- Migration candidate; apply only in disposable QA until integrated and approved.
begin;
create table public.romax_gmail_ai_queue (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  message_id text not null check (length(message_id) between 1 and 200),
  thread_id text not null check (length(thread_id) between 1 and 200),
  state text not null default 'pending' check (state in ('pending','processing','retry','done','dead')),
  attempts integer not null default 0 check (attempts between 0 and 5),
  available_at timestamptz not null default now(),
  lease_token uuid,
  lease_until timestamptz,
  error_code text check (error_code in ('provider','timeout','invalid_response','lease_expired','internal')),
  created_at timestamptz not null default now(),
  unique (organization_id,message_id),
  check ((state='processing' and lease_token is not null and lease_until is not null)
      or (state<>'processing' and lease_token is null and lease_until is null))
);
create index romax_gmail_ai_queue_due on public.romax_gmail_ai_queue (organization_id,available_at,id)
where state in ('pending','retry');
create index romax_gmail_ai_queue_lease on public.romax_gmail_ai_queue (organization_id,lease_until)
where state='processing';
alter table public.romax_gmail_ai_queue enable row level security;
revoke all on public.romax_gmail_ai_queue from public,anon,authenticated,service_role;
grant select,insert,update on public.romax_gmail_ai_queue to service_role;

create function public.romax_gmail_ai_enqueue(p_org uuid,p_message text,p_thread text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_id uuid; v_thread text;
begin
  insert into public.romax_gmail_ai_queue(organization_id,message_id,thread_id)
  values(p_org,p_message,p_thread)
  on conflict(organization_id,message_id) do nothing returning id into v_id;
  if v_id is null then
    select id,thread_id into strict v_id,v_thread from public.romax_gmail_ai_queue
      where organization_id=p_org and message_id=p_message;
    if v_thread is distinct from p_thread then raise exception 'message thread conflict'; end if;
  end if;
  return v_id;
end $$;

create function public.romax_gmail_ai_claim(p_org uuid,p_limit integer default 10)
returns setof public.romax_gmail_ai_queue language plpgsql security invoker set search_path='' as $$
begin
  if p_org is null or p_limit is null or p_limit not between 1 and 50 then raise exception 'invalid claim'; end if;
  -- Reclaim timed-out jobs; exhausted jobs remain visible in dead-letter state.
  update public.romax_gmail_ai_queue
    set state=case when attempts>=5 then 'dead' else 'retry' end,
        available_at=clock_timestamp(),lease_token=null,lease_until=null,error_code='lease_expired'
    where organization_id=p_org and state='processing' and lease_until<=clock_timestamp();
  return query
    with candidates as (
      select q.id from public.romax_gmail_ai_queue q
      where q.organization_id=p_org and q.state in ('pending','retry')
        and q.available_at<=clock_timestamp() and q.attempts<5
      order by q.available_at,q.id limit p_limit for update skip locked
    )
    update public.romax_gmail_ai_queue q
      set state='processing',attempts=q.attempts+1,
          lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '2 minutes'
      from candidates c where q.id=c.id returning q.*;
end $$;

create function public.romax_gmail_ai_finish(p_org uuid,p_id uuid,p_token uuid,p_success boolean,p_error text default null)
returns boolean language plpgsql security invoker set search_path='' as $$
declare v_count integer;
begin
  if p_success is null or (p_success and p_error is not null)
     or (not p_success and (p_error is null or p_error not in ('provider','timeout','invalid_response','internal'))) then
    raise exception 'invalid outcome';
  end if;
  update public.romax_gmail_ai_queue
    set state=case when p_success then 'done' when attempts>=5 then 'dead' else 'retry' end,
        available_at=clock_timestamp()+make_interval(secs=>least(900,30*(1<<attempts))),
        error_code=case when p_success then null else p_error end,
        lease_token=null,lease_until=null
    where organization_id=p_org and id=p_id and state='processing'
      and lease_token=p_token and lease_until>clock_timestamp();
  get diagnostics v_count=row_count;
  return v_count=1;
end $$;
revoke all on function public.romax_gmail_ai_enqueue(uuid,text,text),
  public.romax_gmail_ai_claim(uuid,integer),
  public.romax_gmail_ai_finish(uuid,uuid,uuid,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.romax_gmail_ai_enqueue(uuid,text,text),
  public.romax_gmail_ai_claim(uuid,integer),
  public.romax_gmail_ai_finish(uuid,uuid,uuid,boolean,text) to service_role;
commit;
