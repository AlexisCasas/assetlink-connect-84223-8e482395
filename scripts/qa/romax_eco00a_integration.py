"""End-to-end check against a DISPOSABLE local Supabase. Invented data only.

Env: SUPABASE_URL, ANON_KEY, SERVICE_ROLE_KEY, DB_URL (from `supabase status -o env`).
"""
import json
import os
import secrets
import subprocess
import sys
import urllib.request
from datetime import date

import romax_eco00a_import as imp

URL, ANON, SERVICE, DB_URL = (os.environ[k] for k in ("SUPABASE_URL", "ANON_KEY", "SERVICE_ROLE_KEY", "DB_URL"))
if not URL.startswith(("http://127.0.0.1", "http://localhost")):
    sys.exit("NO_GO: only a local database is allowed")

ORG, OTHER = "ec000000-0000-0000-0000-00000000000a", "ec000000-0000-0000-0000-00000000000b"
PASSWORD = secrets.token_urlsafe(24)


def user(email):
    request = urllib.request.Request(
        URL + "/auth/v1/admin/users",
        data=json.dumps({"email": email, "password": PASSWORD, "email_confirm": True}).encode(),
        headers={"apikey": SERVICE, "Authorization": "Bearer " + SERVICE, "Content-Type": "application/json"})
    with urllib.request.urlopen(request) as response:
        return json.loads(response.read())["id"]


def sql(text):
    done = subprocess.run(["psql", DB_URL, "-v", "ON_ERROR_STOP=1", "-qAt"], input=text,
                          text=True, capture_output=True)
    if done.returncode:
        sys.exit(done.stderr)
    return done.stdout.strip()


def client(email):
    os.environ["ROMAX_PASSWORD"] = PASSWORD
    return imp.Rest(URL, ANON, imp.sign_in(URL, ANON, email))


def expect(condition, label):
    if not condition:
        sys.exit("FAIL: " + label)
    print("PASS: " + label)


