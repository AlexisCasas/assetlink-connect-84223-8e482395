-- Stage 3: what each person may read, and the saved version for the export. Read only.
\set ON_ERROR_STOP on
CREATE FUNCTION pg_temp.as_user(p_id uuid) RETURNS void LANGUAGE sql AS $$
 SELECT set_config('request.jwt.claim.sub',coalesce(p_id::text,''),true);
 SELECT set_config('request.jwt.claims',json_build_object('sub',p_id,'role','authenticated')::text,true);
$$;
BEGIN;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d2100000-0000-4000-8000-000000000004');
SELECT public.romax_can_read_rates('d2200000-0000-4000-8000-00000000000a') AS with_cost \gset
SELECT count(*) AS q_versions FROM public.romax_opportunity_quote_versions \gset
SELECT pg_temp.as_user('d2100000-0000-4000-8000-000000000005');
SELECT public.romax_can_read_rates('d2200000-0000-4000-8000-00000000000a') AS without_cost \gset
SELECT pg_temp.as_user('d2100000-0000-4000-8000-000000000006');
SELECT count(*) AS viewer_versions FROM public.romax_opportunity_quote_versions \gset
SELECT count(*) AS viewer_results FROM public.romax_visit_results \gset
SELECT count(*) AS viewer_decisions FROM public.romax_visit_decisions \gset
RESET ROLE;
COMMIT;
SELECT json_build_object(
 'facts', json_build_object('with_cost',:'with_cost'::boolean,'without_cost',:'without_cost'::boolean,'quote_manager_versions',:q_versions,
   'viewer_versions',:viewer_versions,'viewer_results',:viewer_results,'viewer_decisions',:viewer_decisions),
 'quote', to_jsonb(q),
 'items', (SELECT json_agg(json_build_object('id',i.id,'item_type',i.item_type)) FROM public.romax_opportunity_analysis_items i WHERE i.analysis_id=q.analysis_id),
 'decisions', (SELECT json_agg(json_build_object('opportunity_id',d.opportunity_id,'decision',d.decision,'suggested',d.suggested,'agreed',d.agreed,'actor',d.actor_name) ORDER BY d.opportunity_id) FROM public.romax_visit_decisions d WHERE d.organization_id='d2200000-0000-4000-8000-00000000000a'),
 'analyses', (SELECT json_agg(json_build_object('opportunity_id',a.opportunity_id,'status',a.status,'items',(SELECT count(*) FROM public.romax_opportunity_analysis_items x WHERE x.analysis_id=a.id)) ORDER BY a.opportunity_id) FROM public.romax_opportunity_analyses a WHERE a.organization_id='d2200000-0000-4000-8000-00000000000a' AND a.status<>'superseded'),
 'statuses', (SELECT json_agg(json_build_object('id',o.id,'status',o.status) ORDER BY o.id) FROM public.romax_opportunities o WHERE o.organization_id='d2200000-0000-4000-8000-00000000000a'))
FROM public.romax_opportunity_quote_versions q WHERE q.opportunity_id='d2300000-0000-4000-8000-000000000001' ORDER BY q.version_number DESC LIMIT 1;
