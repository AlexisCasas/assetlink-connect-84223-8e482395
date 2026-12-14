"""ECO-00A.4/5: build a private import plan and apply it through the REST API.

  plan      workbook + catalog export -> plan.json, report.csv, summary.json (no network)
  dry-run   compare plan.json with the database; writes nothing
  apply     same checks, then insert missing suppliers and rates (needs --confirm)
  verify    compare stored rates with plan.json
  rollback  archive this plan's unreviewed rates; nothing is deleted (needs --confirm)

Everything but 'plan' runs as a signed-in user, so RLS and the rate guard apply.
Only the standard library is needed outside 'plan'. Output is counts only.
Token: env ROMAX_ACCESS_TOKEN, or --email with a password typed at the prompt.
"""
import argparse
import csv
import getpass
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

import romax_eco00a_economics as eco
from romax_eco00a_homologate import CONFIRMED, classify_rows, unit_code

SOURCE_SYSTEM = "ROMAX_MATERIALS_2026_V1"
PREFIX = "ECO00A:"
SUPPLIER_NOTE = "ECO-00A: identificado por RUC en la matriz de precios"
OPEN_STATES = ("draft", "pending_review")


class Abort(Exception):
    pass


# ---------------------------------------------------------------- plan

def read_workbook(path):
    from openpyxl import load_workbook
    book = load_workbook(path, data_only=True)
    matrix, history = book["Matriz materiales"], book["Historial precios"]
    rows = []
    for v in matrix.iter_rows(min_row=9, max_col=25, values_only=True):
        if v[0]:
            rows.append(dict(code=str(v[0]).strip(), name=v[3], specification=v[4], brand=v[5],
                             unit=v[7], supplier=v[8], cost=v[10], consulted=_day(v[11]), days=v[12],
                             fii_exceptional=v[16], with_igv=v[18], without_igv=v[19], state=v[22]))
    records = []
    for v in history.iter_rows(min_row=5, max_col=14, values_only=True):
        if v[1]:
            records.append(dict(record=v[0], code=str(v[1]).strip(), consulted=_day(v[2]), supplier=v[3],
                                cost=v[5], days=v[7], evidence=v[10], notes=v[13]))
    return rows, records


def _day(value):
    if isinstance(value, datetime):
        return value.date()
    return value


def parse_supplier(text):
    """Only a supplier identified by an 11-digit RUC counts as evidenced."""
    match = re.fullmatch(r"\s*(?:(.*?)\s*\|\s*)?RUC\s*(\d{11})\s*", str(text or ""))
    if not match:
        return None
    name = (match.group(1) or "").strip() or None
    return {"tax_id": match.group(2), "legal_name": name,
            "display_name": (name or "RUC " + match.group(2))[:200]}


def amount(value):
    number = eco.dec(value)
    if number != number.quantize(Decimal("0.000001")):
        raise Abort("a cost has more than six decimals; it cannot be stored exactly")
    return format(number.normalize(), "f")


def reference(code, consulted, tax_id, cost):
    key = "|".join((code.upper(), consulted.isoformat(), tax_id or "", cost))
    return PREFIX + hashlib.sha256(key.encode()).hexdigest()[:32]


def source_type(evidence):
    text = str(evidence or "").upper()
    if "/FACTURAS/" in text or "FACTURA" in text.split("|")[-1]:
        return "supplier_invoice"
    return "purchase_record"


