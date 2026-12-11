-- GMAIL-IA-01D: full traceability and no silently lost requests. Migration candidate.
-- Requires gmail-ia-01b/queue.sql and gmail-ia-01c/actions.sql.
begin;

-- Every queue state change, including those made inside claim() when a lease expires.
create table public.romax_gmail_ai_queue_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  queue_id uuid not null,
  state text not null,
  attempts integer not null,
  error_code text,
  occurred_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id,queue_id) references public.romax_gmail_ai_queue(organization_id,id)
);
create index romax_gmail_ai_queue_events_job on public.romax_gmail_ai_queue_events (organization_id,queue_id,id);
alter table public.romax_gmail_ai_queue_events enable row level security;
revoke all on public.romax_gmail_ai_queue_events from public,anon,authenticated,service_role;
grant select,insert on public.romax_gmail_ai_queue_events to service_role;
create trigger romax_gmail_ai_queue_events_immutable before update or delete or truncate
on public.romax_gmail_ai_queue_events for each statement execute function public.romax_guard_gmail_import_audit();

-- The worker may only close an alert, never rewrite its reason or evidence.
grant update (status) on public.romax_gmail_ai_alerts to service_role;

create function public.romax_gmail_ai_trace() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' and old.state=new.state then return null; end if;
  insert into public.romax_gmail_ai_queue_events(organization_id,queue_id,state,attempts,error_code)
    values(new.organization_id,new.id,new.state,new.attempts,new.error_code);
  if new.state='dead' then
    -- A message that exhausted its retries must reach a person.
    insert into public.romax_gmail_ai_alerts(organization_id,thread_id,first_message_id,reason)
      values(new.organization_id,new.thread_id,new.message_id,'retries_exhausted')
      on conflict (organization_id,thread_id) where status='pending' do nothing;
  elsif tg_op='UPDATE' and old.state='dead' then
    update public.romax_gmail_ai_alerts set status='dismissed'
      where organization_id=new.organization_id and thread_id=new.thread_id
        and first_message_id=new.message_id and reason='retries_exhausted' and status='pending';
  end if;
  return null;
end $$;
revoke all on function public.romax_gmail_ai_trace() from public,anon,authenticated,service_role;
create trigger romax_gmail_ai_queue_trace after insert or update on public.romax_gmail_ai_queue
for each row execute function public.romax_gmail_ai_trace();
commit;
