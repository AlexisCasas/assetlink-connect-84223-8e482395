-- Removes GMAIL-IA-03F and restores the functions it replaced. Refuses while human decisions exist.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if exists(select 1 from public.romax_gmail_ai_alert_resolutions) then
    raise exception 'GMAIL-IA-03F holds human decisions; switch the screen off instead';
  end if;
end $$;
drop function public.romax_commercial_alert_resolve(uuid,uuid,text,text,text,uuid);
create or replace function public.romax_gmail_ai_match(p_org uuid,p_thread text,p_refs text[])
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
create or replace function public.romax_gmail_ai_sender_trusted(
  p_org uuid,p_opportunity uuid,p_thread text,p_sender text,p_own_sent boolean)
returns boolean language sql stable security invoker set search_path='' as $$
  with s as (
    select lower(trim(coalesce(p_sender,''))) as address,
           split_part(lower(trim(coalesce(p_sender,''))),'@',2) as domain
  )
  select
    exists(select 1 from public.romax_opportunities o
      where o.organization_id=p_org and o.id=p_opportunity
        and o.source_system='gmail' and o.source_thread_id=p_thread)
    or exists(select 1 from public.romax_gmail_ai_decisions d
      where d.organization_id=p_org and d.opportunity_id=p_opportunity and d.thread_id=p_thread)
    or exists(select 1 from s where coalesce(p_own_sent,false) and s.domain='romaxfm.com')
    or exists(select 1 from public.romax_opportunities o, s
      where o.organization_id=p_org and o.id=p_opportunity
        and s.address ~ '^[^@[:space:]]+@[^@[:space:]]+$' and s.domain<>'romaxfm.com'
        and (lower(o.sender_email)=s.address
          or (split_part(lower(o.sender_email),'@',2)=s.domain and s.domain not in (
            'gmail.com','googlemail.com','hotmail.com','hotmail.es','outlook.com','outlook.es','live.com',
            'msn.com','yahoo.com','yahoo.es','icloud.com','me.com','aol.com','proton.me','protonmail.com'))))
$$;
drop table public.romax_gmail_ai_alert_resolutions;
drop function public.romax_gmail_ai_apply(uuid,uuid,uuid,jsonb);
alter function public.romax_gmail_ai_apply_core(uuid,uuid,uuid,jsonb) rename to romax_gmail_ai_apply;
alter table public.romax_gmail_ai_alerts drop column subject, drop column sender_email,
  drop column received_at, drop column snippet;
commit;
