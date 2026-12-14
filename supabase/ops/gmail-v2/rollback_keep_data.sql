-- Production rollback of the GMAIL-V2 database changes without losing a single record.
-- Run by hand, only with authorization. Puts back the two functions V2 replaced and closes the
-- correction RPC. Tables, conversations and human corrections stay.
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
create or replace function public.romax_gmail_ai_sender_feedback(p_org uuid,p_sender text)
returns text language sql stable security invoker set search_path='' as $$
  with s as (select lower(trim(coalesce(p_sender,''))) as address),
  decided as (
    select h.action,h.corrected_intent from public.romax_gmail_ai_alert_resolutions h
    join public.romax_gmail_ai_alerts a on a.organization_id=h.organization_id and a.id=h.alert_id, s
    where h.organization_id=p_org and lower(a.sender_email)=s.address
  )
  select case
    when (select address from s)='' then 'none'
    when exists(select 1 from decided where action<>'dismiss' or corrected_intent not in ('promotion','spam','other'))
      or exists(select 1 from public.romax_opportunities o, s where o.organization_id=p_org and lower(o.sender_email)=s.address)
      or exists(select 1 from public.romax_gmail_ai_exclusions x, s
        where x.organization_id=p_org and x.recovered_at is not null and lower(x.sender_email)=s.address)
      then 'commercial'
    -- One dismissal can be a mistake; two agree.
    when (select count(*) from decided)>=2 then 'noncommercial'
    else 'none' end
$$;
revoke execute on function public.romax_commercial_confirmation_correct(uuid,uuid,text,text,text) from authenticated;
commit;
