-- HIST-REF-01. Reuse the experience of earlier work, always under a person's control.
-- Additive. No backfill, no change to existing rows, tables, policies or the published save functions
-- (romax_save_opportunity_analysis_v1/v2 stay exactly as they are). Not applied to Cloud.
--
--  1. romax_quote_reference_decisions: a person decides that a FINISHED (approved, not simulated) quotation of
--     this system may be offered as a reference for future analyses, or withdraws it. Append only, with who/when/why.
--     Nothing marks a quotation as a reference by itself and nothing here "learns".
--  2. romax_save_opportunity_analysis_v3: the same save as v2, but each item may keep its ORIGIN (source_reference):
--     a historical quotation line or a line of a finished quotation chosen as reference. The origin is a pointer
--     checked against this organization; it never carries a price into the analysis or the quotation.

create table public.romax_quote_reference_decisions (
  organization_id uuid not null,
  quote_version_id uuid not null references public.romax_opportunity_quote_versions(id) on delete restrict,
  revision integer not null check (revision > 0),
  decision text not null check (decision in ('include', 'exclude')),
  reason text not null check (length(reason) between 10 and 1000),
  actor_id uuid not null,
  actor_name text not null check (length(actor_name) <= 320),
  request_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (organization_id, quote_version_id, revision),
  unique (organization_id, quote_version_id, actor_id, request_id)
);
create trigger romax_quote_reference_decisions_immutable
  before update or delete or truncate on public.romax_quote_reference_decisions
  for each statement execute function public.romax_guard_gmail_import_audit();
alter table public.romax_quote_reference_decisions enable row level security;
revoke all on public.romax_quote_reference_decisions from public, anon, authenticated, service_role;
grant select on public.romax_quote_reference_decisions to authenticated, service_role;
create policy romax_quote_reference_read on public.romax_quote_reference_decisions for select to authenticated
  using (public.has_organization_role(organization_id, array['owner','admin','manager','quote_manager']::public.organization_member_role[])
    and exists(select 1 from public.organizations o where o.id = romax_quote_reference_decisions.organization_id
      and o.organization_type = 'provider_company' and o.status = 'active'));
create view public.romax_quote_reference_current with (security_invoker = true) as
  select distinct on (organization_id, quote_version_id) * from public.romax_quote_reference_decisions
  order by organization_id, quote_version_id, revision desc;
revoke all on public.romax_quote_reference_current from public, anon, authenticated, service_role;
grant select on public.romax_quote_reference_current to authenticated, service_role;

