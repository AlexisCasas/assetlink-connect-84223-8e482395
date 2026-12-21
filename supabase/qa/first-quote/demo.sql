-- Demonstration on a DISPOSABLE database only (CI). Synthetic people, prices and attachment reference.
-- It runs the real functions in order, as the real roles: rates -> approval -> item decisions -> saved draft.
-- Simulated here: the attachment is only a reference inside source_reference; no file is read or scanned.
\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.as_user(p_id uuid) RETURNS void LANGUAGE sql AS $$
 SELECT set_config('request.jwt.claim.sub',coalesce(p_id::text,''),true);
 SELECT set_config('request.jwt.claims',json_build_object('sub',p_id,'role','authenticated')::text,true);
$$;
INSERT INTO auth.users(id,email) VALUES
 ('d1100000-0000-4000-8000-000000000001','demo-owner@example.test'),('d1100000-0000-4000-8000-000000000002','demo-logistics@example.test'),
 ('d1100000-0000-4000-8000-000000000003','demo-validator@example.test'),('d1100000-0000-4000-8000-000000000004','demo-quote@example.test');
INSERT INTO public.organizations(id,name,organization_type) VALUES ('d1200000-0000-4000-8000-00000000000a','Demo ROMAX synthetic','provider_company');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES
 ('d1200000-0000-4000-8000-00000000000a','d1100000-0000-4000-8000-000000000001','owner',true),
 ('d1200000-0000-4000-8000-00000000000a','d1100000-0000-4000-8000-000000000002','manager',true),
 ('d1200000-0000-4000-8000-00000000000a','d1100000-0000-4000-8000-000000000003','manager',true),
 ('d1200000-0000-4000-8000-00000000000a','d1100000-0000-4000-8000-000000000004','quote_manager',true);
-- Step 1 (simulated): a request with one attachment, already read and turned into reviewed analysis items.
INSERT INTO public.romax_opportunities(id,organization_id,source_system,subject,status) VALUES ('d1300000-0000-4000-8000-000000000001','d1200000-0000-4000-8000-00000000000a','manual','Solicitud sintética de demostración','new');
INSERT INTO public.romax_opportunity_analyses(id,organization_id,opportunity_id,version_number) VALUES ('d1400000-0000-4000-8000-000000000001','d1200000-0000-4000-8000-00000000000a','d1300000-0000-4000-8000-000000000001',1);
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d1100000-0000-4000-8000-000000000001');
INSERT INTO public.provider_pricing_access_grants(organization_id,user_id,capability,granted_by) VALUES
 ('d1200000-0000-4000-8000-00000000000a','d1100000-0000-4000-8000-000000000002','market_cost.manage','d1100000-0000-4000-8000-000000000001'),
 ('d1200000-0000-4000-8000-00000000000a','d1100000-0000-4000-8000-000000000003','market_cost.validate','d1100000-0000-4000-8000-000000000001'),
 ('d1200000-0000-4000-8000-00000000000a','d1100000-0000-4000-8000-000000000004','market_cost.read','d1100000-0000-4000-8000-000000000001');
INSERT INTO public.provider_cost_items(id,organization_id,code,name,category_code,default_unit_code) VALUES
 ('d1600000-0000-4000-8000-000000000001','d1200000-0000-4000-8000-00000000000a','DEMO-CABLE','Cable sintético de demostración','MATERIAL','M'),
 ('d1600000-0000-4000-8000-000000000002','d1200000-0000-4000-8000-00000000000a','DEMO-TUBO','Tubo sintético de demostración','MATERIAL','M');
-- Step 2: logistics registers the rates; a second person approves only one of them.
SELECT pg_temp.as_user('d1100000-0000-4000-8000-000000000002');
INSERT INTO public.provider_cost_rates(organization_id,cost_item_id,unit_code,currency_code,unit_cost_original,fx_rate_to_pen,fx_source,fx_date,tax_treatment,source_type,valid_from,valid_until,status) VALUES
 ('d1200000-0000-4000-8000-00000000000a','d1600000-0000-4000-8000-000000000001','M','PEN',100,1,'not_required',NULL,'inclusive','manual',current_date,NULL,'pending_review'),
 ('d1200000-0000-4000-8000-00000000000a','d1600000-0000-4000-8000-000000000002','M','PEN',600,1,'not_required',NULL,'inclusive','manual',current_date,NULL,'pending_review');
SELECT pg_temp.as_user('d1100000-0000-4000-8000-000000000003');
UPDATE public.provider_cost_rates SET status='approved',review_note='Aprobación sintética' WHERE cost_item_id='d1600000-0000-4000-8000-000000000001';
RESET ROLE;
INSERT INTO public.romax_opportunity_analysis_items(id,organization_id,analysis_id,item_type,description,quantity,unit_code,suggested_cost_item_id,source_reference) VALUES
 ('d1500000-0000-4000-8000-000000000001','d1200000-0000-4000-8000-00000000000a','d1400000-0000-4000-8000-000000000001','material','Cable sintético de demostración',10,'M','d1600000-0000-4000-8000-000000000001','{"attachment":"adjunto-sintetico-0001.pdf","page":1,"simulated":true}'),
 ('d1500000-0000-4000-8000-000000000002','d1200000-0000-4000-8000-00000000000a','d1400000-0000-4000-8000-000000000001','material','Tubo sintético de demostración',2,'M','d1600000-0000-4000-8000-000000000002','{"attachment":"adjunto-sintetico-0001.pdf","page":2,"simulated":true}'),
 ('d1500000-0000-4000-8000-000000000003','d1200000-0000-4000-8000-00000000000a','d1400000-0000-4000-8000-000000000001','labor','Instalación sintética (mano de obra)',1,'und',NULL,'{"attachment":"adjunto-sintetico-0001.pdf","page":2,"simulated":true}'),
 ('d1500000-0000-4000-8000-000000000004','d1200000-0000-4000-8000-00000000000a','d1400000-0000-4000-8000-000000000001','service','Servicio sintético sin tarifa',1,'und',NULL,'{"attachment":"adjunto-sintetico-0001.pdf","page":3,"simulated":true}');
-- Step 3: a person confirms each price. Approved rate: no reason needed. Pending rate and no rate: a reason is mandatory.
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d1100000-0000-4000-8000-000000000004');
SELECT public.romax_decide_item_price('d1500000-0000-4000-8000-000000000001','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='d1600000-0000-4000-8000-000000000001'));
SELECT public.romax_decide_item_price('d1500000-0000-4000-8000-000000000002','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='d1600000-0000-4000-8000-000000000002'),NULL,'Sintético: tarifa pendiente de aprobación');
SELECT public.romax_decide_item_price('d1500000-0000-4000-8000-000000000003','manual',NULL,'220.34','Sintético: sin tarifa en el catálogo');
SELECT public.romax_decide_item_price('d1500000-0000-4000-8000-000000000004','manual',NULL,'85.50','Sintético: sin tarifa en el catálogo');
-- Step 4: draft quote saved by the server from those decisions (simulation, because one rate is not approved).
SELECT * FROM public.romax_save_quote_draft_v2('d1300000-0000-4000-8000-000000000001',0,true);
RESET ROLE;
COMMIT;
