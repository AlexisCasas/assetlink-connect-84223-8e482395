-- ROMAX QP-01: separate, immutable quotation snapshots linked to a technical analysis version.
-- The historical commercial quote archive and the legacy request-linked quotes table are NOT modified.
CREATE TABLE public.romax_opportunity_quote_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 opportunity_id uuid NOT NULL REFERENCES public.romax_opportunities(id),
 analysis_id uuid NOT NULL REFERENCES public.romax_opportunity_analyses(id),
 version_number integer NOT NULL CHECK (version_number BETWEEN 1 AND 9999),
 quote_status text NOT NULL DEFAULT 'draft' CHECK (quote_status IN ('draft','in_review','approved','rejected')),
 is_simulation boolean NOT NULL DEFAULT true,
 currency_code text NOT NULL DEFAULT 'PEN' CHECK (currency_code='PEN'),
 lines jsonb NOT NULL CHECK (jsonb_typeof(lines)='array' AND jsonb_array_length(lines) BETWEEN 1 AND 100),
 subtotal numeric(14,2),
 igv numeric(14,2),
 total numeric(14,2),
 tax_rate numeric(5,4) NOT NULL DEFAULT 0.18 CHECK (tax_rate=0.18),
 reviewer_id uuid,
 review_note text,
 reviewed_at timestamptz,
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (organization_id,opportunity_id,version_number),
 CONSTRAINT romax_quote_simulation_never_approved CHECK (NOT is_simulation OR quote_status IN ('draft','rejected')),
 CONSTRAINT romax_quote_values_consistent CHECK (
  (subtotal IS NULL AND igv IS NULL AND total IS NULL)
  OR (subtotal>=0 AND igv>=0 AND total=subtotal+igv)
 )
);
CREATE INDEX romax_quote_versions_tenant_opportunity_idx
 ON public.romax_opportunity_quote_versions(organization_id,opportunity_id,version_number DESC);
ALTER TABLE public.romax_opportunity_quote_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.romax_opportunity_quote_versions FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.romax_opportunity_quote_versions TO authenticated;
CREATE POLICY romax_quote_tenant_read ON public.romax_opportunity_quote_versions
 FOR SELECT TO authenticated USING (
  public.has_organization_role(organization_id, ARRAY['owner','admin','manager','quote_manager']::public.organization_member_role[])
 );