def main():
    loader, checker, viewer, outsider = (user(n + "@eco00a.test") for n in
                                         ("loader", "checker", "viewer", "outsider"))
    items = ["ec100000-0000-0000-0000-00000000000%d" % n for n in (1, 2)]
    sql(f"""
    INSERT INTO public.organizations(id,name,organization_type) VALUES
     ('{ORG}','ECO00A synthetic','provider_company'),('{OTHER}','ECO00A other','provider_company');
    INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES
     ('{ORG}','{loader}','owner',true),('{ORG}','{checker}','manager',true),
     ('{ORG}','{viewer}','viewer',true),('{OTHER}','{outsider}','owner',true);
    SELECT set_config('request.jwt.claim.sub','{loader}',false);
    INSERT INTO public.provider_pricing_access_grants(organization_id,user_id,capability,granted_by) VALUES
     ('{ORG}','{loader}','market_cost.manage','{loader}'),('{ORG}','{checker}','market_cost.manage','{loader}'),
     ('{ORG}','{checker}','market_cost.validate','{loader}');
    INSERT INTO public.provider_cost_items(id,organization_id,code,name,category_code,default_unit_code,created_by)
     SELECT x.id::uuid,'{ORG}',x.code,x.name,(SELECT code FROM public.provider_cost_categories LIMIT 1),x.unit,'{loader}'
     FROM (VALUES ('{items[0]}','SYN-1','Pieza ficticia','UND'),('{items[1]}','SYN-2','Cable ficticio','M')) x(id,code,name,unit);
    INSERT INTO public.provider_catalog_import_batches(id,organization_id,source_system,content_sha256,status,expected_rows,created_by)
     VALUES ('ec200000-0000-0000-0000-000000000001','{ORG}','{imp.SOURCE_SYSTEM}',repeat('a',64),'imported',2,'{loader}');
    INSERT INTO public.provider_cost_item_sources(organization_id,batch_id,cost_item_id,source_system,source_code,source_name,source_unit,mapping_status,created_by)
     VALUES ('{ORG}','ec200000-0000-0000-0000-000000000001','{items[0]}','{imp.SOURCE_SYSTEM}','SYN-1','Pieza ficticia','UND','confirmed','{loader}'),
            ('{ORG}','ec200000-0000-0000-0000-000000000001','{items[1]}','{imp.SOURCE_SYSTEM}','SYN-2','Cable ficticio','ML','confirmed','{loader}');
    INSERT INTO public.provider_cost_rates(organization_id,cost_item_id,unit_code,currency_code,unit_cost_original,
      fx_rate_to_pen,fx_source,tax_treatment,source_type,valid_from,status,created_by)
     VALUES ('{ORG}','{items[0]}','UND','PEN',7,1,'not_required','inclusive','manual','2029-01-01','pending_review','{loader}');
    SELECT set_config('request.jwt.claim.sub','{checker}',false);
    UPDATE public.provider_cost_rates SET status='approved' WHERE organization_id='{ORG}';
    """)

    def row(code, name, unit, cost):
        return dict(code=code, name=name, unit=unit, specification=None, brand=None, cost=cost,
                    supplier="PROVEEDOR INVENTADO | RUC 20000000001", consulted=date(2030, 3, 1), days=120,
                    fii_exceptional=None, with_igv=None, without_igv=None, state="Pendiente")

    records = [dict(record="H%d" % i, code="SYN-1", consulted=when, cost=cost, days=120, notes=None,
                    supplier="PROVEEDOR INVENTADO | RUC 20000000001", evidence="z | ENERO/FACTURAS/F1.pdf")
               for i, (when, cost) in enumerate(((date(2030, 1, 1), 10), (date(2030, 2, 1), 11),
                                                 (date(2030, 3, 1), 12.345678)))]
    db = client("loader@eco00a.test")
    current = imp.state(db, ORG)
    plan = imp.build_plan([row("SYN-1", "Pieza ficticia", "UND", 12.345678),
                           row("SYN-2", "Cable ficticio", "ML", 3.5)], records,
                          current, "0" * 64, date(2030, 4, 1))[0]
    expect(len(plan["rates"]) == 4, "plan has four versions")

    approved = "SELECT md5(to_jsonb(r)::text) FROM public.provider_cost_rates r WHERE status='approved'"
    approved_before = sql(approved)
    total = "SELECT count(*) FROM public.provider_cost_rates"

    dry = imp.apply(plan, db, ORG, False)
    expect(dry["registros_por_insertar"] == 4 and sql(total) == "1", "dry run writes nothing")

    for email, label in (("viewer@eco00a.test", "member without capability"),
                         ("outsider@eco00a.test", "other organization")):
        try:
            imp.apply(plan, client(email), ORG, True)
            expect(False, label + " is refused")
        except imp.Abort:
            expect(sql(total) == "1", label + " is refused and writes nothing")

    done = imp.apply(plan, db, ORG, True)
    expect(done["tarifas_despues"] == 5 and done["otras_tarifas_sin_cambios"], "apply stores four rows")
    checked = imp.verify(plan, db, ORG)
    expect(not checked["discrepancias"], "stored amounts and metadata match the plan")
    expect(checked["estados"] == {"draft": 2, "pending_review": 2}, "nothing is approved")
    expect(sql(f"SELECT string_agg(version_number::text||':'||unit_cost_original::text, ',' ORDER BY version_number) "
               f"FROM public.provider_cost_rates WHERE cost_item_id='{items[0]}' AND supplier_id IS NOT NULL")
           == "1:10.000000,2:11.000000,3:12.345678", "versions follow dates and keep six decimals")

    again = imp.apply(plan, db, ORG, True)
    expect(again["registros_por_insertar"] == 0 and sql(total) == "5", "second apply is idempotent")

    undone = imp.rollback(plan, db, ORG, True)
    expect(undone["por_archivar"] == 4 and undone["proveedores_desactivados"] == 1
           and undone["otras_tarifas_sin_cambios"], "rollback archives only this import")
    expect(sql(total) == "5", "rollback deletes nothing")
    imp.apply(plan, db, ORG, True)
    expect(not imp.verify(plan, db, ORG)["discrepancias"] and sql(total) == "9", "import can be redone")
    expect(sql(approved) == approved_before, "approved rate is byte for byte unchanged")
    expect(sql(f"SELECT count(*) FROM public.provider_cost_rates WHERE organization_id='{OTHER}'") == "0",
           "other organization stays empty")


if __name__ == "__main__":
    main()
