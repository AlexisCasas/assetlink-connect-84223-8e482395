-- Cursor and sender verification. Synthetic data, disposable local stack only; rolled back.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id,email) values ('e1f10000-0000-4000-8000-0000000000a1','cursor-owner@example.test');
insert into public.organizations(id,name,organization_type,status) values
 ('e1f10000-0000-4000-8000-00000000000a','Synthetic cursor A','provider_company','active'),
 ('e1f10000-0000-4000-8000-00000000000b','Synthetic cursor B','provider_company','active');
insert into public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at)
 values ('e1f10000-0000-4000-8000-00000000000a','connected','box@example.test','synthetic','e1f10000-0000-4000-8000-0000000000a1','2026-01-01T00:00:00Z');
insert into public.romax_opportunities(id,organization_id,source_system,source_thread_id,source_message_id,subject,sender_email,received_at,status,match_status)
 values
 ('e1f10000-0000-4000-8000-000000000101','e1f10000-0000-4000-8000-00000000000a','gmail','th-origin','m-origin','Synthetic SC-81001','buyer@corp.example','2026-01-10T00:00:00Z','new','unmatched'),
 ('e1f10000-0000-4000-8000-000000000102','e1f10000-0000-4000-8000-00000000000a','gmail','th-public','m-public','Synthetic SC-81002','person@gmail.com','2026-01-10T00:00:00Z','new','unmatched');

do $$ begin
  if has_function_privilege('authenticated','public.romax_gmail_ai_ingest(uuid,text,timestamptz,bigint,jsonb,jsonb)','execute')
     or has_function_privilege('anon','public.romax_gmail_ai_sender_trusted(uuid,uuid,text,text,boolean)','execute')
     or has_table_privilege('authenticated','public.romax_gmail_ai_cursors','select')
     or has_table_privilege('anon','public.romax_gmail_ai_cursors','select')
     or has_table_privilege('service_role','public.romax_gmail_ai_cursors','delete')
  then raise exception 'excess privilege'; end if;
end $$;

set local role service_role;

do $$
declare
  a uuid:='e1f10000-0000-4000-8000-00000000000a'; r jsonb; c public.romax_gmail_ai_cursors;
  page jsonb:='[{"message_id":"c-1","thread_id":"ct-1"},{"message_id":"c-2","thread_id":"ct-2"}]';
begin
  r:=public.romax_gmail_ai_ingest(a,'box@example.test','2026-01-01T00:00:00Z',null,'[]','{"history_id":"100"}');
  if r->>'applied'<>'true' then raise exception 'bootstrap %',r; end if;
  r:=public.romax_gmail_ai_ingest(a,'box@example.test','2026-01-01T00:00:00Z',1,page,'{"history_id":"100","page_token":"p2"}');
  if r->>'enqueued'<>'2' then raise exception 'enqueue %',r; end if;
  -- A second run holding the old version writes nothing.
  r:=public.romax_gmail_ai_ingest(a,'box@example.test','2026-01-01T00:00:00Z',1,'[{"message_id":"c-3","thread_id":"ct-3"}]','{"history_id":"999"}');
  if r->>'applied'<>'false' then raise exception 'stale cursor applied'; end if;
  -- The same page again is harmless.
  r:=public.romax_gmail_ai_ingest(a,'box@example.test','2026-01-01T00:00:00Z',2,page,'{"history_id":"200"}');
  if r->>'enqueued'<>'0' then raise exception 'replay enqueued %',r; end if;
  select * into strict c from public.romax_gmail_ai_cursors where organization_id=a;
  if c.history_id<>'200' or c.page_token is not null or c.version<>3 then raise exception 'cursor %',c; end if;
  if (select count(*) from public.romax_gmail_ai_queue where organization_id=a)<>2 then raise exception 'queue size'; end if;

  -- An invalid row aborts the whole page: no partial enqueue, no cursor movement.
  begin
    perform public.romax_gmail_ai_ingest(a,'box@example.test','2026-01-01T00:00:00Z',3,
      '[{"message_id":"c-4","thread_id":"ct-4"},{"message_id":"","thread_id":"x"}]','{"history_id":"300"}');
    raise exception 'invalid page accepted';
  exception when check_violation then null;
  end;
  if (select count(*) from public.romax_gmail_ai_queue where organization_id=a)<>2
     or (select history_id from public.romax_gmail_ai_cursors where organization_id=a)<>'200'
  then raise exception 'partial page'; end if;

  begin
    perform public.romax_gmail_ai_ingest(a,'box@example.test','2025-12-31T00:00:00Z',3,'[]','{"history_id":"300"}');
    raise exception 'old connection accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.romax_gmail_ai_ingest('e1f10000-0000-4000-8000-00000000000b','box@example.test','2026-01-01T00:00:00Z',null,'[]','{"history_id":"1"}');
    raise exception 'organization without mailbox accepted';
  exception when insufficient_privilege then null;
  end;
end $$;

do $$
declare
  a uuid:='e1f10000-0000-4000-8000-00000000000a';
  corp uuid:='e1f10000-0000-4000-8000-000000000101';
  pub uuid:='e1f10000-0000-4000-8000-000000000102';
  t record;
begin
  for t in select * from (values
    (corp,'th-origin','stranger@elsewhere.example',false,true,'same conversation'),
    (corp,'th-new','BUYER@corp.example',false,true,'original sender'),
    (corp,'th-new','colleague@corp.example',false,true,'same corporate domain'),
    (corp,'th-new','stranger@elsewhere.example',false,false,'stranger quoting the reference'),
    (corp,'th-new','buyer@corp.example.evil.example',false,false,'lookalike domain'),
    (corp,'th-new','',false,false,'no sender'),
    (pub,'th-new','person@gmail.com',false,true,'same public address'),
    (pub,'th-new','other@gmail.com',false,false,'public domain is not identity'),
    (corp,'th-new','ventas@romaxfm.com',true,true,'sent by the ROMAX mailbox'),
    (corp,'th-new','ventas@romaxfm.com',false,false,'unsent message claiming to be ROMAX'),
    (corp,'th-new','stranger@elsewhere.example',true,false,'sent flag with foreign domain')
  ) as v(opportunity,thread,sender,own_sent,expected,label) loop
    if public.romax_gmail_ai_sender_trusted(a,t.opportunity,t.thread,t.sender,t.own_sent) is distinct from t.expected then
      raise exception 'sender trust: %',t.label;
    end if;
  end loop;
  if public.romax_gmail_ai_sender_trusted('e1f10000-0000-4000-8000-00000000000b',corp,'th-origin','buyer@corp.example',false) then
    raise exception 'cross-tenant trust';
  end if;
end $$;
rollback;
\echo ROMAX_GMAIL_IA_01F_SQL=PASS
