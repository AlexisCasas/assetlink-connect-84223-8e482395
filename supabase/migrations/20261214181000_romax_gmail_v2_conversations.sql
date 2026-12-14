-- GMAIL-V2-03: the messages of a conversation, as the worker decided each one.
-- Requires 20261212200000. Subject, sender, date and the same short excerpt already kept for alerts
-- and exclusions; never the body or an attachment. Turns nothing on.
create table public.romax_gmail_ai_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  thread_id text not null,
  message_id text not null,
  action text not null check (action in ('create','link','alert','exclude')),
  reason text not null check (reason ~ '^[a-z_]{1,64}$'),
  intent text check (length(intent)<=40),
  policy_version text check (length(policy_version)<=40),
  subject text check (length(subject)<=500),
  sender_email text check (length(sender_email)<=320),
  received_at timestamptz,
  snippet text check (length(snippet)<=500),
  own_sent boolean not null default false,
  has_documents boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  unique (organization_id,message_id)
);
create index romax_gmail_ai_messages_thread on public.romax_gmail_ai_messages (organization_id,thread_id,received_at);
alter table public.romax_gmail_ai_messages enable row level security;
revoke all on public.romax_gmail_ai_messages from public,anon,authenticated,service_role;
grant select,insert on public.romax_gmail_ai_messages to service_role;
grant select on public.romax_gmail_ai_messages to authenticated;
create policy romax_gmail_ai_messages_read on public.romax_gmail_ai_messages for select to authenticated
using (public.has_organization_role(organization_id,array['owner','admin','manager','quote_manager']::public.organization_member_role[])
  and exists(select 1 from public.organizations o where o.id=romax_gmail_ai_messages.organization_id
    and o.organization_type='provider_company' and o.status='active'));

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
  -- GMAIL-V2-03: every decided message is kept in order, so a conversation shows what arrived last
  -- even while an earlier message holds the open alert or already opened a request.
  if v_result->>'outcome'='applied' and jsonb_typeof(v_source)='object' then
    insert into public.romax_gmail_ai_messages(organization_id,thread_id,message_id,action,reason,intent,
      policy_version,subject,sender_email,received_at,snippet,own_sent,has_documents)
    select d.organization_id,d.thread_id,d.message_id,d.action,d.reason,d.intent,
      left(p_decision->>'policy_version',40),left(v_source->>'subject',500),left(v_source->>'sender',320),
      (v_source->>'received_at')::timestamptz,left(v_source->>'snippet',500),
      coalesce(v_source->>'own_sent'='true',false),coalesce(v_source->>'has_documents'='true',false)
    from public.romax_gmail_ai_decisions d
    where d.organization_id=p_org and d.queue_id=p_job
    on conflict (organization_id,message_id) do nothing;
  end if;
  return v_result;
end $$;
