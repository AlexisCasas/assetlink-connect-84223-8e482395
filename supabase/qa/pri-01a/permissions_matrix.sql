-- Read-only evidence: what each role of one synthetic provider can read. Asserts nothing; rolled back.
\set ON_ERROR_STOP on
\echo 'Read policies of the commercial and ROMAX tables'
select tablename, policyname,
  case when qual like '%provider_pricing_access_grants%' then 'member with an explicit grant'
       when qual like '%is_organization_member%' and qual not like '%has_organization_role%' then 'any active member'
       when qual like '%has_organization_role%' then 'role list'
       else 'other' end as scope
from pg_policies
where schemaname='public' and cmd in ('SELECT','ALL')
  and (tablename like 'romax%' or tablename like 'commercial%' or tablename like 'provider_cost%' or tablename like 'provider_material%')
order by scope, tablename;
begin;
insert into auth.users(id,email) values ('f1d00000-0000-4000-8000-0000000000a5','matrix-viewer@example.test'),('f1d00000-0000-4000-8000-0000000000a1','matrix-owner@example.test');
insert into public.organizations(id,name,organization_type,status) values ('f1d00000-0000-4000-8000-00000000000a','Synthetic matrix','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values
 ('f1d00000-0000-4000-8000-00000000000a','f1d00000-0000-4000-8000-0000000000a1','owner',true),
 ('f1d00000-0000-4000-8000-00000000000a','f1d00000-0000-4000-8000-0000000000a5','viewer',true);
insert into public.commercial_clients(id,organization_id,business_name) values ('f1d00000-0000-4000-8000-0000000000c1','f1d00000-0000-4000-8000-00000000000a','Synthetic client');
insert into public.commercial_client_contacts(organization_id,commercial_client_id,full_name,email)
 values ('f1d00000-0000-4000-8000-00000000000a','f1d00000-0000-4000-8000-0000000000c1','Synthetic contact','contact@example.test');
insert into public.romax_opportunities(organization_id,source_system,subject) values ('f1d00000-0000-4000-8000-00000000000a','manual','Synthetic matrix request');
set local role authenticated;
\echo 'Rows visible to a viewer (the request inbox does not admit this role)'
select set_config('request.jwt.claims','{"sub":"f1d00000-0000-4000-8000-0000000000a5","role":"authenticated"}',true) \g /dev/null
select (select count(*) from public.romax_opportunities) as requests,
  (select count(*) from public.commercial_clients) as clients,
  (select count(*) from public.commercial_client_contacts) as contacts;
rollback;
