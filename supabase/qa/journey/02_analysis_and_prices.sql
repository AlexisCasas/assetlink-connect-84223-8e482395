-- Stage 2: analysis saved by a person, rates and approval, price decisions, saved quotation version.
-- Variable `analysis1` is the analysis payload that the script built from the visit result (and a person's completions).
-- Request 2 has no visit: its analysis is typed by hand from the mail.
\set ON_ERROR_STOP on
CREATE FUNCTION pg_temp.as_user(p_id uuid) RETURNS void LANGUAGE sql AS $$
 SELECT set_config('request.jwt.claim.sub',coalesce(p_id::text,''),true);
 SELECT set_config('request.jwt.claims',json_build_object('sub',p_id,'role','authenticated')::text,true);
$$;
BEGIN;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d2100000-0000-4000-8000-000000000001');
INSERT INTO public.provider_pricing_access_grants(organization_id,user_id,capability,granted_by) VALUES
 ('d2200000-0000-4000-8000-00000000000a','d2100000-0000-4000-8000-000000000002','market_cost.manage','d2100000-0000-4000-8000-000000000001'),
 ('d2200000-0000-4000-8000-00000000000a','d2100000-0000-4000-8000-000000000003','market_cost.validate','d2100000-0000-4000-8000-000000000001'),
 ('d2200000-0000-4000-8000-00000000000a','d2100000-0000-4000-8000-000000000004','market_cost.read','d2100000-0000-4000-8000-000000000001');
INSERT INTO public.provider_cost_items(id,organization_id,code,name,category_code,default_unit_code) VALUES
 ('d2600000-0000-4000-8000-000000000001','d2200000-0000-4000-8000-00000000000a','JR-CABLE','Recurso interno JR-CABLE','MATERIAL','M'),
 ('d2600000-0000-4000-8000-000000000002','d2200000-0000-4000-8000-00000000000a','JR-TUBO','Recurso interno JR-TUBO','MATERIAL','M');
SELECT pg_temp.as_user('d2100000-0000-4000-8000-000000000002');
INSERT INTO public.provider_cost_rates(organization_id,cost_item_id,unit_code,currency_code,unit_cost_original,fx_rate_to_pen,fx_source,fx_date,tax_treatment,source_type,valid_from,valid_until,status) VALUES
 ('d2200000-0000-4000-8000-00000000000a','d2600000-0000-4000-8000-000000000001','M','PEN',100,1,'not_required',NULL,'inclusive','manual',current_date,NULL,'pending_review'),
 ('d2200000-0000-4000-8000-00000000000a','d2600000-0000-4000-8000-000000000002','M','PEN',600,1,'not_required',NULL,'inclusive','manual',current_date,NULL,'pending_review');
SELECT pg_temp.as_user('d2100000-0000-4000-8000-000000000003');
UPDATE public.provider_cost_rates SET status='approved',review_note='Aprobación sintética' WHERE cost_item_id='d2600000-0000-4000-8000-000000000001';
-- The analysis, saved by the real function, as the quote manager.
SELECT pg_temp.as_user('d2100000-0000-4000-8000-000000000004');
SELECT * FROM public.romax_save_opportunity_analysis_v2('d2300000-0000-4000-8000-000000000001',
  :'analysis1'::jsonb->>'requested_service',:'analysis1'::jsonb->>'scope',:'analysis1'::jsonb->'missing',
  :'analysis1'::jsonb->'considerations','[]'::jsonb,:'analysis1'::jsonb->'items');
SELECT * FROM public.romax_save_opportunity_analysis_v2('d2300000-0000-4000-8000-000000000002',
  'Reposición de luminarias','Reposición de 20 luminarias iguales a las instaladas.','["Modelo exacto de la luminaria"]'::jsonb,'[]'::jsonb,'[]'::jsonb,
  '[{"item_type":"material","description":"Luminaria sintética igual a la instalada","quantity":20,"unit_code":"und","technical_specification":"Cantidad del correo; modelo por confirmar"}]'::jsonb);
-- Prices: approved rate (no reason), pending rate (reason mandatory), manual prices (reason mandatory).
SELECT public.romax_decide_item_price(i.id,'rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='d2600000-0000-4000-8000-000000000001'))
  FROM public.romax_opportunity_analysis_items i JOIN public.romax_opportunity_analyses a ON a.id=i.analysis_id
  WHERE a.opportunity_id='d2300000-0000-4000-8000-000000000001' AND a.status<>'superseded' AND i.description='Cable sintético 10 mm';
SELECT public.romax_decide_item_price(i.id,'rate',(SELECT id FROM public.provider_cost_rates WHERE cost_item_id='d2600000-0000-4000-8000-000000000002'),NULL,'Sintético: tarifa pendiente de aprobación')
  FROM public.romax_opportunity_analysis_items i JOIN public.romax_opportunity_analyses a ON a.id=i.analysis_id
  WHERE a.opportunity_id='d2300000-0000-4000-8000-000000000001' AND a.status<>'superseded' AND i.description='Tubo sintético 1 pulgada';
SELECT public.romax_decide_item_price(i.id,'manual',NULL,'220.34','Sintético: sin tarifa en el catálogo')
  FROM public.romax_opportunity_analysis_items i JOIN public.romax_opportunity_analyses a ON a.id=i.analysis_id
  WHERE a.opportunity_id='d2300000-0000-4000-8000-000000000001' AND a.status<>'superseded' AND i.description='Electricista (jornada)';
SELECT public.romax_decide_item_price(i.id,'manual',NULL,'85.50','Sintético: alquiler cotizado por teléfono')
  FROM public.romax_opportunity_analysis_items i JOIN public.romax_opportunity_analyses a ON a.id=i.analysis_id
  WHERE a.opportunity_id='d2300000-0000-4000-8000-000000000001' AND a.status<>'superseded' AND i.description='Andamio sintético';
-- The saved version (simulation, because one rate is still pending).
SELECT * FROM public.romax_save_quote_draft_v2('d2300000-0000-4000-8000-000000000001',0,true);
RESET ROLE;
COMMIT;
