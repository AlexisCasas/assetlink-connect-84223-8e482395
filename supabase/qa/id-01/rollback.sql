-- Removes ID-01. Confirmed links and review history are kept; pending proposals become unmatched.
-- Turn VITE_ROMAX_IDENTIFICATION_ENABLED off first. Aliases typed by people are lost, so it refuses then.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if exists(select 1 from public.commercial_clients where cardinality(aliases)>0) then
    raise exception 'ID-01 holds aliases typed by people; export them or keep the migration';
  end if;
end $$;
drop trigger romax_opportunities_identify on public.romax_opportunities;
drop function public.romax_opportunity_identify(uuid,uuid);
drop function public.romax_opportunity_reject_identification(uuid,uuid);
drop schema romax_identity_private cascade;
update public.romax_opportunities set suggested_match=null,match_status='unmatched' where match_status<>'confirmed';
alter table public.commercial_clients drop column aliases;
commit;
