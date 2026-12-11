\set ON_ERROR_STOP on
insert into public.organizations(id) values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
do $$
begin
  if has_table_privilege('anon','public.romax_gmail_ai_queue','select') or has_table_privilege('authenticated','public.romax_gmail_ai_queue','insert') or has_function_privilege('authenticated','public.romax_gmail_ai_claim(uuid,integer)','execute') or has_function_privilege('anon','public.romax_gmail_ai_enqueue(uuid,text,text)','execute') or has_function_privilege('anon','public.romax_gmail_ai_finish(uuid,uuid,uuid,boolean,text)','execute') then raise exception 'public access'; end if;
end $$;
set role service_role;
do $$
declare a uuid := '00000000-0000-0000-0000-000000000001';
 b uuid := '00000000-0000-0000-0000-000000000002';
 id1 uuid; id2 uuid; j record; old_token uuid; n integer;
begin
 id1:=public.romax_gmail_ai_enqueue(a,'m1','t1');
 if id1 is distinct from public.romax_gmail_ai_enqueue(a,'m1','t1') then raise exception 'duplicate'; end if;
 begin
   perform public.romax_gmail_ai_enqueue(a,'m1','wrong');
   raise exception 'expected conflict missing';
 exception when others then
   if sqlerrm <> 'message thread conflict' then raise; end if;
 end;
 id2:=public.romax_gmail_ai_enqueue(b,'m1','t1');
 if id1=id2 then raise exception 'tenant collision'; end if;
 select * into strict j from public.romax_gmail_ai_claim(a,1);
 if j.id<>id1 or j.attempts<>1 then raise exception 'claim'; end if;
 old_token:=j.lease_token;
 select count(*) into n from public.romax_gmail_ai_claim(a,1);
 if n<>0 then raise exception 'double claim'; end if;
 if public.romax_gmail_ai_finish(b,id1,old_token,true) then raise exception 'wrong tenant'; end if;
 if public.romax_gmail_ai_finish(a,id1,gen_random_uuid(),true) then raise exception 'wrong token'; end if;
 if not public.romax_gmail_ai_finish(a,id1,old_token,false,'provider') then raise exception 'retry'; end if;
 select count(*) into n from public.romax_gmail_ai_claim(a,1);
 if n<>0 then raise exception 'backoff'; end if;
 update public.romax_gmail_ai_queue set available_at=now()-interval '1 second' where id=id1;
 select * into strict j from public.romax_gmail_ai_claim(a,1);
 if j.attempts<>2 or j.lease_token=old_token then raise exception 'retry lease'; end if;
 if public.romax_gmail_ai_finish(a,id1,old_token,true) then raise exception 'stale token'; end if;
 old_token:=j.lease_token;
 update public.romax_gmail_ai_queue set lease_until=now()-interval '1 second' where id=id1;
 if public.romax_gmail_ai_finish(a,id1,old_token,true) then raise exception 'expired lease'; end if;
 select * into strict j from public.romax_gmail_ai_claim(a,1);
 if j.attempts<>3 or j.lease_token=old_token then raise exception 'recovery'; end if;
 if not public.romax_gmail_ai_finish(a,id1,j.lease_token,true) then raise exception 'finish'; end if;
 if public.romax_gmail_ai_finish(a,id1,j.lease_token,true) then raise exception 'replay'; end if;
 if public.romax_gmail_ai_enqueue(a,'m1','t1')<>id1 then raise exception 'done replay'; end if;
 select count(*) into n from public.romax_gmail_ai_claim(a,1);
 if n<>0 then raise exception 'done reclaimed'; end if;
 select * into strict j from public.romax_gmail_ai_claim(b,1);
 if j.id<>id2 then raise exception 'tenant claim'; end if;
 for i in 1..5 loop
   if not public.romax_gmail_ai_finish(b,id2,j.lease_token,false,'timeout') then raise exception 'retry exhaustion'; end if;
   if i<5 then
     update public.romax_gmail_ai_queue set available_at=now()-interval '1 second' where id=id2;
     select * into strict j from public.romax_gmail_ai_claim(b,1);
   end if;
 end loop;
 if not exists(select 1 from public.romax_gmail_ai_queue where id=id2 and state='dead' and attempts=5) then raise exception 'dead letter'; end if;
 select count(*) into n from public.romax_gmail_ai_claim(b,1);
 if n<>0 then raise exception 'dead reclaimed'; end if;
end $$;
reset role;
select 'QUEUE_QA_PASS' as result;
