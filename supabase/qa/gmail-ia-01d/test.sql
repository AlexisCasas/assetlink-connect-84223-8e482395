-- Synthetic data, disposable local stack only. Everything is rolled back.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values ('e1d00000-0000-4000-8000-0000000000a1','ia-trace@example.test');
insert into public.organizations(id,name,organization_type,status)
 values ('e1d00000-0000-4000-8000-00000000000a','Synthetic IA trace','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active)
 values ('e1d00000-0000-4000-8000-00000000000a','e1d00000-0000-4000-8000-0000000000a1','owner',true);
insert into public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at)
 values ('e1d00000-0000-4000-8000-00000000000a','connected','trace@example.test','synthetic','e1d00000-0000-4000-8000-0000000000a1','2026-01-01T00:00:00Z');
insert into public.romax_gmail_ai_settings values ('e1d00000-0000-4000-8000-00000000000a',true);

do $$ begin
  if has_table_privilege('authenticated','public.romax_gmail_ai_queue_events','select')
     or has_table_privilege('anon','public.romax_gmail_ai_queue_events','select')
     or has_table_privilege('service_role','public.romax_gmail_ai_queue_events','update')
     or has_column_privilege('service_role','public.romax_gmail_ai_alerts','reason','update')
     or has_column_privilege('authenticated','public.romax_gmail_ai_alerts','status','update')
  then raise exception 'excess privilege'; end if;
end $$;

set local role service_role;
do $$
declare
  a uuid:='e1d00000-0000-4000-8000-00000000000a';
  j public.romax_gmail_ai_queue; r jsonb; trail text;
begin
  -- Death through explicit retries.
  perform public.romax_gmail_ai_enqueue(a,'trace-1','th-trace-1');
  for i in 1..5 loop
    update public.romax_gmail_ai_queue set available_at=clock_timestamp()-interval '1 second' where organization_id=a and message_id='trace-1';
    select * into strict j from public.romax_gmail_ai_claim(a,1);
    perform public.romax_gmail_ai_apply(a,j.id,j.lease_token,'{"action":"retry","error_code":"invalid_response"}');
  end loop;
  if not exists(select 1 from public.romax_gmail_ai_alerts where organization_id=a and thread_id='th-trace-1' and reason='retries_exhausted' and status='pending')
  then raise exception 'dead job is invisible'; end if;
  select string_agg(state,',' order by id) into trail from public.romax_gmail_ai_queue_events where queue_id=j.id;
  if trail<>'pending,processing,retry,processing,retry,processing,retry,processing,retry,processing,dead' then
    raise exception 'incomplete trail %',trail; end if;

  -- Recovery closes its own alert, so the message can complete normally.
  if not public.romax_gmail_ai_requeue(a,j.id,'e1d00000-0000-4000-8000-0000000000a1') then raise exception 'requeue'; end if;
  if exists(select 1 from public.romax_gmail_ai_alerts where organization_id=a and thread_id='th-trace-1' and status='pending')
  then raise exception 'alert left open'; end if;
  select * into strict j from public.romax_gmail_ai_claim(a,1);
  r:=public.romax_gmail_ai_apply(a,j.id,j.lease_token,jsonb_build_object('action','create','reason','synthetic','intent','quote_request',
    'classifier_version','mock-1','evidence',jsonb_build_array(jsonb_build_object('messageId','trace-1','excerpt','Synthetic')),'references','[]'::jsonb,
    'source',jsonb_build_object('subject','Synthetic recovered','sender','buyer@example.test','sender_authenticated',true,'received_at','2026-01-15T10:00:00Z','snippet','Synthetic')));
  if r->>'action' is distinct from 'create' then raise exception 'recovered job %',r; end if;

  -- Death through lease expiry (a crashed worker), detected inside claim().
  perform public.romax_gmail_ai_enqueue(a,'trace-2','th-trace-2');
  for i in 1..5 loop
    update public.romax_gmail_ai_queue set available_at=clock_timestamp()-interval '1 second' where organization_id=a and message_id='trace-2';
    select * into strict j from public.romax_gmail_ai_claim(a,1);
    update public.romax_gmail_ai_queue set lease_until=clock_timestamp()-interval '1 second' where id=j.id;
  end loop;
  perform public.romax_gmail_ai_claim(a,1);
  if not exists(select 1 from public.romax_gmail_ai_alerts where organization_id=a and thread_id='th-trace-2' and reason='retries_exhausted' and status='pending')
  then raise exception 'crashed job is invisible'; end if;

  -- Every finished job has exactly one decision.
  if exists(select 1 from public.romax_gmail_ai_queue q where q.organization_id=a and q.state='done'
            and (select count(*) from public.romax_gmail_ai_decisions d where d.queue_id=q.id)<>1)
  then raise exception 'unaudited completion'; end if;
end $$;
reset role;
rollback;
select 'ROMAX_GMAIL_IA_01D_SQL=PASS' as result;
