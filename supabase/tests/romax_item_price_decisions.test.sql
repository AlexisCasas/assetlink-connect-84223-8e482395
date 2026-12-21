-- ROMAX first assisted quote: price decisions and quote lines with the origin of each price.
-- Disposable database only; synthetic fixtures, rolled back.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(69);
CREATE FUNCTION pg_temp.as_user(p_id uuid) RETURNS void LANGUAGE sql AS $$
 SELECT set_config('request.jwt.claim.sub',coalesce(p_id::text,''),true);
 SELECT set_config('request.jwt.claims',json_build_object('sub',p_id,'role','authenticated')::text,true);
$$;

INSERT INTO auth.users(id,email) VALUES
 ('f5100000-0000-4000-8000-000000000001','px-owner@example.test'),
 ('f5100000-0000-4000-8000-000000000002','px-logistics@example.test'),
 ('f5100000-0000-4000-8000-000000000003','px-validator@example.test'),
 ('f5100000-0000-4000-8000-000000000004','px-quote@example.test'),
 ('f5100000-0000-4000-8000-000000000005','px-quotepricing@example.test'),
 ('f5100000-0000-4000-8000-000000000006','px-viewer@example.test'),
 ('f5100000-0000-4000-8000-000000000007','px-outsider@example.test');
INSERT INTO public.organizations(id,name,organization_type) VALUES ('f5200000-0000-4000-8000-00000000000a','Synthetic pricing A','provider_company'),('f5200000-0000-4000-8000-00000000000b','Synthetic pricing B','provider_company');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES
 ('f5200000-0000-4000-8000-00000000000a','f5100000-0000-4000-8000-000000000001','owner',true),
 ('f5200000-0000-4000-8000-00000000000a','f5100000-0000-4000-8000-000000000002','manager',true),
 ('f5200000-0000-4000-8000-00000000000a','f5100000-0000-4000-8000-000000000003','manager',true),
 ('f5200000-0000-4000-8000-00000000000a','f5100000-0000-4000-8000-000000000004','quote_manager',true),
 ('f5200000-0000-4000-8000-00000000000a','f5100000-0000-4000-8000-000000000005','quote_manager',true),
 ('f5200000-0000-4000-8000-00000000000a','f5100000-0000-4000-8000-000000000006','viewer',true),
 ('f5200000-0000-4000-8000-00000000000b','f5100000-0000-4000-8000-000000000007','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,source_system,subject,status) VALUES
 ('f5300000-0000-4000-8000-000000000001','f5200000-0000-4000-8000-00000000000a','manual','Synthetic quote path','new'),('f5300000-0000-4000-8000-000000000002','f5200000-0000-4000-8000-00000000000a','manual','Synthetic refusals','new'),('f5300000-0000-4000-8000-000000000003','f5200000-0000-4000-8000-00000000000a','manual','Synthetic clean path','new');
INSERT INTO public.romax_opportunity_analyses(id,organization_id,opportunity_id,version_number) VALUES
 ('f5400000-0000-4000-8000-000000000001','f5200000-0000-4000-8000-00000000000a','f5300000-0000-4000-8000-000000000001',1),('f5400000-0000-4000-8000-000000000002','f5200000-0000-4000-8000-00000000000a','f5300000-0000-4000-8000-000000000002',1),('f5400000-0000-4000-8000-000000000003','f5200000-0000-4000-8000-00000000000a','f5300000-0000-4000-8000-000000000003',1);
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000001');
INSERT INTO public.provider_pricing_access_grants(organization_id,user_id,capability,granted_by) VALUES
 ('f5200000-0000-4000-8000-00000000000a','f5100000-0000-4000-8000-000000000002','market_cost.manage','f5100000-0000-4000-8000-000000000001'),('f5200000-0000-4000-8000-00000000000a','f5100000-0000-4000-8000-000000000003','market_cost.validate','f5100000-0000-4000-8000-000000000001'),('f5200000-0000-4000-8000-00000000000a','f5100000-0000-4000-8000-000000000005','market_cost.read','f5100000-0000-4000-8000-000000000001');
INSERT INTO public.provider_cost_items(id,organization_id,code,name,category_code,default_unit_code) VALUES
 ('f5600000-0000-4000-8000-000000000001','f5200000-0000-4000-8000-00000000000a','PX-A','Synthetic cable approved','MATERIAL','M'),('f5600000-0000-4000-8000-000000000002','f5200000-0000-4000-8000-00000000000a','PX-P','Synthetic cable pending','MATERIAL','M'),
 ('f5600000-0000-4000-8000-000000000003','f5200000-0000-4000-8000-00000000000a','PX-E','Synthetic cable expired','MATERIAL','M'),('f5600000-0000-4000-8000-000000000005','f5200000-0000-4000-8000-00000000000a','PX-D','Synthetic cable draft','MATERIAL','M'),
 ('f5600000-0000-4000-8000-000000000006','f5200000-0000-4000-8000-00000000000a','PX-U','Synthetic cable dollars','MATERIAL','M'),('f5600000-0000-4000-8000-000000000007','f5200000-0000-4000-8000-00000000000a','PX-M','Synthetic cable other unit','MATERIAL','UND'),
 ('f5600000-0000-4000-8000-000000000008','f5200000-0000-4000-8000-00000000000a','PX-C','Synthetic clean path','MATERIAL','M');
RESET ROLE;
INSERT INTO public.provider_cost_items(id,organization_id,code,name,category_code,default_unit_code)
 VALUES ('f5600000-0000-4000-8000-000000000009','f5200000-0000-4000-8000-00000000000b','PX-B','Synthetic other organization','MATERIAL','M');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000002');
INSERT INTO public.provider_cost_rates(organization_id,cost_item_id,unit_code,currency_code,unit_cost_original,fx_rate_to_pen,fx_source,fx_date,tax_treatment,source_type,valid_from,valid_until,status) VALUES
 ('f5200000-0000-4000-8000-00000000000a','f5600000-0000-4000-8000-000000000001','M','PEN',100,1,'not_required',NULL,'inclusive','manual',current_date,NULL,'pending_review'),
 ('f5200000-0000-4000-8000-00000000000a','f5600000-0000-4000-8000-000000000002','M','PEN',600,1,'not_required',NULL,'inclusive','manual',current_date,NULL,'pending_review'),
 ('f5200000-0000-4000-8000-00000000000a','f5600000-0000-4000-8000-000000000003','M','PEN',200,1,'not_required',NULL,'inclusive','manual',current_date-400,current_date-10,'pending_review'),
 ('f5200000-0000-4000-8000-00000000000a','f5600000-0000-4000-8000-000000000005','M','PEN',150,1,'not_required',NULL,'inclusive','manual',current_date,NULL,'draft'),
 ('f5200000-0000-4000-8000-00000000000a','f5600000-0000-4000-8000-000000000006','M','USD',10,3.75,'manual',current_date,'inclusive','manual',current_date,NULL,'pending_review'),
 ('f5200000-0000-4000-8000-00000000000a','f5600000-0000-4000-8000-000000000007','UND','PEN',50,1,'not_required',NULL,'inclusive','manual',current_date,NULL,'pending_review'),
 ('f5200000-0000-4000-8000-00000000000a','f5600000-0000-4000-8000-000000000008','M','PEN',1200,1,'not_required',NULL,'inclusive','manual',current_date,NULL,'pending_review');
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000003');
UPDATE public.provider_cost_rates SET status='approved',review_note='Synthetic approval' WHERE cost_item_id IN ('f5600000-0000-4000-8000-000000000001','f5600000-0000-4000-8000-000000000008');
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000007');
INSERT INTO public.provider_pricing_access_grants(organization_id,user_id,capability,granted_by) VALUES ('f5200000-0000-4000-8000-00000000000b','f5100000-0000-4000-8000-000000000007','market_cost.manage','f5100000-0000-4000-8000-000000000007');
INSERT INTO public.provider_cost_rates(organization_id,cost_item_id,unit_code,currency_code,unit_cost_original,fx_rate_to_pen,fx_source,fx_date,tax_treatment,source_type,valid_from,status)
 VALUES ('f5200000-0000-4000-8000-00000000000b','f5600000-0000-4000-8000-000000000009','M','PEN',80,1,'not_required',NULL,'inclusive','manual',current_date,'pending_review');
RESET ROLE;
INSERT INTO public.romax_opportunity_analysis_items(id,organization_id,analysis_id,item_type,description,quantity,unit_code,suggested_cost_item_id) VALUES
 ('f5500000-0000-4000-8000-000000000001','f5200000-0000-4000-8000-00000000000a','f5400000-0000-4000-8000-000000000001','material','Synthetic approved cable',10,'M','f5600000-0000-4000-8000-000000000001'),
 ('f5500000-0000-4000-8000-000000000002','f5200000-0000-4000-8000-00000000000a','f5400000-0000-4000-8000-000000000001','material','Synthetic pending cable',2,'M','f5600000-0000-4000-8000-000000000002'),
 ('f5500000-0000-4000-8000-000000000003','f5200000-0000-4000-8000-00000000000a','f5400000-0000-4000-8000-000000000001','material','Synthetic expired cable',1,'M','f5600000-0000-4000-8000-000000000003'),
 ('f5500000-0000-4000-8000-000000000004','f5200000-0000-4000-8000-00000000000a','f5400000-0000-4000-8000-000000000001','service','Synthetic work without a rate',1,'M',NULL),
 ('f5500000-0000-4000-8000-000000000005','f5200000-0000-4000-8000-00000000000a','f5400000-0000-4000-8000-000000000002','material','Synthetic draft cable',1,'M','f5600000-0000-4000-8000-000000000005'),
 ('f5500000-0000-4000-8000-000000000006','f5200000-0000-4000-8000-00000000000a','f5400000-0000-4000-8000-000000000002','material','Synthetic dollar cable',1,'M','f5600000-0000-4000-8000-000000000006'),
 ('f5500000-0000-4000-8000-000000000007','f5200000-0000-4000-8000-00000000000a','f5400000-0000-4000-8000-000000000002','material','Synthetic other unit cable',1,'M','f5600000-0000-4000-8000-000000000007'),
 ('f5500000-0000-4000-8000-000000000008','f5200000-0000-4000-8000-00000000000a','f5400000-0000-4000-8000-000000000003','material','Synthetic clean item',3,'M','f5600000-0000-4000-8000-000000000008'),
 ('f5500000-0000-4000-8000-000000000009','f5200000-0000-4000-8000-00000000000a','f5400000-0000-4000-8000-000000000002','service','Synthetic item without quantity',NULL,'M',NULL);
SET LOCAL ROLE authenticated;

SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000005');
SELECT is((SELECT count(*) FROM public.romax_price_candidates('f5300000-0000-4000-8000-000000000001','f5500000-0000-4000-8000-000000000001',NULL)),1::bigint,'a quote manager with pricing access sees the linked rate');
SELECT is((SELECT status FROM public.romax_price_candidates('f5300000-0000-4000-8000-000000000001','f5500000-0000-4000-8000-000000000001',NULL)),'approved','the approved rate is labelled approved');
SELECT is((SELECT count(*) FROM public.romax_price_candidates('f5300000-0000-4000-8000-000000000001','f5500000-0000-4000-8000-000000000002',NULL) WHERE status='pending_review' AND NOT expired),1::bigint,'a pending rate is labelled pending, not approved');
SELECT is((SELECT count(*) FROM public.romax_price_candidates('f5300000-0000-4000-8000-000000000001','f5500000-0000-4000-8000-000000000003',NULL) WHERE expired),1::bigint,'an expired rate is labelled expired');
SELECT is((SELECT count(*) FROM public.romax_price_candidates('f5300000-0000-4000-8000-000000000001','f5500000-0000-4000-8000-000000000004',NULL)),0::bigint,'an item with no link and no search has no candidates');
SELECT is((SELECT count(*) FROM public.romax_price_candidates('f5300000-0000-4000-8000-000000000001','f5500000-0000-4000-8000-000000000004','cable approved')),1::bigint,'a search by name finds the resource');
SELECT throws_ok($$SELECT * FROM public.romax_price_candidates('f5300000-0000-4000-8000-000000000001','f5500000-0000-4000-8000-000000000004','ab')$$,'P0001',NULL,'a very short search is refused');
SELECT is((SELECT count(*) FROM public.romax_price_candidates('f5300000-0000-4000-8000-000000000001','f5500000-0000-4000-8000-000000000004','Synthetic other organization')),0::bigint,'another organization resources are never offered');
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000004');
SELECT is((SELECT count(*) FROM public.romax_price_candidates('f5300000-0000-4000-8000-000000000001','f5500000-0000-4000-8000-000000000001',NULL)),0::bigint,'a quote manager without pricing access sees no rates');
SELECT throws_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000001','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='f5600000-0000-4000-8000-000000000001'))$$,'42501',NULL,'a rate cannot be accepted without pricing access');
SELECT is((SELECT count(*) FROM public.provider_cost_rates),0::bigint,'rates stay unreadable for that user');
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000006');
SELECT throws_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000001','manual',NULL,'10.00','synthetic')$$,'42501',NULL,'a viewer cannot decide prices');
SELECT throws_ok($$SELECT * FROM public.romax_price_candidates('f5300000-0000-4000-8000-000000000001',NULL,NULL)$$,'42501',NULL,'a viewer cannot list candidates');
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000007');
SELECT throws_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000001','manual',NULL,'10.00','synthetic')$$,'42501',NULL,'another organization cannot decide prices');
SELECT throws_ok($$SELECT * FROM public.romax_price_candidates('f5300000-0000-4000-8000-000000000001',NULL,NULL)$$,'42501',NULL,'another organization cannot list candidates');
SELECT ok(NOT has_function_privilege('anon','public.romax_decide_item_price(uuid,text,uuid,text,text)','EXECUTE') AND NOT has_function_privilege('anon','public.romax_save_quote_draft_v2(uuid,integer,boolean)','EXECUTE') AND NOT has_function_privilege('anon','public.romax_price_candidates(uuid,uuid,text)','EXECUTE'),'anonymous callers cannot reach the pricing functions');
SELECT throws_ok($$INSERT INTO public.romax_item_price_decisions(organization_id,opportunity_id,analysis_id,analysis_item_id,decision_kind,unit_price,price_origin,reason,decided_by) VALUES ('f5200000-0000-4000-8000-00000000000a','f5300000-0000-4000-8000-000000000001','f5400000-0000-4000-8000-000000000001','f5500000-0000-4000-8000-000000000001','manual',1,'manual','synthetic','f5100000-0000-4000-8000-000000000005')$$,'42501',NULL,'decisions cannot be written directly');
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000005');
SELECT throws_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000001','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='f5600000-0000-4000-8000-000000000009'))$$,'P0001','Rate not found in this organization','a rate from another organization is refused');
SELECT throws_ok($$SELECT public.romax_link_item_resource('f5500000-0000-4000-8000-000000000004','f5600000-0000-4000-8000-000000000009')$$,'P0001','Resource does not belong to the organization','an item cannot be linked to another organization resource');
SELECT lives_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000001','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='f5600000-0000-4000-8000-000000000001'))$$,'an approved rate is accepted by a person without a reason');
SELECT is((SELECT unit_price FROM public.romax_item_price_decisions WHERE analysis_item_id='f5500000-0000-4000-8000-000000000001'),110.17::numeric,'the server recomputes the sale price from the rate (cost 100, FII 30%, IGV removed)');
SELECT is((SELECT price_origin FROM public.romax_item_price_decisions WHERE analysis_item_id='f5500000-0000-4000-8000-000000000001'),'catalogo_aprobado','the origin is the approved catalogue');
SELECT is((SELECT rate_snapshot->>'rate_status' FROM public.romax_item_price_decisions WHERE analysis_item_id='f5500000-0000-4000-8000-000000000001'),'approved','the decision keeps what the rate looked like');
SELECT is((SELECT decided_by FROM public.romax_item_price_decisions WHERE analysis_item_id='f5500000-0000-4000-8000-000000000001'),'f5100000-0000-4000-8000-000000000005'::uuid,'the decision records who made it');
SELECT lives_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000001','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='f5600000-0000-4000-8000-000000000001'))$$,'repeating the same decision is accepted');
SELECT is((SELECT count(*) FROM public.romax_item_price_decisions WHERE analysis_item_id='f5500000-0000-4000-8000-000000000001'),1::bigint,'and writes nothing new');
SELECT throws_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000002','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='f5600000-0000-4000-8000-000000000002'))$$,'P0001','A rate that is not approved or has expired needs a reason','a pending rate needs a reason');
SELECT lives_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000002','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='f5600000-0000-4000-8000-000000000002'),NULL,'Synthetic: use while approval is pending')$$,'a pending rate is accepted with a reason');
SELECT is((SELECT price_origin||':'||unit_price FROM public.romax_item_price_decisions WHERE analysis_item_id='f5500000-0000-4000-8000-000000000002'),'catalogo_por_revisar:610.17','the line is marked pending review (cost 600, FII 20%)');
SELECT throws_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000003','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='f5600000-0000-4000-8000-000000000003'))$$,'P0001','A rate that is not approved or has expired needs a reason','an expired rate needs a reason');
SELECT lives_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000003','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='f5600000-0000-4000-8000-000000000003'),NULL,'Synthetic: last known cost')$$,'an expired rate is accepted with a reason');
SELECT is((SELECT price_origin||':'||unit_price FROM public.romax_item_price_decisions WHERE analysis_item_id='f5500000-0000-4000-8000-000000000003'),'catalogo_vencido:220.34','the line is marked expired');
SELECT throws_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000005','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='f5600000-0000-4000-8000-000000000005'),NULL,'synthetic reason')$$,'P0001','A draft rate cannot price an item','a draft rate is never used');
SELECT throws_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000006','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='f5600000-0000-4000-8000-000000000006'),NULL,'synthetic reason')$$,'P0001','The rate cannot be converted automatically; enter the price manually','a rate in dollars is not converted by guesswork');
SELECT throws_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000007','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='f5600000-0000-4000-8000-000000000007'),NULL,'synthetic reason')$$,'P0001','The rate unit does not match the item unit','a rate in another unit is refused');
SELECT throws_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000009','manual',NULL,'10.00','synthetic reason')$$,'P0001','The item needs a quantity before it can be priced','an item without quantity cannot be priced');
SELECT throws_ok($$SELECT * FROM public.romax_save_quote_draft_v2('f5300000-0000-4000-8000-000000000001',0,true)$$,'P0001','Every technical item needs a confirmed price','the quote cannot be saved while an item has no confirmed price');
SELECT throws_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000004','manual',NULL,'85.50',NULL)$$,'P0001','A manual price needs a reason','a manual price needs a reason');
SELECT throws_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000004','manual',NULL,'0','synthetic reason')$$,'P0001','Invalid manual price','a zero price is refused');
SELECT throws_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000004','manual',NULL,'12.345','synthetic reason')$$,'P0001','Invalid manual price','more than two decimals are refused');
SELECT lives_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000004','manual',NULL,'85.50','Synthetic: no rate in the catalogue')$$,'an item without a rate takes a manual price with a reason');
SELECT throws_ok($$SELECT * FROM public.romax_save_quote_draft_v2('f5300000-0000-4000-8000-000000000001',0,false)$$,'P0001','Rates that are not approved or have expired only allow a simulation','unapproved or expired rates do not go into a real draft');
SELECT lives_ok($$SELECT * FROM public.romax_save_quote_draft_v2('f5300000-0000-4000-8000-000000000001',0,true)$$,'the simulated draft is saved from the decisions');
SELECT is((SELECT subtotal||':'||igv||':'||total FROM public.romax_opportunity_quote_versions WHERE opportunity_id='f5300000-0000-4000-8000-000000000001' AND version_number=1),'2627.88:473.02:3100.90','totals come only from the confirmed prices');
SELECT is((SELECT count(*) FROM jsonb_array_elements((SELECT lines FROM public.romax_opportunity_quote_versions WHERE opportunity_id='f5300000-0000-4000-8000-000000000001' AND version_number=1)) e WHERE e->>'price_origin'='catalogo_aprobado' AND e->>'price_decision_id' IS NOT NULL AND e->'price_rate'->>'cost_item_code'='PX-A'),1::bigint,'the approved line keeps its rate and decision');
SELECT is((SELECT count(*) FROM jsonb_array_elements((SELECT lines FROM public.romax_opportunity_quote_versions WHERE opportunity_id='f5300000-0000-4000-8000-000000000001' AND version_number=1)) e WHERE (e->>'needs_review')::boolean),2::bigint,'pending and expired lines are flagged for review');
SELECT is((SELECT e->>'price_reason' FROM jsonb_array_elements((SELECT lines FROM public.romax_opportunity_quote_versions WHERE opportunity_id='f5300000-0000-4000-8000-000000000001' AND version_number=1)) e WHERE e->>'price_origin'='manual'),'Synthetic: no rate in the catalogue','the manual line keeps its reason');
SELECT is((SELECT count(*) FROM jsonb_array_elements((SELECT lines FROM public.romax_opportunity_quote_versions WHERE opportunity_id='f5300000-0000-4000-8000-000000000001' AND version_number=1)) e WHERE e->>'price_rate_id' IS NULL),1::bigint,'only the manual line has no rate');
SELECT is((SELECT created_new FROM public.romax_save_quote_draft_v2('f5300000-0000-4000-8000-000000000001',1,true)),false,'saving the same decisions again creates no new version');
SELECT lives_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000001','manual',NULL,'120.00','Synthetic: client agreed price')$$,'a person changes the price of a line');
SELECT is((SELECT quote_version FROM public.romax_save_quote_draft_v2('f5300000-0000-4000-8000-000000000001',1,true)),2,'the change makes version 2');
SELECT is((SELECT e->>'unit_price' FROM jsonb_array_elements((SELECT lines FROM public.romax_opportunity_quote_versions WHERE opportunity_id='f5300000-0000-4000-8000-000000000001' AND version_number=1)) e WHERE e->>'description'='Synthetic approved cable'),'110.17','version 1 keeps the old price');
SELECT is((SELECT e->>'price_origin' FROM jsonb_array_elements((SELECT lines FROM public.romax_opportunity_quote_versions WHERE opportunity_id='f5300000-0000-4000-8000-000000000001' AND version_number=2)) e WHERE e->>'description'='Synthetic approved cable'),'manual','version 2 shows the manual change');
SELECT is((SELECT count(*) FROM public.romax_item_price_decisions WHERE analysis_item_id='f5500000-0000-4000-8000-000000000001'),2::bigint,'both decisions are kept');
SELECT throws_ok($$SELECT * FROM public.romax_save_quote_draft_v2('f5300000-0000-4000-8000-000000000001',1,true)$$,'PGRST',NULL,'a stale version is answered as a conflict, not retried');
SELECT lives_ok($$SELECT public.romax_decide_item_price('f5500000-0000-4000-8000-000000000008','rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='f5600000-0000-4000-8000-000000000008'))$$,'a clean path: approved rate accepted');
SELECT is((SELECT unit_price FROM public.romax_item_price_decisions WHERE analysis_item_id='f5500000-0000-4000-8000-000000000008'),1169.49::numeric,'cost 1200 uses FII 15%');
SELECT lives_ok($$SELECT * FROM public.romax_save_quote_draft_v2('f5300000-0000-4000-8000-000000000003',0,false)$$,'an all-approved draft can be saved as a real draft');
SELECT is((SELECT is_simulation::text||':'||quote_status FROM public.romax_opportunity_quote_versions WHERE opportunity_id='f5300000-0000-4000-8000-000000000003'),'false:draft','it is not a simulation and waits for review');
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000002');
SELECT lives_ok($$SELECT public.romax_review_quote((SELECT id FROM public.romax_opportunity_quote_versions WHERE opportunity_id='f5300000-0000-4000-8000-000000000003'),'submit')$$,'a manager sends the draft to review');
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000007');
SELECT is((SELECT count(*) FROM public.romax_item_price_decisions),0::bigint,'another organization sees no decisions');
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000006');
SELECT is((SELECT count(*) FROM public.romax_item_price_decisions),0::bigint,'a viewer sees no decisions');
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000004');
SELECT is((SELECT count(*) FROM public.romax_item_price_decisions WHERE opportunity_id='f5300000-0000-4000-8000-000000000001'),5::bigint,'a quote manager sees the decisions of the organization');
SELECT ok((SELECT count(*) FROM public.romax_opportunity_quote_versions WHERE opportunity_id='f5300000-0000-4000-8000-000000000001')>=1,'a quote manager can read the saved quote versions that the Excel export is built from');
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000006');
SELECT is((SELECT count(*) FROM public.romax_opportunity_quote_versions),0::bigint,'a viewer cannot read quote versions, so cannot export them');
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000007');
SELECT is((SELECT count(*) FROM public.romax_opportunity_quote_versions),0::bigint,'another organization cannot read quote versions, so cannot export them');
SELECT pg_temp.as_user('f5100000-0000-4000-8000-000000000004');
SELECT throws_ok($$UPDATE public.romax_item_price_decisions SET unit_price=1$$,'42501',NULL,'decisions cannot be edited');
SELECT throws_ok($$DELETE FROM public.romax_item_price_decisions$$,'42501',NULL,'decisions cannot be deleted');
RESET ROLE;
SELECT throws_ok($$UPDATE public.romax_item_price_decisions SET unit_price=1$$,'42501','Price decisions are append-only','even the table owner cannot edit a decision');
SELECT * FROM finish();
ROLLBACK;