def build_plan(rows, records, catalog, content_sha256, today):
    """catalog: {'sources': [...], 'items': [...]} of one organization."""
    classified = {c["code"]: c for c in classify_rows(rows, catalog["sources"], catalog["items"])}
    items = {i["id"]: i for i in catalog["items"]}
    by_code = {}
    for record in records:
        by_code.setdefault(record["code"], []).append(record)

    rates, suppliers, skipped, report = {}, {}, Counter(), []
    orphan = sorted(set(by_code) - set(classified))
    skipped["historial_sin_fila_en_matriz"] += sum(len(by_code[c]) for c in orphan)
    for row in rows:
        verdict = classified[row["code"]]
        history = by_code.get(row["code"], [])
        priced = eco.valid_cost(row["cost"])
        price = eco.sale_price(row["cost"], row["fii_exceptional"]) if priced else None
        if price and row.get("with_igv") not in (None, ""):
            if (price.with_igv != eco.money(eco.dec(row["with_igv"]))
                    or price.without_igv != eco.money(eco.dec(row["without_igv"]))):
                raise Abort("calculated price differs from the workbook for " + row["code"])
        problem = None
        if not priced:
            problem = "sin_costo_valido"
        elif verdict["status"] != CONFIRMED:
            problem = "homologacion_" + verdict["status"]
        elif row["consulted"] is None:
            problem = "sin_fecha"
        planned = 0
        if problem:
            skipped[problem] += 1
        else:
            item = items[verdict["item_id"]]
            current = (row["consulted"], row["supplier"], eco.dec(row["cost"]))
            entries = [r for r in history if eco.valid_cost(r["cost"]) and r["consulted"]]
            if not any((r["consulted"], r["supplier"], eco.dec(r["cost"])) == current for r in entries):
                entries = entries + [dict(record="MATRIZ", code=row["code"], consulted=row["consulted"],
                                          supplier=row["supplier"], cost=row["cost"], days=row["days"],
                                          evidence=None, notes=None)]
            for r in sorted(entries, key=lambda r: (r["consulted"], str(r["record"]))):
                is_current = (r["consulted"], r["supplier"], eco.dec(r["cost"])) == current
                supplier = parse_supplier(r["supplier"])
                cost = amount(r["cost"])
                tax_id = supplier and supplier["tax_id"]
                ref = reference(row["code"], r["consulted"], tax_id, cost)
                if ref in rates:
                    skipped["historial_duplicado_exacto"] += 1
                    continue
                if supplier:
                    known = suppliers.setdefault(tax_id, supplier)
                    if supplier["legal_name"] and not known["legal_name"]:
                        suppliers[tax_id] = supplier
                days = row["days"] if is_current else r["days"]
                notes = ["matriz_sha256=" + content_sha256, "registro=" + str(r["record"]),
                         "precio vigente en la matriz" if is_current else "antecedente histórico"]
                if days in (None, ""):
                    notes.append("vigencia predeterminada")
                if is_current and row["fii_exceptional"] not in (None, ""):
                    notes.append("FII excepcional=" + str(row["fii_exceptional"]))
                if r.get("notes"):
                    notes.append("detalle: " + str(r["notes"]))
                rates[ref] = dict(
                    code=row["code"], current=is_current, tax_id=tax_id,
                    cost_item_id=item["id"], unit_code=item["default_unit_code"],
                    currency_code="PEN", unit_cost_original=cost, fx_rate_to_pen="1",
                    fx_source="not_required", tax_treatment="inclusive", tax_rate="18",
                    source_type=source_type(r["evidence"]), source_reference=ref,
                    source_date=r["consulted"].isoformat(),
                    source_document_ref=r["evidence"], source_notes="; ".join(notes),
                    valid_from=r["consulted"].isoformat(),
                    valid_until=eco.valid_until(r["consulted"], days).isoformat(),
                    status="pending_review" if is_current else "draft")
                planned += 1
        report.append({
            "codigo": row["code"], "material": row["name"], "unidad": row["unit"],
            "unidad_catalogo": unit_code(row["unit"]), "clasificacion": verdict["status"],
            "motivo": verdict["reason"], "costo_con_igv": row["cost"] if priced else eco.PENDING_PRICE,
            "precio_con_igv": price.with_igv if price else "",
            "precio_sin_igv": price.without_igv if price else "",
            "fii_aplicado": price.fii_applied if price else "",
            "vigencia": eco.validity_status(row["consulted"], row["days"], today) if priced else "",
            "registros_a_importar": planned, "no_importado_por": problem or ""})

    # Order matters: the database numbers versions in insertion order.
    ordered = sorted(rates.values(), key=lambda r: (r["cost_item_id"], r["tax_id"] or "",
                                                     r["valid_from"], r["current"], r["source_reference"]))
    used = {r["tax_id"] for r in ordered if r["tax_id"]}
    summary = {
        "materiales_excel": len(rows),
        "clasificacion": dict(Counter(c["status"] for c in classified.values())),
        "con_precio_positivo": sum(eco.valid_cost(r["cost"]) for r in rows),
        "materiales_a_importar": len({r["code"] for r in ordered}),
        "registros_a_importar": len(ordered),
        "vigentes_en_matriz": sum(r["current"] for r in ordered),
        "historicos": sum(not r["current"] for r in ordered),
        "vigentes_en_matriz_vencidos": sum(r["current"] and r["valid_until"] < today.isoformat() for r in ordered),
        "vigentes_en_matriz_por_vencer": sum(
            r["current"] and 0 <= (date.fromisoformat(r["valid_until"]) - today).days <= eco.EXPIRY_ALERT_DAYS
            for r in ordered),
        "registros_vencidos": sum(r["valid_until"] < today.isoformat() for r in ordered),
        "proveedores_con_evidencia": len(used),
        "no_importado": {k: v for k, v in skipped.items() if v},
    }
    plan = {"source_system": SOURCE_SYSTEM, "content_sha256": content_sha256,
            "suppliers": [suppliers[t] for t in sorted(used)], "rates": ordered}
    return plan, report, summary


