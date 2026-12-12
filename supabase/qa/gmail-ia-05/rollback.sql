-- Removes GMAIL-IA-05 and restores the 03F wrapper. Refuses while people have recovered messages.
-- Run before the 04, 03F and 01E rollbacks. Deploy the previous worker first: this one needs the feedback function.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if exists(select 1 from public.romax_gmail_ai_exclusions where recovered_at is not null) then
    raise exception 'GMAIL-IA-05 holds human recoveries; switch the classification off instead';
  end if;
end $$;
drop function public.romax_commercial_exclusion_recover(uuid,uuid);
drop function public.romax_gmail_ai_sender_feedback(uuid,text);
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
  end if;
  return v_result;
end $$;
drop table public.romax_gmail_ai_exclusions;
commit;
