-- QUOTE-ASSIST-01. Repository-only candidate. Not applied to Cloud.
-- Gate and spending ledger of the assisted quote draft. Reviewed document text may reach the AI provider
-- only while the organization has an unexpired, unrevoked authorization, written by the project owner in
-- SQL with its own budget. No authorization exists after this migration, so nothing can be sent.
-- Additive: two tables and two server-only functions. No existing object changes and no document is read.
-- Rollback: supabase/rollback/20261230130000_romax_quote_assist.sql

CREATE TABLE public.romax_quote_assist_authorizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
 -- Never above the limits already approved for AI spending.
 daily_budget_usd numeric(8,2) NOT NULL CHECK (daily_budget_usd>0 AND daily_budget_usd<=1),
 monthly_budget_usd numeric(8,2) NOT NULL CHECK (monthly_budget_usd>0 AND monthly_budget_usd<=10),
 reference text NOT NULL CHECK (char_length(btrim(reference)) BETWEEN 1 AND 200),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 CHECK (expires_at>created_at)
);
CREATE UNIQUE INDEX romax_quote_assist_one_open ON public.romax_quote_assist_authorizations(organization_id) WHERE revoked_at IS NULL;
ALTER TABLE public.romax_quote_assist_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.romax_quote_assist_authorizations FROM PUBLIC,anon,authenticated,service_role;

-- One row per model call: who, on which request, with which instructions and at what cost. No content.
CREATE TABLE public.romax_quote_assist_calls (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT,
 opportunity_id uuid NOT NULL REFERENCES public.romax_opportunities(id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL,
 provider text NOT NULL CHECK (length(provider) BETWEEN 1 AND 32),
 model text NOT NULL CHECK (length(model) BETWEEN 1 AND 100),
 prompt_version text NOT NULL CHECK (length(prompt_version) BETWEEN 1 AND 40),
 input_digest text NOT NULL CHECK (input_digest ~ '^[a-f0-9]{64}$'),
 status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','ok','error')),
 code text CHECK (code ~ '^[a-z0-9_]{1,64}$'),
 input_tokens integer CHECK (input_tokens>=0),
 output_tokens integer CHECK (output_tokens>=0),
 -- The estimate while reserved or unknown; the real cost once reported.
 cost_usd numeric(14,6) NOT NULL CHECK (cost_usd>=0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 settled_at timestamptz
);
CREATE INDEX romax_quote_assist_calls_period ON public.romax_quote_assist_calls(organization_id,created_at);
CREATE INDEX romax_quote_assist_calls_request ON public.romax_quote_assist_calls(opportunity_id,input_digest);
ALTER TABLE public.romax_quote_assist_calls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.romax_quote_assist_calls FROM PUBLIC,anon,authenticated,service_role;

-- Reserves before calling the provider, so concurrent requests cannot overspend together.
-- Returns null when the budget has no room.
CREATE FUNCTION public.romax_quote_assist_reserve(p_org uuid,p_op uuid,p_actor uuid,p_provider text,p_model text,
 p_prompt text,p_digest text,p_estimate numeric)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a public.romax_quote_assist_authorizations%ROWTYPE; v_day timestamptz; v_month timestamptz;
 v_today numeric; v_total numeric; v_id uuid;
BEGIN
 IF p_org IS NULL OR p_op IS NULL OR p_actor IS NULL OR p_estimate IS NULL OR p_estimate<0 THEN
  RAISE EXCEPTION 'Invalid reservation' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.romax_opportunities o WHERE o.id=p_op AND o.organization_id=p_org)
  OR NOT EXISTS(SELECT 1 FROM public.organization_members m WHERE m.organization_id=p_org AND m.user_id=p_actor
   AND m.is_active AND m.role IN ('owner','admin','manager','quote_manager'))
 THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('romax-quote-assist:'||p_org::text,0));
 SELECT * INTO a FROM public.romax_quote_assist_authorizations
  WHERE organization_id=p_org AND revoked_at IS NULL AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'The organization has not authorized the assisted draft' USING ERRCODE='55000'; END IF;
 -- The same request still waiting for its answer is not paid twice.
 IF EXISTS(SELECT 1 FROM public.romax_quote_assist_calls c WHERE c.organization_id=p_org AND c.opportunity_id=p_op
   AND c.input_digest=p_digest AND c.status='reserved' AND c.created_at>clock_timestamp()-interval '2 minutes')
 THEN RAISE EXCEPTION 'The same request is already in progress' USING ERRCODE='55006'; END IF;
 v_day:=date_trunc('day',clock_timestamp() AT TIME ZONE 'America/Lima') AT TIME ZONE 'America/Lima';
 v_month:=date_trunc('month',clock_timestamp() AT TIME ZONE 'America/Lima') AT TIME ZONE 'America/Lima';
 SELECT coalesce(sum(c.cost_usd) FILTER (WHERE c.created_at>=v_day),0),coalesce(sum(c.cost_usd),0)
  INTO v_today,v_total FROM public.romax_quote_assist_calls c WHERE c.organization_id=p_org AND c.created_at>=v_month;
 IF v_today+p_estimate>a.daily_budget_usd OR v_total+p_estimate>a.monthly_budget_usd THEN RETURN NULL; END IF;
 INSERT INTO public.romax_quote_assist_calls(organization_id,opportunity_id,actor_id,provider,model,prompt_version,input_digest,cost_usd)
  VALUES (p_org,p_op,p_actor,p_provider,p_model,p_prompt,p_digest,p_estimate) RETURNING id INTO v_id;
 RETURN v_id;
END $$;

CREATE FUNCTION public.romax_quote_assist_settle(p_org uuid,p_id uuid,p_status text,p_code text,p_input integer,
 p_output integer,p_cost numeric)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_count integer;
BEGIN
 IF p_status IS NULL OR p_status NOT IN ('ok','error') THEN RAISE EXCEPTION 'Invalid status' USING ERRCODE='22023'; END IF;
 UPDATE public.romax_quote_assist_calls SET status=p_status,code=p_code,input_tokens=p_input,output_tokens=p_output,
  cost_usd=coalesce(p_cost,cost_usd),settled_at=clock_timestamp()
  WHERE organization_id=p_org AND id=p_id AND status='reserved';
 GET DIAGNOSTICS v_count=ROW_COUNT;
 RETURN v_count=1;
END $$;

REVOKE ALL ON FUNCTION public.romax_quote_assist_reserve(uuid,uuid,uuid,text,text,text,text,numeric),
 public.romax_quote_assist_settle(uuid,uuid,text,text,integer,integer,numeric) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.romax_quote_assist_reserve(uuid,uuid,uuid,text,text,text,text,numeric),
 public.romax_quote_assist_settle(uuid,uuid,text,text,integer,integer,numeric) TO service_role;
