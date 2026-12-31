-- QUOTE-ASSIST-01: authorization gate, spending ledger and organization isolation of the assisted quote draft.
-- Disposable database only; synthetic fixtures, rolled back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(27);

INSERT INTO auth.users(id,email) VALUES
 ('f7100000-0000-4000-8000-000000000001','qa-owner@example.test'),
 ('f7100000-0000-4000-8000-000000000002','qa-viewer@example.test'),
 ('f7100000-0000-4000-8000-000000000003','qa-outsider@example.test');
INSERT INTO public.organizations(id,name,organization_type) VALUES
 ('f7200000-0000-4000-8000-00000000000a','Synthetic assist A','provider_company'),
 ('f7200000-0000-4000-8000-00000000000b','Synthetic assist B','provider_company');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES
 ('f7200000-0000-4000-8000-00000000000a','f7100000-0000-4000-8000-000000000001','owner',true),
 ('f7200000-0000-4000-8000-00000000000a','f7100000-0000-4000-8000-000000000002','viewer',true),
 ('f7200000-0000-4000-8000-00000000000b','f7100000-0000-4000-8000-000000000003','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,source_system,subject,status) VALUES
 ('f7300000-0000-4000-8000-000000000001','f7200000-0000-4000-8000-00000000000a','manual','Synthetic assisted draft','new');

CREATE FUNCTION pg_temp.reserve(p_digest text, p_estimate numeric,
 p_actor uuid DEFAULT 'f7100000-0000-4000-8000-000000000001', p_org uuid DEFAULT 'f7200000-0000-4000-8000-00000000000a')
RETURNS uuid LANGUAGE sql AS $$
 SELECT public.romax_quote_assist_reserve(p_org,'f7300000-0000-4000-8000-000000000001',p_actor,'fake','fake-model','quote-assist-1',repeat(p_digest,64),p_estimate);
$$;

-- Nobody reaches the tables; only the server runs the functions.
SELECT ok(NOT has_table_privilege(r,'public.'||t,'SELECT,INSERT,UPDATE,DELETE'), r||' has no access to '||t)
 FROM unnest(ARRAY['anon','authenticated','service_role']) r,
      unnest(ARRAY['romax_quote_assist_authorizations','romax_quote_assist_calls']) t;
SELECT ok(NOT has_function_privilege(r,f,'EXECUTE'), r||' cannot run '||split_part(f,'(',1))
 FROM unnest(ARRAY['anon','authenticated']) r,
      unnest(ARRAY['public.romax_quote_assist_reserve(uuid,uuid,uuid,text,text,text,text,numeric)',
                   'public.romax_quote_assist_settle(uuid,uuid,text,text,integer,integer,numeric)']) f;
SELECT is((SELECT count(*)::int FROM public.romax_quote_assist_authorizations),0,'no organization is authorized by the migration');

SELECT throws_ok($$SELECT pg_temp.reserve('a',0.01)$$,'55000',NULL,'without authorization nothing can be sent');
SELECT throws_ok($$SELECT pg_temp.reserve('a',0.01,'f7100000-0000-4000-8000-000000000002')$$,'42501',NULL,'a viewer cannot reserve');
SELECT throws_ok($$SELECT pg_temp.reserve('a',0.01,'f7100000-0000-4000-8000-000000000003')$$,'42501',NULL,'a member of another organization cannot reserve');
SELECT throws_ok($$SELECT pg_temp.reserve('a',0.01,'f7100000-0000-4000-8000-000000000003','f7200000-0000-4000-8000-00000000000b')$$,
 '42501',NULL,'another organization cannot reserve on this request');

SELECT throws_ok($$INSERT INTO public.romax_quote_assist_authorizations(organization_id,daily_budget_usd,monthly_budget_usd,reference,expires_at)
 VALUES ('f7200000-0000-4000-8000-00000000000a',1.01,10,'synthetic',now()+interval '1 day')$$,'23514',NULL,'the daily limit cannot exceed the approved one');
SELECT throws_ok($$INSERT INTO public.romax_quote_assist_authorizations(organization_id,daily_budget_usd,monthly_budget_usd,reference,expires_at)
 VALUES ('f7200000-0000-4000-8000-00000000000a',1,10.01,'synthetic',now()+interval '1 day')$$,'23514',NULL,'the monthly limit cannot exceed the approved one');

INSERT INTO public.romax_quote_assist_authorizations(organization_id,daily_budget_usd,monthly_budget_usd,reference,created_at,expires_at)
 VALUES ('f7200000-0000-4000-8000-00000000000a',1,0.50,'synthetic expired',now()-interval '2 days',now()-interval '1 day');
SELECT throws_ok($$SELECT pg_temp.reserve('a',0.01)$$,'55000',NULL,'an expired authorization sends nothing');
UPDATE public.romax_quote_assist_authorizations SET expires_at=now()+interval '1 day';

SET LOCAL ROLE service_role;
SELECT isnt(pg_temp.reserve('a',0.40),NULL,'an authorized request is reserved');
SELECT throws_ok($$SELECT pg_temp.reserve('a',0.01)$$,'55006',NULL,'the same request in progress is not paid twice');
SELECT is(pg_temp.reserve('b',0.20),NULL,'a request over the budget is refused');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM public.romax_quote_assist_calls),1,'only the accepted reservation is recorded');

SELECT is(public.romax_quote_assist_settle('f7200000-0000-4000-8000-00000000000b',(SELECT id FROM public.romax_quote_assist_calls),'ok',NULL,1,1,0),
 false,'another organization cannot settle it');
SELECT is(public.romax_quote_assist_settle('f7200000-0000-4000-8000-00000000000a',(SELECT id FROM public.romax_quote_assist_calls),'error','http_500',NULL,NULL,NULL),
 true,'the failed call is settled');
SELECT is((SELECT cost_usd FROM public.romax_quote_assist_calls),0.40::numeric,'an unknown cost keeps the estimate');
SELECT is(public.romax_quote_assist_settle('f7200000-0000-4000-8000-00000000000a',(SELECT id FROM public.romax_quote_assist_calls),'ok',NULL,1,1,0),
 false,'a settled call cannot be rewritten');

UPDATE public.romax_quote_assist_authorizations SET revoked_at=now();
SELECT throws_ok($$SELECT pg_temp.reserve('b',0.01)$$,'55000',NULL,'a revoked authorization sends nothing');

SELECT * FROM finish();
ROLLBACK;
