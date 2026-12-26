"""Read-only adapter for exported provider_cost_items and provider_cost_item_sources."""
from romax_eco00a_match import norm, classify

def match_source(row, items, sources, organization_id, source_system):
    if not organization_id or not source_system:
        raise ValueError("organization and source system required")
    scoped = {i["id"]: i for i in items if i["organization_id"] == organization_id}
    code = norm(row.get("code"))
    mappings = [s for s in sources if s["organization_id"] == organization_id
                and s["source_system"] == source_system
                and code and norm(s["source_code"]) == code]
    ids = sorted({s["cost_item_id"] for s in mappings})
    if len(ids) > 1:
        return "ambiguous", ids
    if ids:
        item = scoped.get(ids[0])
        if not item or not item.get("is_active"):
            return "review_conflict", ids
        # Compare original source fields, not normalized internal units.
        if any(norm(row.get(f)) != norm(s.get("source_"+f))
               for s in mappings for f in ("name","unit","specification","brand")):
            return "review_conflict", ids
        # Mapping approval and unit conversion are separate gates.
        return "mapped_review", ids
    catalog = [dict(id=i["id"], code=i.get("code"), name=i.get("name"),
                    unit=i.get("default_unit_code"), specification=i.get("technical_specification"))
               for i in scoped.values() if i.get("is_active")]
    status, candidates = classify(row, catalog)
    return ("review_identity" if status == "exact" else status), candidates
