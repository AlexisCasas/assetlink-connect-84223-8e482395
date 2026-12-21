-- ROMAX first assisted quote: every technical item gets a price that a person confirmed, and the quote
-- remembers where each price came from. Nothing here is applied to Cloud by itself.
--  * romax_item_price_decisions: append-only record of each decision (catalogue rate or manual price).
--  * romax_price_candidates: rates the catalogue offers for an item, only for people with pricing access.
--  * romax_decide_item_price: records a decision; the server recomputes the sale price from the rate.
--  * romax_save_quote_draft_v2: builds the quote lines from the decisions, never from prices sent by the page.
-- The published romax_save_quote_draft (prices typed into the page) is left as it is.

CREATE TABLE public.romax_item_price_decisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 opportunity_id uuid NOT NULL REFERENCES public.romax_opportunities(id),
 analysis_id uuid NOT NULL REFERENCES public.romax_opportunity_analyses(id),
 analysis_item_id uuid NOT NULL REFERENCES public.romax_opportunity_analysis_items(id),
 decision_kind text NOT NULL CHECK (decision_kind IN ('rate','manual')),
 rate_id uuid REFERENCES public.provider_cost_rates(id),
 unit_price numeric(12,2) NOT NULL CHECK (unit_price>0 AND unit_price<=999999.99),
 price_origin text NOT NULL CHECK (price_origin IN ('manual','catalogo_aprobado','catalogo_por_revisar','catalogo_vencido')),
 reason text CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 500),
 rate_snapshot jsonb,
 decided_by uuid NOT NULL,
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT romax_price_decision_shape CHECK (
  (decision_kind='manual' AND rate_id IS NULL AND rate_snapshot IS NULL AND price_origin='manual' AND reason IS NOT NULL)
  OR (decision_kind='rate' AND rate_id IS NOT NULL AND rate_snapshot IS NOT NULL AND price_origin<>'manual'
      AND (price_origin='catalogo_aprobado' OR reason IS NOT NULL))
 )
);
CREATE INDEX romax_price_decisions_item_idx ON public.romax_item_price_decisions(analysis_item_id,decided_at DESC);
CREATE INDEX romax_price_decisions_tenant_idx ON public.romax_item_price_decisions(organization_id,opportunity_id);
CREATE INDEX romax_price_decisions_rate_idx ON public.romax_item_price_decisions(rate_id) WHERE rate_id IS NOT NULL;
CREATE INDEX romax_price_decisions_analysis_idx ON public.romax_item_price_decisions(analysis_id);
ALTER TABLE public.romax_item_price_decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.romax_item_price_decisions FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.romax_item_price_decisions TO authenticated;
CREATE POLICY romax_price_decisions_read ON public.romax_item_price_decisions FOR SELECT TO authenticated USING (
 public.has_organization_role(organization_id,ARRAY['owner','admin','manager','quote_manager']::public.organization_member_role[]));

CREATE FUNCTION public.romax_price_decision_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'Price decisions are append-only' USING ERRCODE='42501'; END $$;
REVOKE ALL ON FUNCTION public.romax_price_decision_immutable() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER romax_price_decisions_append_only BEFORE UPDATE OR DELETE ON public.romax_item_price_decisions
FOR EACH ROW EXECUTE FUNCTION public.romax_price_decision_immutable();
CREATE TRIGGER romax_price_decisions_no_truncate BEFORE TRUNCATE ON public.romax_item_price_decisions
FOR EACH STATEMENT EXECUTE FUNCTION public.romax_price_decision_immutable();

-- Whether the caller may see acquisition costs of the organization.
CREATE FUNCTION public.romax_can_read_rates(p_org uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.provider_pricing_access_grants g
  WHERE g.organization_id=p_org AND g.user_id=(SELECT auth.uid()) AND g.revoked_at IS NULL
  AND g.capability IN ('market_cost.read','market_cost.manage','market_cost.validate'))
  AND public.is_organization_member(p_org) $$;