-- For authorized users only: prices are bound to the saved technical items and totals computed by the server.
CREATE FUNCTION public.romax_save_quote_draft(
 p_opportunity_id uuid,p_expected_version integer,p_unit_prices jsonb,p_simulation boolean DEFAULT true
) RETURNS TABLE(quote_id uuid,quote_version integer,created_new boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE
 v_org uuid; v_analysis uuid; v_lines jsonb; v_count integer; v_total numeric(14,2);
 v_previous public.romax_opportunity_quote_versions%ROWTYPE;
 v_id uuid; v_version integer; v_subtotal numeric(14,2);
BEGIN
 IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 SELECT organization_id INTO v_org FROM public.romax_opportunities WHERE id=p_opportunity_id;
 IF v_org IS NULL OR NOT public.has_organization_role(v_org,ARRAY['owner','admin','manager','quote_manager']::public.organization_member_role[]) THEN
   RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
 IF pg_catalog.jsonb_typeof(p_unit_prices) <> 'object' THEN RAISE EXCEPTION 'Unit prices must be an object'; END IF;
 SELECT id INTO v_analysis FROM public.romax_opportunity_analyses
 WHERE organization_id=v_org AND opportunity_id=p_opportunity_id ORDER BY version_number DESC LIMIT 1;
 IF v_analysis IS NULL THEN RAISE EXCEPTION 'Technical analysis missing'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('romax-quote-'||p_opportunity_id::text,0));
 SELECT * INTO v_previous FROM public.romax_opportunity_quote_versions
 WHERE organization_id=v_org AND opportunity_id=p_opportunity_id ORDER BY version_number DESC LIMIT 1;
 IF COALESCE(v_previous.version_number,0)<>p_expected_version THEN
   RAISE EXCEPTION 'Quotation version changed; reload before saving' USING ERRCODE='40001'; END IF;
 IF COALESCE(v_previous.quote_status,'draft')='approved' THEN
   RAISE EXCEPTION 'Approved quotation requires a separate revision'; END IF;
 SELECT COUNT(*) INTO v_count FROM public.romax_opportunity_analysis_items WHERE organization_id=v_org AND analysis_id=v_analysis;
 IF v_count=0 OR v_count>100 OR (SELECT count(*) FROM pg_catalog.jsonb_object_keys(p_unit_prices))<>v_count THEN
   RAISE EXCEPTION 'Exactly one unit price per technical item is required'; END IF;
 IF EXISTS (
 SELECT 1 FROM public.romax_opportunity_analysis_items a
 WHERE a.organization_id=v_org AND a.analysis_id=v_analysis
 AND (
  NOT (p_unit_prices ? a.id::text)
  OR (p_unit_prices->>a.id::text) IS NULL
  OR (p_unit_prices->>a.id::text) !~ '^([0-9]{1,6})(\.[0-9]{1,2})?$'
  OR a.quantity IS NULL OR a.quantity<=0 OR a.quantity>100000
 )) THEN RAISE EXCEPTION 'Invalid or missing unit price / quantity'; END IF;
 SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
  'analysis_item_id',a.id,'description',a.description,'quantity',a.quantity,'unit_code',a.unit_code,
  'unit_price',round((p_unit_prices->>a.id::text)::numeric,2),
  'line_total',round(a.quantity*(p_unit_prices->>a.id::text)::numeric,2),
  'technical_specification',a.technical_specification
 ) ORDER BY a.created_at,a.id),
 round(sum(round(a.quantity*(p_unit_prices->>a.id::text)::numeric,2)),2)
 INTO v_lines,v_subtotal
 FROM public.romax_opportunity_analysis_items a
 WHERE a.organization_id=v_org AND a.analysis_id=v_analysis;
 IF v_previous.id IS NOT NULL AND v_previous.analysis_id=v_analysis AND
  v_previous.lines=v_lines AND v_previous.is_simulation=p_simulation AND v_previous.quote_status='draft' THEN
  RETURN QUERY SELECT v_previous.id,v_previous.version_number,false; RETURN;
 END IF;
 v_version:=p_expected_version+1;
 INSERT INTO public.romax_opportunity_quote_versions
 (organization_id,opportunity_id,analysis_id,version_number,quote_status,is_simulation,lines,subtotal,igv,total,created_by)
 VALUES (v_org,p_opportunity_id,v_analysis,v_version,'draft',p_simulation,v_lines,v_subtotal,
 round(v_subtotal*0.18,2),v_subtotal+round(v_subtotal*0.18,2),(SELECT auth.uid()))
 RETURNING id INTO v_id;
 RETURN QUERY SELECT v_id,v_version,true;
END $$;
REVOKE ALL ON FUNCTION public.romax_save_quote_draft(uuid,integer,jsonb,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.romax_save_quote_draft(uuid,integer,jsonb,boolean) TO authenticated;

-- A reviewer cannot approve a simulated draft or bypass explicit review.
CREATE FUNCTION public.romax_review_quote(
 p_quote_id uuid,p_action text,p_note text DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE v_row public.romax_opportunity_quote_versions%ROWTYPE; v_status text;
BEGIN
 IF (SELECT auth.uid()) IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_row FROM public.romax_opportunity_quote_versions WHERE id=p_quote_id FOR UPDATE;
 IF v_row.id IS NULL OR NOT public.has_organization_role(v_row.organization_id,
    ARRAY['owner','admin','manager']::public.organization_member_role[]) THEN
  RAISE EXCEPTION 'Review not authorized' USING ERRCODE='42501'; END IF;
 IF v_row.is_simulation THEN RAISE EXCEPTION 'Simulation cannot be submitted or approved'; END IF;
 IF p_action='submit' AND v_row.quote_status='draft' THEN v_status:='in_review';
 ELSIF p_action='approve' AND v_row.quote_status='in_review' THEN v_status:='approved';
 ELSIF p_action='reject' AND v_row.quote_status='in_review' AND NULLIF(pg_catalog.btrim(p_note),'') IS NOT NULL THEN v_status:='rejected';
 ELSE RAISE EXCEPTION 'Invalid quotation review transition'; END IF;
 UPDATE public.romax_opportunity_quote_versions SET quote_status=v_status,reviewer_id=(SELECT auth.uid()),
  review_note=NULLIF(pg_catalog.btrim(p_note),''),reviewed_at=now() WHERE id=p_quote_id;
 RETURN v_status;
END $$;
REVOKE ALL ON FUNCTION public.romax_review_quote(uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.romax_review_quote(uuid,text,text) TO authenticated;
