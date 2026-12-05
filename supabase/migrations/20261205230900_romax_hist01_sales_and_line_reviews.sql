-- HIST-01 A/B/C/D: isolate commercial confirmation from documentary extraction.
-- Preserve historical imported rows and pricing values unmodified.
CREATE TABLE public.commercial_quote_sale_confirmations (
  organization_id uuid NOT NULL,
  history_id uuid NOT NULL,
  sale_status text NOT NULL DEFAULT 'confirmed_sale' CHECK (sale_status='confirmed_sale'),
  attestation_source text NOT NULL CHECK (length(btrim(attestation_source)) BETWEEN 12 AND 300),
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid,
  PRIMARY KEY (organization_id,history_id),
  CONSTRAINT hist01_confirm_history_fk FOREIGN KEY (organization_id,history_id)
    REFERENCES public.commercial_quote_history(organization_id,id) ON DELETE RESTRICT
);
ALTER TABLE public.commercial_quote_sale_confirmations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.commercial_quote_sale_confirmations FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.commercial_quote_sale_confirmations TO authenticated;
CREATE POLICY hist01_confirm_read ON public.commercial_quote_sale_confirmations
 FOR SELECT TO authenticated USING (public.is_organization_member(organization_id));

-- User attestation dated 2026-12-05 covers precisely the imported 25 ROMAX sale records.
-- Does not change commercial_status, price_review, line review, totals or original PDFs.
DO $$
DECLARE v_org uuid := 'a76fb740-78cf-4ed5-97dd-1e1e24fcab68';
BEGIN
 IF (SELECT count(*) FROM public.commercial_quote_history
     WHERE organization_id=v_org AND import_batch IS NOT NULL) <> 25 THEN
   RAISE EXCEPTION 'HIST01 source batch must contain 25 rows; refusing partial attestation';
 END IF;
 INSERT INTO public.commercial_quote_sale_confirmations
   (organization_id,history_id,attestation_source)
 SELECT organization_id,id,
  'ROMAX commercial confirmation provided in project conversation on 2026-12-05; document extraction independently pending verification'
 FROM public.commercial_quote_history
 WHERE organization_id=v_org AND import_batch IS NOT NULL
 ON CONFLICT (organization_id,history_id) DO NOTHING;
END $$;

-- Reviews are append-only. The source import remains untouched and may be rechecked.
CREATE UNIQUE INDEX IF NOT EXISTS hist01_line_org_history_id_uq
 ON public.commercial_quote_history_line_items(organization_id,history_id,id);
CREATE TABLE public.commercial_quote_line_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL,
 history_id uuid NOT NULL,
 line_id uuid NOT NULL,
 line_role text NOT NULL CHECK(line_role IN
   ('priced_parent','included_detail','individually_priced','alternative','descriptive','needs_review')),
 review_state text NOT NULL CHECK(review_state IN ('confirmed','needs_review')),
 quantity_override numeric(16,4) CHECK(quantity_override >=0),
 unit_override text CHECK(length(unit_override)<=60),
 unit_price_override numeric(16,4) CHECK(unit_price_override>=0),
 line_total_override numeric(16,2) CHECK(line_total_override>=0),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 1500),
 reviewed_by uuid NOT NULL DEFAULT auth.uid(),
 reviewed_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT hist01_line_review_source_fk FOREIGN KEY(organization_id,history_id,line_id)
  REFERENCES public.commercial_quote_history_line_items(organization_id,history_id,id) ON DELETE RESTRICT,
 CONSTRAINT hist01_line_review_no_implicit_price CHECK (
   line_role NOT IN ('included_detail','descriptive','alternative') OR
   (unit_price_override IS NULL AND line_total_override IS NULL)
 )
);
CREATE INDEX hist01_reviews_latest_idx
 ON public.commercial_quote_line_reviews(organization_id,history_id,line_id,reviewed_at DESC,id DESC);
ALTER TABLE public.commercial_quote_line_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.commercial_quote_line_reviews FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.commercial_quote_line_reviews TO authenticated;
-- Restricted insert columns prevent clients from forging reviewer identity, timestamps or IDs.
GRANT INSERT (organization_id,history_id,line_id,line_role,review_state,quantity_override,unit_override,unit_price_override,line_total_override,reason)
 ON public.commercial_quote_line_reviews TO authenticated;
CREATE POLICY hist01_reviews_read ON public.commercial_quote_line_reviews
 FOR SELECT TO authenticated USING (public.is_organization_member(organization_id));
CREATE POLICY hist01_reviews_insert ON public.commercial_quote_line_reviews
 FOR INSERT TO authenticated
 WITH CHECK(
  reviewed_by=(select auth.uid())
  AND (select auth.uid()) IS NOT NULL
  AND public.has_organization_role(organization_id,
    ARRAY['owner','admin','manager','quote_manager']::public.organization_member_role[])
 );
COMMENT ON TABLE public.commercial_quote_sale_confirmations IS
 'Business-confirmed sales only; does not imply financial/extraction verification or execution costs.';
COMMENT ON TABLE public.commercial_quote_line_reviews IS
 'Append-only human assessments and field overrides; original extracted values remain immutable.';