REVOKE ALL ON FUNCTION public.romax_can_read_rates(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.romax_can_read_rates(uuid) TO authenticated;

-- Rates the catalogue offers for the items of the latest analysis. A rate is only offered, never applied.
CREATE FUNCTION public.romax_price_candidates(p_opportunity_id uuid,p_item_id uuid DEFAULT NULL,p_search text DEFAULT NULL)
RETURNS TABLE(analysis_item_id uuid,rate_id uuid,cost_item_id uuid,cost_item_code text,cost_item_name text,
 version_number integer,unit_code text,currency_code text,tax_treatment text,unit_cost_pen numeric,status text,
 valid_until date,expired boolean,linked boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_org uuid; v_analysis uuid; v_term text;
BEGIN
 IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM public.romax_opportunities WHERE id=p_opportunity_id;
 IF v_org IS NULL OR NOT public.has_organization_role(v_org,ARRAY['owner','admin','manager','quote_manager']::public.organization_member_role[])
 THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
 -- Without pricing access the page offers manual prices only.
 IF NOT public.romax_can_read_rates(v_org) THEN RETURN; END IF;
 SELECT an.id INTO v_analysis FROM public.romax_opportunity_analyses an
  WHERE an.organization_id=v_org AND an.opportunity_id=p_opportunity_id ORDER BY an.version_number DESC LIMIT 1;
 IF v_analysis IS NULL THEN RETURN; END IF;
 v_term:=NULLIF(btrim(p_search),'');
 IF v_term IS NOT NULL AND length(v_term)<3 THEN RAISE EXCEPTION 'Search needs at least 3 characters'; END IF;
 RETURN QUERY
 SELECT ranked.item_id,ranked.rate_id,ranked.cost_item_id,ranked.code,ranked.name,ranked.version_number,ranked.unit_code,
  ranked.currency_code,ranked.tax_treatment,ranked.unit_cost_pen,ranked.status,ranked.valid_until,ranked.expired,ranked.linked
 FROM (
  SELECT a.id AS item_id,r.id AS rate_id,i.id AS cost_item_id,i.code,i.name,r.version_number,r.unit_code,r.currency_code,
   r.tax_treatment,r.unit_cost_pen,r.status,r.valid_until,(r.valid_until IS NOT NULL AND r.valid_until<current_date) AS expired,
   (a.suggested_cost_item_id=i.id) AS linked,
   row_number() OVER (PARTITION BY a.id ORDER BY (a.suggested_cost_item_id=i.id) DESC,
    (r.status='approved') DESC,(r.status='pending_review') DESC,(r.valid_until IS NULL OR r.valid_until>=current_date) DESC,
    r.version_number DESC,r.id) AS n
  FROM public.romax_opportunity_analysis_items a
  JOIN public.provider_cost_items i ON i.organization_id=v_org AND i.is_active
  JOIN public.provider_cost_rates r ON r.organization_id=v_org AND r.cost_item_id=i.id AND r.status IN ('draft','pending_review','approved')
  WHERE a.organization_id=v_org AND a.analysis_id=v_analysis AND (p_item_id IS NULL OR a.id=p_item_id)
   AND (a.suggested_cost_item_id=i.id
    OR (v_term IS NOT NULL AND (i.name ILIKE '%'||replace(replace(v_term,'%','\%'),'_','\_')||'%' OR i.code ILIKE '%'||replace(replace(v_term,'%','\%'),'_','\_')||'%')))
 ) ranked WHERE ranked.n<=10 ORDER BY ranked.item_id,ranked.n;
END $$;
REVOKE ALL ON FUNCTION public.romax_price_candidates(uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.romax_price_candidates(uuid,uuid,text) TO authenticated;

-- Links an item to a catalogue resource (a person's choice). Prices are not touched.
CREATE FUNCTION public.romax_link_item_resource(p_item_id uuid,p_cost_item_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_org uuid; v_latest uuid; v_analysis uuid;
BEGIN
 IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 SELECT a.organization_id,a.analysis_id INTO v_org,v_analysis FROM public.romax_opportunity_analysis_items a WHERE a.id=p_item_id;
 IF v_org IS NULL OR NOT public.has_organization_role(v_org,ARRAY['owner','admin','manager','quote_manager']::public.organization_member_role[])
  OR NOT public.romax_can_read_rates(v_org) THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
 IF p_cost_item_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.provider_cost_items i WHERE i.id=p_cost_item_id AND i.organization_id=v_org)
 THEN RAISE EXCEPTION 'Resource does not belong to the organization'; END IF;
 SELECT x.id INTO v_latest FROM public.romax_opportunity_analyses x
  WHERE x.opportunity_id=(SELECT y.opportunity_id FROM public.romax_opportunity_analyses y WHERE y.id=v_analysis)
  ORDER BY x.version_number DESC LIMIT 1;
 IF v_latest IS DISTINCT FROM v_analysis THEN RAISE EXCEPTION 'Only the latest analysis can be changed'; END IF;
 UPDATE public.romax_opportunity_analysis_items SET suggested_cost_item_id=p_cost_item_id,updated_at=now() WHERE id=p_item_id;
END $$;
REVOKE ALL ON FUNCTION public.romax_link_item_resource(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.romax_link_item_resource(uuid,uuid) TO authenticated;

-- Sale price (without IGV) from a cost that already includes IGV: FII by cost tier, then IGV removed once (ECO-00A rules).
CREATE FUNCTION public.romax_sale_price_without_igv(p_cost numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN p_cost IS NULL OR p_cost<0.01 THEN NULL ELSE
  round(round(p_cost*(1+(CASE WHEN round(p_cost,2)>=1000 THEN 0.15 WHEN round(p_cost,2)>=500 THEN 0.20 ELSE 0.30 END)),2)/1.18,2) END $$;
REVOKE ALL ON FUNCTION public.romax_sale_price_without_igv(numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.romax_sale_price_without_igv(numeric) TO authenticated;

CREATE FUNCTION public.romax_decide_item_price(p_item_id uuid,p_kind text,p_rate_id uuid DEFAULT NULL,
 p_manual_price text DEFAULT NULL,p_reason text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_item public.romax_opportunity_analysis_items%ROWTYPE; v_an public.romax_opportunity_analyses%ROWTYPE;
 v_org uuid; v_rate public.provider_cost_rates%ROWTYPE; v_cost public.provider_cost_items%ROWTYPE;
 v_price numeric(12,2); v_origin text; v_snapshot jsonb; v_reason text; v_last public.romax_item_price_decisions%ROWTYPE;
 v_id uuid; v_fii numeric; v_item_unit text; v_rate_unit text;
BEGIN
 IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_item FROM public.romax_opportunity_analysis_items WHERE id=p_item_id;
 IF v_item.id IS NULL OR NOT public.has_organization_role(v_item.organization_id,
  ARRAY['owner','admin','manager','quote_manager']::public.organization_member_role[])
 THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
 v_org:=v_item.organization_id;
 SELECT * INTO v_an FROM public.romax_opportunity_analyses WHERE id=v_item.analysis_id;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('romax-quote-'||v_an.opportunity_id::text,0));
 IF v_an.id IS DISTINCT FROM (SELECT x.id FROM public.romax_opportunity_analyses x WHERE x.opportunity_id=v_an.opportunity_id
  ORDER BY x.version_number DESC LIMIT 1) THEN RAISE EXCEPTION 'Only the latest analysis can be priced'; END IF;
 IF v_item.quantity IS NULL OR v_item.quantity<=0 THEN RAISE EXCEPTION 'The item needs a quantity before it can be priced'; END IF;
 v_reason:=NULLIF(btrim(p_reason),'');
 IF p_kind='manual' THEN
  IF p_manual_price IS NULL OR p_manual_price !~ '^[0-9]{1,6}(\.[0-9]{1,2})?$' OR p_manual_price::numeric<=0
  THEN RAISE EXCEPTION 'Invalid manual price'; END IF;
  IF v_reason IS NULL THEN RAISE EXCEPTION 'A manual price needs a reason'; END IF;
  v_price:=p_manual_price::numeric; v_origin:='manual'; v_snapshot:=NULL; p_rate_id:=NULL;
 ELSIF p_kind='rate' THEN
  IF NOT public.romax_can_read_rates(v_org) THEN RAISE EXCEPTION 'Pricing access required' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_rate FROM public.provider_cost_rates WHERE id=p_rate_id AND organization_id=v_org;
  IF v_rate.id IS NULL THEN RAISE EXCEPTION 'Rate not found in this organization'; END IF;
  SELECT * INTO v_cost FROM public.provider_cost_items WHERE id=v_rate.cost_item_id AND organization_id=v_org;
  IF v_cost.id IS NULL THEN RAISE EXCEPTION 'Rate not found in this organization'; END IF;
  IF v_rate.status NOT IN ('approved','pending_review') THEN RAISE EXCEPTION 'A % rate cannot price an item',v_rate.status; END IF;
  v_item_unit:=upper(CASE WHEN upper(coalesce(v_item.unit_code,''))='ML' THEN 'M' ELSE coalesce(v_item.unit_code,'') END);
  v_rate_unit:=upper(CASE WHEN upper(v_rate.unit_code)='ML' THEN 'M' ELSE v_rate.unit_code END);
  IF v_item_unit='' OR v_item_unit<>v_rate_unit THEN RAISE EXCEPTION 'The rate unit does not match the item unit'; END IF;
  IF v_rate.currency_code<>'PEN' OR v_rate.tax_treatment<>'inclusive' OR v_rate.unit_cost_pen IS NULL
  THEN RAISE EXCEPTION 'The rate cannot be converted automatically; enter the price manually'; END IF;
  v_price:=public.romax_sale_price_without_igv(v_rate.unit_cost_pen);
  IF v_price IS NULL THEN RAISE EXCEPTION 'The rate has no usable cost'; END IF;
  v_origin:=CASE WHEN v_rate.valid_until IS NOT NULL AND v_rate.valid_until<current_date THEN 'catalogo_vencido'
                 WHEN v_rate.status='approved' THEN 'catalogo_aprobado' ELSE 'catalogo_por_revisar' END;
  IF v_origin<>'catalogo_aprobado' AND v_reason IS NULL
  THEN RAISE EXCEPTION 'A rate that is not approved or has expired needs a reason'; END IF;
  v_fii:=CASE WHEN round(v_rate.unit_cost_pen,2)>=1000 THEN 0.15 WHEN round(v_rate.unit_cost_pen,2)>=500 THEN 0.20 ELSE 0.30 END;
  v_snapshot:=jsonb_build_object('rate_id',v_rate.id,'rate_version',v_rate.version_number,'rate_status',v_rate.status,
   'valid_from',v_rate.valid_from,'valid_until',v_rate.valid_until,'unit_code',v_rate.unit_code,'currency_code',v_rate.currency_code,
   'tax_treatment',v_rate.tax_treatment,'unit_cost_pen',v_rate.unit_cost_pen,'source_type',v_rate.source_type,
   'source_reference',v_rate.source_reference,'reviewed_by',v_rate.reviewed_by,'reviewed_at',v_rate.reviewed_at,
   'cost_item_id',v_cost.id,'cost_item_code',v_cost.code,'cost_item_name',v_cost.name,'fii',v_fii,
   'price_with_igv',round(v_rate.unit_cost_pen*(1+v_fii),2),'price_without_igv',v_price);
 ELSE RAISE EXCEPTION 'Unknown decision kind'; END IF;
 SELECT * INTO v_last FROM public.romax_item_price_decisions WHERE analysis_item_id=p_item_id ORDER BY decided_at DESC,id DESC LIMIT 1;
 IF v_last.id IS NOT NULL AND v_last.decision_kind=p_kind AND v_last.unit_price=v_price
  AND v_last.rate_id IS NOT DISTINCT FROM p_rate_id AND v_last.reason IS NOT DISTINCT FROM v_reason THEN RETURN v_last.id; END IF;
 INSERT INTO public.romax_item_price_decisions(organization_id,opportunity_id,analysis_id,analysis_item_id,decision_kind,
  rate_id,unit_price,price_origin,reason,rate_snapshot,decided_by)
 VALUES (v_org,v_an.opportunity_id,v_an.id,p_item_id,p_kind,p_rate_id,v_price,v_origin,v_reason,v_snapshot,(SELECT auth.uid()))
 RETURNING id INTO v_id;
 RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.romax_decide_item_price(uuid,text,uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.romax_decide_item_price(uuid,text,uuid,text,text) TO authenticated;

-- Builds the draft from the latest decision of each item. The page sends no prices.
CREATE FUNCTION public.romax_save_quote_draft_v2(p_opportunity_id uuid,p_expected_version integer,p_simulation boolean DEFAULT true)
RETURNS TABLE(quote_id uuid,quote_version integer,created_new boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_org uuid; v_analysis uuid; v_lines jsonb; v_count integer; v_priced integer; v_subtotal numeric(14,2);
 v_previous public.romax_opportunity_quote_versions%ROWTYPE; v_id uuid; v_version integer;
BEGIN
 IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM public.romax_opportunities WHERE id=p_opportunity_id;
 IF v_org IS NULL OR NOT public.has_organization_role(v_org,ARRAY['owner','admin','manager','quote_manager']::public.organization_member_role[])
 THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
 SELECT id INTO v_analysis FROM public.romax_opportunity_analyses
  WHERE organization_id=v_org AND opportunity_id=p_opportunity_id ORDER BY version_number DESC LIMIT 1;
 IF v_analysis IS NULL THEN RAISE EXCEPTION 'Technical analysis missing'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('romax-quote-'||p_opportunity_id::text,0));
 SELECT * INTO v_previous FROM public.romax_opportunity_quote_versions
  WHERE organization_id=v_org AND opportunity_id=p_opportunity_id ORDER BY version_number DESC LIMIT 1;
 IF COALESCE(v_previous.version_number,0)<>p_expected_version THEN
  RAISE SQLSTATE 'PGRST' USING MESSAGE='{"code":"40001","message":"Quotation version changed; reload before saving","details":null,"hint":null}',
   DETAIL='{"status":409,"headers":{}}';
 END IF;
 IF COALESCE(v_previous.quote_status,'draft')='approved' THEN RAISE EXCEPTION 'Approved quotation requires a separate revision'; END IF;
 SELECT count(*) INTO v_count FROM public.romax_opportunity_analysis_items WHERE organization_id=v_org AND analysis_id=v_analysis;
 IF v_count=0 OR v_count>100 THEN RAISE EXCEPTION 'The analysis has no priceable items'; END IF;
 IF EXISTS(SELECT 1 FROM public.romax_opportunity_analysis_items a WHERE a.organization_id=v_org AND a.analysis_id=v_analysis
  AND (a.quantity IS NULL OR a.quantity<=0 OR a.quantity>100000)) THEN RAISE EXCEPTION 'Invalid or missing quantity'; END IF;
 WITH latest AS (
  SELECT DISTINCT ON (d.analysis_item_id) d.* FROM public.romax_item_price_decisions d
  WHERE d.organization_id=v_org AND d.analysis_id=v_analysis ORDER BY d.analysis_item_id,d.decided_at DESC,d.id DESC)
 SELECT count(l.id),
  pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
   'analysis_item_id',a.id,'description',a.description,'quantity',a.quantity,'unit_code',a.unit_code,
   'unit_price',l.unit_price,'line_total',round(a.quantity*l.unit_price,2),'technical_specification',a.technical_specification,
   'price_origin',l.price_origin,'price_decision_id',l.id,'price_rate_id',l.rate_id,'price_decided_by',l.decided_by,
   'price_reason',l.reason,'price_rate',l.rate_snapshot,
   'needs_review',l.price_origin IN ('catalogo_por_revisar','catalogo_vencido')) ORDER BY a.created_at,a.id),
  round(sum(round(a.quantity*l.unit_price,2)),2)
 INTO v_priced,v_lines,v_subtotal
 FROM public.romax_opportunity_analysis_items a LEFT JOIN latest l ON l.analysis_item_id=a.id
 WHERE a.organization_id=v_org AND a.analysis_id=v_analysis;
 IF v_priced<>v_count THEN RAISE EXCEPTION 'Every technical item needs a confirmed price'; END IF;
 IF NOT p_simulation AND EXISTS(SELECT 1 FROM jsonb_array_elements(v_lines) e WHERE (e->>'needs_review')::boolean)
 THEN RAISE EXCEPTION 'Rates that are not approved or have expired only allow a simulation'; END IF;
 IF v_previous.id IS NOT NULL AND v_previous.analysis_id=v_analysis AND v_previous.lines=v_lines
  AND v_previous.is_simulation=p_simulation AND v_previous.quote_status='draft' THEN
  RETURN QUERY SELECT v_previous.id,v_previous.version_number,false; RETURN; END IF;
 v_version:=p_expected_version+1;
 INSERT INTO public.romax_opportunity_quote_versions
  (organization_id,opportunity_id,analysis_id,version_number,quote_status,is_simulation,lines,subtotal,igv,total,created_by)
 VALUES (v_org,p_opportunity_id,v_analysis,v_version,'draft',p_simulation,v_lines,v_subtotal,
  round(v_subtotal*0.18,2),v_subtotal+round(v_subtotal*0.18,2),(SELECT auth.uid()))
 RETURNING id INTO v_id;
 RETURN QUERY SELECT v_id,v_version,true;
END $$;
REVOKE ALL ON FUNCTION public.romax_save_quote_draft_v2(uuid,integer,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.romax_save_quote_draft_v2(uuid,integer,boolean) TO authenticated;