create function public.romax_quote_reference_decide(
  p_org uuid, p_version uuid, p_expected integer, p_request uuid, p_decision text, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_quote public.romax_opportunity_quote_versions%rowtype;
  v_prior public.romax_quote_reference_decisions%rowtype;
  v_current integer;
begin
  if v_actor is null then raise exception 'Access denied' using errcode = '42501'; end if;
  perform 1 from public.organization_members m join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org and m.user_id = v_actor and m.is_active
      and m.role in ('owner','admin','manager','quote_manager')
      and o.organization_type = 'provider_company' and o.status = 'active'
    for share of m;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  if p_request is null or p_expected is null or p_expected < 0 or p_decision is null or p_decision not in ('include','exclude')
     or length(v_reason) not between 10 and 1000 then
    raise exception 'invalid reference decision' using errcode = '22023';
  end if;
  select * into v_quote from public.romax_opportunity_quote_versions q
    where q.id = p_version and q.organization_id = p_org for update;
  if not found then raise exception 'Access denied' using errcode = '42501'; end if;
  select * into v_prior from public.romax_quote_reference_decisions d
    where d.organization_id = p_org and d.quote_version_id = p_version and d.actor_id = v_actor and d.request_id = p_request;
  if found then
    if v_prior.decision <> p_decision or v_prior.reason <> v_reason then
      raise exception 'Idempotency key reused' using errcode = '22023';
    end if;
    return jsonb_build_object('outcome', 'unchanged', 'revision', v_prior.revision);
  end if;
  -- Only a finished quotation can become a reference: approved by the review flow and never a simulation.
  if p_decision = 'include' and (v_quote.quote_status <> 'approved' or v_quote.is_simulation) then
    return jsonb_build_object('outcome', 'not_finished');
  end if;
  select coalesce(max(d.revision), 0) into v_current from public.romax_quote_reference_decisions d
    where d.organization_id = p_org and d.quote_version_id = p_version;
  if v_current <> p_expected then
    raise sqlstate 'PGRST' using
      message = '{"code":"40001","message":"Reference revision conflict","details":null,"hint":null}',
      detail = '{"status":409,"headers":{}}';
  end if;
  insert into public.romax_quote_reference_decisions(organization_id, quote_version_id, revision, decision, reason,
    actor_id, actor_name, request_id)
  values (p_org, p_version, v_current + 1, p_decision, v_reason, v_actor,
    coalesce((select coalesce(nullif(btrim(p.name), ''), p.email) from public.profiles p where p.id = v_actor), 'Usuario sin nombre'),
    p_request);
  return jsonb_build_object('outcome', 'saved', 'revision', v_current + 1);
end $$;
revoke all on function public.romax_quote_reference_decide(uuid, uuid, integer, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.romax_quote_reference_decide(uuid, uuid, integer, uuid, text, text) to authenticated;

CREATE OR REPLACE FUNCTION public.romax_save_opportunity_analysis_v3(
  p_opportunity_id uuid,
  p_requested_service text,
  p_scope_of_work text,
  p_missing_information jsonb,
  p_technical_considerations jsonb,
  p_risks jsonb,
  p_items jsonb
)
RETURNS TABLE(analysis_id uuid, version_number integer, created_new boolean)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_org_id uuid;
  v_old public.romax_opportunity_analyses%ROWTYPE;
  v_new_id uuid;
  v_version integer;
  v_inserted integer;
  v_invalid integer;
  v_ref jsonb;
  v_input_items jsonb;
  v_old_items jsonb;
  v_service text := NULLIF(pg_catalog.btrim(p_requested_service), '');
  v_scope text := NULLIF(pg_catalog.btrim(p_scope_of_work), '');
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT organization_id INTO v_org_id
  FROM public.romax_opportunities
  WHERE id = p_opportunity_id;
  IF v_org_id IS NULL OR NOT public.has_organization_role(
    v_org_id, ARRAY['owner','admin','manager','quote_manager']::public.organization_member_role[]
  ) THEN
    RAISE EXCEPTION 'Not authorized for this opportunity' USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) IS DISTINCT FROM 'array'
    OR pg_catalog.jsonb_array_length(p_items) > 100 THEN
    RAISE EXCEPTION 'Analysis items must be an array of at most 100 entries';
  END IF;
  IF pg_catalog.jsonb_typeof(p_missing_information) IS DISTINCT FROM 'array'
    OR pg_catalog.jsonb_typeof(p_technical_considerations) IS DISTINCT FROM 'array'
    OR pg_catalog.jsonb_typeof(p_risks) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Analysis notes must be arrays';
  END IF;
  IF v_service IS NULL AND v_scope IS NULL
    AND pg_catalog.jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Analysis must contain service, scope, or items';
  END IF;

  SELECT count(*) INTO v_invalid
  FROM pg_catalog.jsonb_to_recordset(p_items) AS j(description text)
  WHERE NULLIF(pg_catalog.btrim(j.description), '') IS NULL;
  IF v_invalid <> 0 THEN
    RAISE EXCEPTION 'Every analysis item requires a description';
  END IF;

  -- An item may carry where it came from. Only two kinds of origin exist, and each must point at something
  -- this organization owns. The origin is a pointer, never a price: no function reads a price from it.
  FOR v_ref IN SELECT j.source_reference FROM pg_catalog.jsonb_to_recordset(p_items) AS j(source_reference jsonb)
    WHERE j.source_reference IS NOT NULL AND pg_catalog.jsonb_typeof(j.source_reference) <> 'null' LOOP
    IF pg_catalog.jsonb_typeof(v_ref) <> 'object' OR pg_catalog.octet_length(v_ref::text) > 6000 THEN
      RAISE EXCEPTION 'Invalid item origin' USING ERRCODE = '22023';
    END IF;
    IF v_ref->>'type' = 'historical_quote_line' THEN
      IF COALESCE(v_ref->>'history_id','') !~ '^[0-9a-f-]{36}$' OR COALESCE(v_ref->>'line_id','') !~ '^[0-9a-f-]{36}$'
         OR NOT EXISTS(SELECT 1 FROM public.commercial_quote_history_line_items l
           WHERE l.organization_id = v_org_id AND l.history_id = (v_ref->>'history_id')::uuid AND l.id = (v_ref->>'line_id')::uuid) THEN
        RAISE EXCEPTION 'Historical origin not found' USING ERRCODE = '22023';
      END IF;
    ELSIF v_ref->>'type' = 'finished_quote_line' THEN
      IF COALESCE(v_ref->>'quote_version_id','') !~ '^[0-9a-f-]{36}$'
         OR COALESCE((SELECT c.decision FROM public.romax_quote_reference_current c
              WHERE c.organization_id = v_org_id AND c.quote_version_id = (v_ref->>'quote_version_id')::uuid), '') <> 'include' THEN
        RAISE EXCEPTION 'Finished quotation is not a reference' USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'Unknown item origin' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- Compare normalized multisets, not client item UUIDs or display order.
  -- This also prevents two concurrent identical saves from creating revisions.
  SELECT COALESCE(pg_catalog.jsonb_agg(t.item ORDER BY t.item::text), '[]'::jsonb)
    INTO v_input_items
  FROM (
    SELECT pg_catalog.jsonb_build_object(
      'item_type', j.item_type,
      'description', pg_catalog.btrim(j.description),
      'quantity', j.quantity,
      'unit_code', NULLIF(pg_catalog.btrim(j.unit_code), ''),
      'technical_specification', NULLIF(pg_catalog.btrim(j.technical_specification), ''),
      'suggested_cost_item_id', j.suggested_cost_item_id,
      'source_reference', CASE WHEN pg_catalog.jsonb_typeof(j.source_reference)='object' THEN j.source_reference END
    ) AS item
    FROM pg_catalog.jsonb_to_recordset(p_items) AS j(
      item_type text, description text, quantity numeric, unit_code text,
      technical_specification text, suggested_cost_item_id uuid, source_reference jsonb
    )
  ) AS t;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_opportunity_id::text, 0)
  );
  SELECT * INTO v_old
  FROM public.romax_opportunity_analyses
  WHERE opportunity_id = p_opportunity_id AND organization_id = v_org_id
  ORDER BY version_number DESC
  LIMIT 1;

  IF v_old.id IS NOT NULL THEN
    SELECT COALESCE(pg_catalog.jsonb_agg(t.item ORDER BY t.item::text), '[]'::jsonb)
      INTO v_old_items
    FROM (
      SELECT pg_catalog.jsonb_build_object(
        'item_type', i.item_type,
        'description', i.description,
        'quantity', i.quantity,
        'unit_code', i.unit_code,
        'technical_specification', i.technical_specification,
        'suggested_cost_item_id', i.suggested_cost_item_id,
        'source_reference', i.source_reference
      ) AS item
      FROM public.romax_opportunity_analysis_items i
      WHERE i.organization_id = v_org_id AND i.analysis_id = v_old.id
    ) AS t;

    IF v_old.source_type = 'manual'
      AND v_old.requested_service IS NOT DISTINCT FROM v_service
      AND v_old.scope_of_work IS NOT DISTINCT FROM v_scope
      AND v_old.missing_information = p_missing_information
      AND v_old.technical_considerations = p_technical_considerations
      AND v_old.risks = p_risks
      AND v_old_items = v_input_items THEN
      -- Existing opportunities created before R4-A.1 also progress on a no-op.
      UPDATE public.romax_opportunities
        SET status = 'in_analysis'
      WHERE id = p_opportunity_id AND organization_id = v_org_id
        AND status IN ('new', 'reviewing', 'ready_for_analysis');
      RETURN QUERY SELECT v_old.id, v_old.version_number, false;
      RETURN;
    END IF;
  END IF;

  v_version := COALESCE(v_old.version_number, 0) + 1;
  INSERT INTO public.romax_opportunity_analyses (
    organization_id, opportunity_id, version_number, status, source_type,
    requested_service, scope_of_work, missing_information,
    technical_considerations, risks, created_by
  ) VALUES (
    v_org_id, p_opportunity_id, v_version, 'draft', 'manual',
    v_service, v_scope, p_missing_information,
    p_technical_considerations, p_risks, (SELECT auth.uid())
  ) RETURNING id INTO v_new_id;

  INSERT INTO public.romax_opportunity_analysis_items (
    organization_id, analysis_id, item_type, description, quantity, unit_code,
    technical_specification, suggested_cost_item_id, source_reference
  )
  SELECT v_org_id, v_new_id, j.item_type, pg_catalog.btrim(j.description),
         j.quantity, NULLIF(pg_catalog.btrim(j.unit_code), ''),
         NULLIF(pg_catalog.btrim(j.technical_specification), ''),
         j.suggested_cost_item_id,
         CASE WHEN pg_catalog.jsonb_typeof(j.source_reference)='object' THEN j.source_reference END
  FROM pg_catalog.jsonb_to_recordset(p_items) AS j(
    item_type text, description text, quantity numeric, unit_code text,
    technical_specification text, suggested_cost_item_id uuid, source_reference jsonb
  );
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  IF v_inserted <> pg_catalog.jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'Incomplete analysis items';
  END IF;

  UPDATE public.romax_opportunity_analyses
    SET status = 'superseded'
  WHERE organization_id = v_org_id AND opportunity_id = p_opportunity_id
    AND id <> v_new_id AND status <> 'superseded';

  -- Do not regress quoted or discarded opportunities.
  UPDATE public.romax_opportunities
    SET status = 'in_analysis'
  WHERE id = p_opportunity_id AND organization_id = v_org_id
    AND status IN ('new', 'reviewing', 'ready_for_analysis');

  RETURN QUERY SELECT v_new_id, v_version, true;
END;
$function$;

REVOKE ALL ON FUNCTION public.romax_save_opportunity_analysis_v3(uuid, text, text, jsonb, jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.romax_save_opportunity_analysis_v3(uuid, text, text, jsonb, jsonb, jsonb, jsonb) TO authenticated;
