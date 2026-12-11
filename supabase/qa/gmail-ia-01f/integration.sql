-- GMAIL-IA-01E-FIX: durable Gmail cursor and sender verification. Migration candidate.
-- Requires gmail-ia-01b/queue.sql, gmail-ia-01c/actions.sql and gmail-ia-01d/trace.sql.
begin;

-- Where synchronization stands for the mailbox. Advanced only together with the enqueue.
create table public.romax_gmail_ai_cursors (
  organization_id uuid primary key references public.organizations(id),
  mailbox_email text not null check (length(mailbox_email) between 3 and 320),
  history_id text not null check (history_id ~ '^[0-9]{1,20}$'),
  page_token text check (length(page_token) between 1 and 4096),
  -- Set only while recovering from a history id that Gmail no longer keeps.
  resync_after timestamptz,
  resync_history_id text check (resync_history_id ~ '^[0-9]{1,20}$'),
  gap_detected_at timestamptz,
  version bigint not null default 1,
  synced_at timestamptz not null default clock_timestamp(),
  check ((resync_after is null) = (resync_history_id is null))
);
alter table public.romax_gmail_ai_cursors enable row level security;
revoke all on public.romax_gmail_ai_cursors from public,anon,authenticated,service_role;
grant select,insert,update on public.romax_gmail_ai_cursors to service_role;

-- Enqueues one page of messages and moves the cursor in the SAME transaction.
-- A crash before this call re-reads the page; a crash after it has nothing to redo.
create function public.romax_gmail_ai_ingest(
  p_org uuid,p_mailbox text,p_connected_at timestamptz,p_expected bigint,p_messages jsonb,p_next jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_version bigint; v_item jsonb; v_new integer:=0;
begin
  if current_user<>'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  if p_org is null or p_mailbox is null or p_connected_at is null
     or p_messages is null or jsonb_typeof(p_messages)<>'array' or jsonb_array_length(p_messages)>500
     or p_next is null or jsonb_typeof(p_next)<>'object' or p_next->>'history_id' is null then
    raise exception 'invalid page' using errcode='22023';
  end if;
  perform 1 from public.organizations o
    where o.id=p_org and o.organization_type='provider_company' and o.status='active' for share;
  if not found then raise exception 'Provider inactive' using errcode='42501'; end if;
  perform 1 from public.romax_gmail_connections c
    where c.organization_id=p_org and c.status='connected' and c.mailbox_email=p_mailbox
      and c.connected_at=p_connected_at for share;
  if not found then raise exception 'Mailbox connection changed' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended('romax_gmail_ai_cursor:'||p_org::text,0));
  select c.version into v_version from public.romax_gmail_ai_cursors c where c.organization_id=p_org;
  -- Another run moved the cursor first: write nothing.
  if v_version is distinct from p_expected then return jsonb_build_object('applied',false,'enqueued',0); end if;

  for v_item in select value from jsonb_array_elements(p_messages) loop
    if not exists(select 1 from public.romax_gmail_ai_queue q
                  where q.organization_id=p_org and q.message_id=v_item->>'message_id') then
      v_new:=v_new+1;
    end if;
    perform public.romax_gmail_ai_enqueue(p_org,v_item->>'message_id',v_item->>'thread_id');
  end loop;

  insert into public.romax_gmail_ai_cursors as c
    (organization_id,mailbox_email,history_id,page_token,resync_after,resync_history_id,gap_detected_at)
  values(p_org,p_mailbox,p_next->>'history_id',p_next->>'page_token',(p_next->>'resync_after')::timestamptz,
    p_next->>'resync_history_id',case when p_next->>'gap'='true' then clock_timestamp() end)
  on conflict (organization_id) do update set
    mailbox_email=excluded.mailbox_email,history_id=excluded.history_id,page_token=excluded.page_token,
    resync_after=excluded.resync_after,resync_history_id=excluded.resync_history_id,
    gap_detected_at=coalesce(excluded.gap_detected_at,c.gap_detected_at),
    version=c.version+1,
    -- Last moment up to which nothing is missing; unchanged while pages remain.
    synced_at=case when excluded.page_token is null and excluded.resync_after is null
                   then clock_timestamp() else c.synced_at end;
  return jsonb_build_object('applied',true,'enqueued',v_new);
end $$;

-- Knowing a reference code is not proof of being part of that request. A message may be
-- linked only when it belongs to the same conversation, comes from the original sender or
-- their corporate domain, or was sent by the ROMAX mailbox itself.
create function public.romax_gmail_ai_sender_trusted(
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

revoke all on function public.romax_gmail_ai_ingest(uuid,text,timestamptz,bigint,jsonb,jsonb),
  public.romax_gmail_ai_sender_trusted(uuid,uuid,text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.romax_gmail_ai_ingest(uuid,text,timestamptz,bigint,jsonb,jsonb),
  public.romax_gmail_ai_sender_trusted(uuid,uuid,text,text,boolean) to service_role;
commit;
