-- GMAIL-IA-04: independent switches and one recorded run at a time. Not applied to Cloud.
-- Requires 20261211190000_romax_gmail_ia_foundation.sql. Schedules nothing: see supabase/ops/gmail-ia-04.

-- Both OFF by default, like auto_actions_enabled. No row means everything is off.
alter table public.romax_gmail_ai_settings
  add column sync_enabled boolean not null default false,
  add column classification_enabled boolean not null default false;

-- One row per worker run: counters and short codes only, never mail or credentials.
create table public.romax_gmail_ai_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  status text not null default 'running' check (status in ('running','ok','partial','failed','abandoned')),
  code text check (code ~ '^[a-z0-9_]{1,64}$'),
  started_at timestamptz not null default clock_timestamp(),
  lease_until timestamptz not null,
  finished_at timestamptz,
  enqueued integer check (enqueued>=0),
  pages integer check (pages>=0),
  resynced boolean,
  gap boolean,
  jobs jsonb not null default '{}'::jsonb check (jsonb_typeof(jobs)='object' and octet_length(jobs::text)<=500)
);
-- At most one run per organization is in progress.
create unique index romax_gmail_ai_runs_running_uidx on public.romax_gmail_ai_runs (organization_id) where status='running';
create index romax_gmail_ai_runs_recent on public.romax_gmail_ai_runs (organization_id,started_at desc);
alter table public.romax_gmail_ai_runs enable row level security;
revoke all on public.romax_gmail_ai_runs from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.romax_gmail_ai_runs to service_role;
grant select on public.romax_gmail_ai_runs to authenticated;
create policy romax_gmail_ai_runs_read on public.romax_gmail_ai_runs for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin']::public.organization_member_role[]));

-- Null means another run is in progress. A run that stopped without closing expires after four
-- minutes, so the next five-minute tick takes over; queue leases and the cursor version keep
-- a late straggler from doing anything twice.
create function public.romax_gmail_ai_run_begin(p_org uuid)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_id uuid;
begin
  if current_user<>'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  update public.romax_gmail_ai_runs set status='abandoned',finished_at=clock_timestamp()
    where organization_id=p_org and status='running' and lease_until<=clock_timestamp();
  delete from public.romax_gmail_ai_runs
    where organization_id=p_org and status<>'running' and started_at<clock_timestamp()-interval '30 days';
  insert into public.romax_gmail_ai_runs(organization_id,lease_until)
    values(p_org,clock_timestamp()+interval '4 minutes')
    on conflict (organization_id) where status='running' do nothing
    returning id into v_id;
  return v_id;
end $$;

create function public.romax_gmail_ai_run_end(
  p_org uuid,p_run uuid,p_status text,p_code text,p_enqueued integer,p_pages integer,
  p_resynced boolean,p_gap boolean,p_jobs jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare v_count integer;
begin
  if current_user<>'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  if p_status is null or p_status not in ('ok','partial','failed') then raise exception 'invalid status' using errcode='22023'; end if;
  update public.romax_gmail_ai_runs set status=p_status,code=p_code,enqueued=p_enqueued,pages=p_pages,
      resynced=p_resynced,gap=p_gap,jobs=coalesce(p_jobs,'{}'::jsonb),finished_at=clock_timestamp()
    where organization_id=p_org and id=p_run and status='running';
  get diagnostics v_count=row_count;
  return v_count=1;
end $$;
revoke all on function public.romax_gmail_ai_run_begin(uuid),
  public.romax_gmail_ai_run_end(uuid,uuid,text,text,integer,integer,boolean,boolean,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.romax_gmail_ai_run_begin(uuid),
  public.romax_gmail_ai_run_end(uuid,uuid,text,text,integer,integer,boolean,boolean,jsonb) to service_role;
