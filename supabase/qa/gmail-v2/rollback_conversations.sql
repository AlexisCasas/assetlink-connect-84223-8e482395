-- Restores the 05 wrapper and drops the conversation copy. Decisions, alerts and requests are kept.
\set ON_ERROR_STOP on
begin;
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
drop table public.romax_gmail_ai_messages;
commit;