# ---------------------------------------------------------------- database

class Rest:
    def __init__(self, url, key, token):
        self.base, self.key, self.token = url.rstrip("/") + "/rest/v1/", key, token

    def call(self, method, table, params, body=None):
        request = urllib.request.Request(
            self.base + table + "?" + urllib.parse.urlencode(params),
            data=None if body is None else json.dumps(body).encode(), method=method,
            headers={"apikey": self.key, "Authorization": "Bearer " + self.token,
                     "Content-Type": "application/json",
                     "Prefer": "return=representation,missing=default"})
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                return json.loads(response.read() or b"[]", parse_float=Decimal)
        except urllib.error.HTTPError as error:
            try:
                detail = json.loads(error.read())
                text = str(detail.get("code")) + " " + str(detail.get("message"))
            except ValueError:
                text = ""
            raise Abort("%s %s failed: HTTP %s %s" % (method, table, error.code, text)) from None

    def select(self, table, params):
        found = []
        while True:
            page = self.call("GET", table, dict(params, order="id", limit=500, offset=len(found)))
            found += page
            if len(page) < 500:
                return found


def sign_in(url, key, email):
    token = os.environ.get("ROMAX_ACCESS_TOKEN")
    if token:
        return token
    if not email:
        raise Abort("set ROMAX_ACCESS_TOKEN or pass --email")
    password = os.environ.get("ROMAX_PASSWORD") or getpass.getpass("Contraseña de One Facility: ")
    request = urllib.request.Request(
        url.rstrip("/") + "/auth/v1/token?grant_type=password",
        data=json.dumps({"email": email, "password": password}).encode(),
        headers={"apikey": key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.loads(response.read())["access_token"]
    except urllib.error.HTTPError as error:
        raise Abort("sign-in failed: HTTP %s" % error.code) from None


def state(db, org):
    scope = {"organization_id": "eq." + org, "select": "*"}
    return {"items": db.select("provider_cost_items", scope),
            "sources": db.select("provider_cost_item_sources",
                                 dict(scope, source_system="eq." + SOURCE_SYSTEM)),
            "suppliers": db.select("provider_cost_suppliers", scope),
            "rates": db.select("provider_cost_rates", scope)}


def check(plan, current):
    """Stop before any write if the database no longer matches the plan's assumptions."""
    items = {i["id"]: i for i in current["items"]}
    mapped = {s["source_code"].upper(): s for s in current["sources"]}
    for rate in plan["rates"]:
        item, source = items.get(rate["cost_item_id"]), mapped.get(rate["code"].upper())
        if not item or not item["is_active"] or item["default_unit_code"] != rate["unit_code"]:
            raise Abort("catalog item missing, inactive or with another unit: " + rate["code"])
        if not source or source["mapping_status"] != "confirmed" or source["cost_item_id"] != item["id"]:
            raise Abort("source mapping is no longer confirmed: " + rate["code"])


def live(current):
    """Planned references already stored and not reverted."""
    found = Counter(r["source_reference"] for r in current["rates"]
                    if r["status"] != "archived" and str(r["source_reference"]).startswith(PREFIX))
    return found


def others_digest(current):
    other = sorted((r for r in current["rates"] if not str(r["source_reference"]).startswith(PREFIX)),
                   key=lambda r: r["id"])
    return hashlib.sha256(json.dumps(other, sort_keys=True, default=str).encode()).hexdigest()


def pending(plan, current):
    stored = live(current)
    known = {s["tax_id"] for s in current["suppliers"]}
    return ([r for r in plan["rates"] if r["source_reference"] not in stored],
            [s for s in plan["suppliers"] if s["tax_id"] not in known])


def apply(plan, db, org, write):
    current = state(db, org)
    check(plan, current)
    rates, suppliers = pending(plan, current)
    result = {"tarifas_antes": len(current["rates"]), "proveedores_antes": len(current["suppliers"]),
              "registros_planificados": len(plan["rates"]),
              "ya_existentes_reutilizados": len(plan["rates"]) - len(rates),
              "registros_por_insertar": len(rates), "proveedores_por_crear": len(suppliers)}
    if not write:
        return result
    before = others_digest(current)
    if suppliers:
        db.call("POST", "provider_cost_suppliers", {},
                [dict(s, organization_id=org, notes=SUPPLIER_NOTE) for s in suppliers])
    all_suppliers = db.select("provider_cost_suppliers", {"organization_id": "eq." + org, "select": "*"})
    ids = {s["tax_id"]: s["id"] for s in all_suppliers}
    wanted = {r["tax_id"] for r in rates}
    for supplier in all_suppliers:
        if supplier["tax_id"] in wanted and not supplier["is_active"] and supplier["notes"] == SUPPLIER_NOTE:
            db.call("PATCH", "provider_cost_suppliers", {"id": "eq." + supplier["id"]}, {"is_active": True})
    if rates:
        # One statement: all rows are stored or none is.
        body = []
        for rate in rates:
            row = {k: v for k, v in rate.items() if k not in ("code", "current", "tax_id")}
            row.update(organization_id=org, supplier_id=ids[rate["tax_id"]] if rate["tax_id"] else None)
            body.append(row)
        db.call("POST", "provider_cost_rates", {}, body)
    after = state(db, org)
    result.update(tarifas_despues=len(after["rates"]), proveedores_despues=len(after["suppliers"]),
                  otras_tarifas_sin_cambios=others_digest(after) == before)
    return result


def verify(plan, db, org):
    current = state(db, org)
    check(plan, current)
    supplier_tax = {s["id"]: s["tax_id"] for s in current["suppliers"]}
    stored = {}
    for r in current["rates"]:
        if r["status"] != "archived" and str(r["source_reference"]).startswith(PREFIX):
            stored.setdefault(r["source_reference"], []).append(r)
    wrong = Counter()
    for rate in plan["rates"]:
        found = stored.get(rate["source_reference"], [])
        if len(found) != 1:
            wrong["ausente" if not found else "duplicado"] += 1
            continue
        row = found[0]
        if Decimal(str(row["unit_cost_original"])) != Decimal(rate["unit_cost_original"]):
            wrong["importe"] += 1
        if supplier_tax.get(row["supplier_id"]) != rate["tax_id"]:
            wrong["proveedor"] += 1
        for field in ("cost_item_id", "unit_code", "currency_code", "tax_treatment",
                      "valid_from", "valid_until", "source_date", "source_document_ref"):
            if row[field] != rate[field]:
                wrong[field] += 1
        if row["status"] == "approved":
            wrong["aprobado_sin_revision"] += row["reviewed_by"] is None
        elif row["status"] not in OPEN_STATES + ("rejected",):
            wrong["estado"] += 1
    return {"verificados": len(plan["rates"]), "discrepancias": dict(+wrong),
            "estados": dict(Counter(r["status"] for rows in stored.values() for r in rows)),
            "tarifas_totales": len(current["rates"]),
            "otras_tarifas_digest": others_digest(current)}


def rollback(plan, db, org, write):
    current = state(db, org)
    refs = {r["source_reference"] for r in plan["rates"]}
    mine = [r for r in current["rates"] if r["source_reference"] in refs]
    open_rows = [r["id"] for r in mine if r["status"] in OPEN_STATES]
    result = {"por_archivar": len(open_rows),
              "revisadas_que_no_se_tocan": sum(r["status"] in ("approved", "rejected") for r in mine)}
    if not write:
        return result
    before = others_digest(current)
    for start in range(0, len(open_rows), 100):
        db.call("PATCH", "provider_cost_rates",
                {"organization_id": "eq." + org, "status": "in.(%s)" % ",".join(OPEN_STATES),
                 "id": "in.(%s)" % ",".join(open_rows[start:start + 100])}, {"status": "archived"})
    after = state(db, org)
    in_use = {r["supplier_id"] for r in after["rates"] if r["status"] != "archived"}
    disabled = 0
    for supplier in after["suppliers"]:
        if supplier["notes"] == SUPPLIER_NOTE and supplier["is_active"] and supplier["id"] not in in_use:
            db.call("PATCH", "provider_cost_suppliers", {"id": "eq." + supplier["id"]}, {"is_active": False})
            disabled += 1
    result.update(proveedores_desactivados=disabled,
                  otras_tarifas_sin_cambios=others_digest(after) == before)
    return result


# ---------------------------------------------------------------- command line

def outside_repository(folder):
    folder = Path(folder).resolve()
    if any((p / ".git").exists() for p in (folder, *folder.parents)):
        raise Abort("private output must be outside any git repository")
    return folder


def write_private(folder, plan, report, summary):
    folder = outside_repository(folder)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "plan.json").write_text(json.dumps(plan, ensure_ascii=False, indent=1), encoding="utf-8")
    (folder / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")
    with open(folder / "report.csv", "w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(report[0]))
        writer.writeheader()
        for line in report:
            # Neutralise spreadsheet formulas coming from free text.
            writer.writerow({k: "'" + v if isinstance(v, str) and v[:1] in "=+-@" else v
                             for k, v in line.items()})


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=("plan", "dry-run", "apply", "verify", "rollback"))
    parser.add_argument("--plan", type=Path, help="plan.json")
    parser.add_argument("--workbook", type=Path)
    parser.add_argument("--catalog", type=Path, help="JSON with 'sources' and 'items'")
    parser.add_argument("--out", type=Path, help="private output folder for 'plan'")
    parser.add_argument("--organization")
    parser.add_argument("--url", default=os.environ.get("SUPABASE_URL"))
    parser.add_argument("--key", default=os.environ.get("SUPABASE_PUBLISHABLE_KEY"), help="publishable key")
    parser.add_argument("--email")
    parser.add_argument("--confirm", action="store_true")
    args = parser.parse_args(argv)
    try:
        if args.command == "plan":
            if not (args.workbook and args.catalog and args.out):
                raise Abort("plan needs --workbook, --catalog and --out")
            rows, records = read_workbook(args.workbook)
            plan, report, summary = build_plan(
                rows, records, json.loads(args.catalog.read_text(encoding="utf-8")),
                hashlib.sha256(args.workbook.read_bytes()).hexdigest(), date.today())
            write_private(args.out, plan, report, summary)
            result = summary
        else:
            if not (args.plan and args.organization and args.url and args.key):
                raise Abort("needs --plan, --organization, --url and --key")
            plan = json.loads(args.plan.read_text(encoding="utf-8"))
            db = Rest(args.url, args.key, sign_in(args.url, args.key, args.email))
            write = args.command in ("apply", "rollback") and args.confirm
            if args.command == "verify":
                result = verify(plan, db, args.organization)
            elif args.command == "rollback":
                result = rollback(plan, db, args.organization, write)
            else:
                result = apply(plan, db, args.organization, write)
            if args.command in ("apply", "rollback") and not write:
                result["simulacion"] = "no se escribió nada; repita con --confirm"
        print(json.dumps(result, ensure_ascii=False, indent=1))
        return 1 if result.get("discrepancias") or result.get("otras_tarifas_sin_cambios") is False else 0
    except Abort as error:
        print("NO_GO: " + str(error), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
