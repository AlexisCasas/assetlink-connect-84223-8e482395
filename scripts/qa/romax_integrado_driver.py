"""Operator and checks of the integrated rehearsal, over the HTTP API only (no SQL access, no psql).

Synthetic files only. The three services (scanner, reader dispatcher, launcher) do the scanning and the reading; this
script prepares the fictitious world, asks for readings the way the application does (a signed-in owner), waits, then
does the person's side with the application's own functions: review, analysis, price decisions and a SIMULATED quotation.

    claves [--online]  check that operador.env holds real keys of the test project (no value printed)
    preparar         create the five accounts, upload three fictitious files, write provision SQL and the hash list
    base             check the accounts and the test mark (after the project owner ran the provision SQL)
    autorizar L      write the SQL that opens ONE reading window for document L (xlsx_a, txt_a)
    solicitar L [--expect refused]
    esperar L        wait for the reading to end
    estado L         print the reading's state
    revisar L        review the proposals (accept, correct, reject; one stays pending)
    analizar         save the analysis; refusals of every forged or unreviewed origin
    cotizar          decide manual prices and save the quotation as a SIMULATION
    aislamiento      company B sees and does nothing of company A
    limpiar          delete the five accounts (needs the project owner for the rest: limpieza.sql)

It refuses to run against anything but a test project (or a loopback stack for the rehearsal). No secret is printed.
"""
import argparse
import hashlib
import json
import os
import pathlib
import sys
import time
import urllib.error
import urllib.request
import uuid

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent / "workers" / "romax-extraction"))
sys.path.insert(0, str(HERE))
import integrado_setup as setup  # noqa: E402
import romax_rehearsal_files  # noqa: E402
import service_config  # noqa: E402

BUCKET = "romax-request-attachments"
TXT = "text/plain"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DONE = {"succeeded", "partial", "failed", "cancelled", "expired"}


class Check(Exception):
    pass


def expect(condition, message):
    if not condition:
        raise Check(message)


class Api:
    def __init__(self, url, anon, service):
        self.url, self.anon, self.service = url, anon, service

    def http(self, method, path, key, token=None, body=None, content="application/json", extra=None):
        headers = {"apikey": key, "Authorization": "Bearer " + (token or key), "Content-Type": content}
        headers.update(extra or {})
        request = urllib.request.Request(self.url + path, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as exc:
            return exc.code, exc.read()

    def rpc(self, name, args, token):
        status, raw = self.http("POST", "/rest/v1/rpc/" + name, self.anon, token, json.dumps(args).encode())
        return status, (json.loads(raw) if raw else None)

    def get(self, path, token):
        status, raw = self.http("GET", "/rest/v1/" + path, self.anon, token)
        return status, (json.loads(raw) if raw else None)

    def sign_in(self, who):
        status, raw = self.http("POST", "/auth/v1/token?grant_type=password", self.anon,
                                body=json.dumps({"email": who["email"], "password": who["password"]}).encode())
        expect(status == 200, "sign-in refused (%s)" % status)
        return json.loads(raw)["access_token"]


class Session:
    def __init__(self, state, operator):
        self.state = pathlib.Path(state)
        env = setup.parse(pathlib.Path(operator).read_text(encoding="utf-8"))
        self.ref = env["OPERADOR_REF"]
        url, anon, service = env["OPERADOR_API_URL"], env["OPERADOR_ANON_KEY"], env["OPERADOR_SERVICE_KEY"]
        if self.ref in service_config.PRODUCTION_REFS or any(p in url for p in service_config.PRODUCTION_REFS):
            raise SystemExit("refused: production")
        if self.ref == "local":
            expect(url.startswith("http://127.0.0.1:"), "a local rehearsal uses a loopback API")
        else:
            expect(url == "https://%s.supabase.co" % self.ref, "the API is not the declared test project")
        setup.check_operator_keys(env, self.ref)
        self.api = Api(url, anon, service)
        self.ids = self.load("identidades.json")
        self._tokens = {}

    def load(self, name):
        path = self.state / name
        return json.loads(path.read_text()) if path.exists() else None

    def save(self, name, data):
        setup.write_private(self.state / name, json.dumps(data, indent=1))

    def token(self, label):
        if label not in self._tokens:
            self._tokens[label] = self.api.sign_in(self.ids[label])
        return self._tokens[label]


def files():
    made = romax_rehearsal_files.files()
    text_b = "Objeto: Servicio ficticio de la otra empresa\nAlcance: Revision sintetica B\n".encode()
    return {"xlsx_a": ("a", made[romax_rehearsal_files.XLSX_NAME], XLSX),
            "txt_a": ("a", made[romax_rehearsal_files.TXT_NAME], TXT), "txt_b": ("b", text_b, TXT)}


def claves(s, args):
    """The keys have the right shape and role (checked in Session). With --online, two read-only calls prove the project accepts them."""
    if args.online:
        status, _ = s.api.http("GET", "/auth/v1/settings", s.api.anon)
        expect(status == 200, "the project refuses the anon key (HTTP %s)" % status)
        status, _ = s.api.http("GET", "/auth/v1/admin/users?page=1&per_page=1", s.api.service)
        expect(status == 200, "the project refuses the service key (HTTP %s)" % status)
    print("PASS claves: anon y service_role son claves reales del proyecto %s%s" % (s.ref, " y el proyecto las acepta" if args.online else " (comprobacion local)"))


def preparar(s, args):
    expect(s.load("world.json") is None, "already prepared: remove the state folder or run limpiar first")
    admin = "/auth/v1/admin/users"
    people = {}
    for label in ("scanner", "worker", "reader", "owner_a", "owner_b"):
        body = {"email": s.ids[label]["email"], "password": s.ids[label]["password"], "email_confirm": True}
        if "role" in s.ids[label]:
            body["role"] = s.ids[label]["role"]
        status, raw = s.api.http("POST", admin, s.api.service, body=json.dumps(body).encode())
        expect(status == 200, "could not create the %s account (%s)" % (label, status))
        people[label] = json.loads(raw)["id"]
    data = files()
    world = setup.new_world({"owner_a": people["owner_a"], "owner_b": people["owner_b"]},
                            {k: (org, hashlib.sha256(b).hexdigest(), len(b), mime) for k, (org, b, mime) in data.items()})
    for label, (_, blob, _) in data.items():
        status, raw = s.api.http("POST", "/storage/v1/object/%s/%s" % (BUCKET, setup.object_path(world, label)), s.api.service,
                                 body=blob, content="application/octet-stream", extra={"x-upsert": "true"})
        expect(status == 200, "upload of %s refused (%s)" % (label, status))
    world["accounts"] = people
    s.save("world.json", world)
    setup.write_private(s.state / "provision.sql", setup.provision_sql(world, s.ids["signing_key"], s.ref))
    hashes = "".join(world["docs"][k]["hash"] + "\n" for k in ("xlsx_a", "txt_a"))
    setup.write_private(pathlib.Path(args.hashes_file), hashes, 0o644)
    print("PASS prepared: 5 accounts, 3 fictitious files uploaded, provision.sql written (mode 600), hash list holds 2 hashes")


def base(s, args):
    world = s.load("world.json")
    for label in ("scanner", "worker", "reader", "owner_a", "owner_b"):
        s.token(label)
    for label in ("scanner", "worker"):
        status, body = s.api.rpc("romax_runtime_marker", {}, s.token(label))
        expect(status == 200 and body == s.ref, "the database does not carry the test mark of %s" % s.ref)
    status, jobs = s.api.rpc("romax_extract_read_jobs", {"p_org": world["orgs"]["a"]["org"], "p_op": world["orgs"]["a"]["op"],
                                                          "p_offset": 0, "p_limit": 50}, s.token("owner_a"))
    expect(status == 200 and jobs == [], "company A should start with no readings: %s" % status)
    print("PASS base: five accounts sign in, both services see the test mark, company A has no readings")


def autorizar(s, args):
    world = s.load("world.json")
    path = s.state / ("autorizar-%s.sql" % args.label)
    setup.write_private(path, setup.authorization_sql(world, args.label))
    print("PASS written %s (mode 600): the project owner runs it in the SQL editor of the TEST project" % path)


def request(s, label):
    world = s.load("world.json")
    d = world["docs"][label]
    o = world["orgs"][d["org"]]
    return s.api.rpc("romax_extract_request_read", {"p_org": o["org"], "p_op": o["op"], "p_doc": d["doc"],
                                                     "p_request": str(uuid.uuid4()), "p_ack": True, "p_retry": False},
                     s.token("owner_" + d["org"]))


def solicitar(s, args):
    status, body = request(s, args.label)
    jobs = s.load("jobs.json") or {}
    if args.expect == "refused":
        expect(status >= 400, "the reading was accepted but must be refused: %s" % json.dumps(body)[:200])
        print("PASS %s: reading refused as expected (%s)" % (args.label, (body or {}).get("message", status) if isinstance(body, dict) else status))
        return
    expect(status == 200 and body.get("job_id"), "the request was refused: %s %s" % (status, json.dumps(body)[:200]))
    jobs[args.label] = body["job_id"]
    s.save("jobs.json", jobs)
    print("PASS %s: reading queued (job %s)" % (args.label, body["job_id"]))


def job_of(s, label):
    world = s.load("world.json")
    d = world["docs"][label]
    o = world["orgs"][d["org"]]
    status, jobs = s.api.rpc("romax_extract_read_jobs", {"p_org": o["org"], "p_op": o["op"], "p_offset": 0, "p_limit": 50},
                             s.token("owner_" + d["org"]))
    expect(status == 200, "cannot list readings (%s)" % status)
    wanted = (s.load("jobs.json") or {}).get(label)
    return next((j for j in jobs if j["job_id"] == wanted), None)


def estado(s, args):
    job = job_of(s, args.label)
    print("%s %s" % (args.label, job["status"] if job else "sin-trabajo"))


def esperar(s, args):
    start = time.time()
    while True:
        job = job_of(s, args.label)
        if job and job["status"] in DONE:
            break
        expect(time.time() - start < args.timeout, "the reading did not finish in %d s (last state: %s)" %
               (args.timeout, job and job["status"]))
        time.sleep(args.poll)
    expect(job["status"] in ("succeeded", "partial"), "the reading ended as %s" % job["status"])
    print("PASS %s: reading %s in %.0f s" % (args.label, job["status"], time.time() - start))


def revisar(s, args):
    world = s.load("world.json")
    d = world["docs"][args.label]
    o = world["orgs"][d["org"]]
    token = s.token("owner_" + d["org"])
    job = job_of(s, args.label)
    scope = {"p_org": o["org"], "p_op": o["op"]}
    status, found = s.api.rpc("romax_extract_read_candidates", dict(scope, p_run=job["run_id"], p_after=0, p_limit=50), token)
    expect(status == 200 and len(found) >= 4, "fewer than four proposals: %s" % status)
    expect(all(c["decision"] == "pending" for c in found), "nothing is reviewed until a person does it")
    ordinals = [c["ordinal"] for c in found[:4]]
    for ordinal, decision, correction, reason in ((ordinals[0], "accepted", None, None),
                                                   (ordinals[1], "corrected", {"description": "Descripcion corregida por una persona"}, "Correccion ficticia"),
                                                   (ordinals[2], "rejected", None, "Rechazo ficticio")):
        status, body = s.api.rpc("romax_extract_review_human", dict(
            scope, p_doc=d["doc"], p_generation=job["generation"], p_run=job["run_id"], p_candidate=ordinal, p_expected=0,
            p_request=str(uuid.uuid4()), p_decision=decision, p_correction=correction, p_reason=reason,
            p_partial_ack=job["status"] == "partial"), token)
        expect(status == 200, "review refused: %s %s" % (status, json.dumps(body)[:200]))
    s.save("review.json", {"label": args.label, "run": job["run_id"], "ordinals": ordinals, "doc": d["doc"]})
    print("PASS %s: %d proposals; 1 accepted, 1 corrected, 1 rejected, 1 left pending" % (args.label, len(found)))


def origin(review, ordinal, decision="accepted"):
    return {"type": "document_proposal", "attachment_id": review["doc"], "run_id": review["run"], "candidate": ordinal,
            "revision": 1, "decision": decision, "filename": "ensayo-ficticio-metrado.xlsx",
            "location": {"sheet": "Metrado", "sheet_index": 1, "cells": "A2:F2"}}


def item(description, ref=None, quantity=None, unit=None):
    return {"item_type": "other", "description": description, "quantity": quantity, "unit_code": unit,
            "technical_specification": None, "suggested_cost_item_id": None, "source_reference": ref}


def save_analysis(s, who, op, items, sources=None):
    args = {"p_opportunity_id": op, "p_requested_service": "Servicio ficticio escrito a mano",
            "p_scope_of_work": "Alcance ficticio escrito a mano", "p_missing_information": [], "p_technical_considerations": [],
            "p_risks": [], "p_items": items}
    name = "romax_save_opportunity_analysis_v3"
    if sources is not None:
        name, args["p_document_sources"] = "romax_save_opportunity_analysis_v4", sources
    return s.api.rpc(name, args, s.token(who))


def analizar(s, args):
    world, review = s.load("world.json"), s.load("review.json")
    op_a = world["orgs"]["a"]["op"]
    first, second, third, fourth = review["ordinals"]
    written = item("Partida ficticia escrita a mano", None, 7, "und")
    for label, ref in (("pending", origin(review, fourth)), ("rejected", origin(review, third)), ("invented", origin(review, 499))):
        status, body = save_analysis(s, "owner_a", op_a, [written, item(label, ref, 1, "und")])
        expect(status == 400 and "Document origin not reviewed" in json.dumps(body), "%s origin was not refused: %s" % (label, status))
    status, body = save_analysis(s, "owner_b", world["orgs"]["b"]["op"], [item("Prestada", origin(review, first), 1, "und")])
    expect(status >= 400, "company B borrowed an origin of company A")
    status, body = save_analysis(s, "owner_b", op_a, [item("Ajena", None, 1, "und")])
    expect(status >= 400, "company B saved into company A's analysis")
    items = [written, item("Partida aceptada ficticia", origin(review, first), 12.5, "m2"),
             item("Partida corregida ficticia", origin(review, second, "corrected"), 3, "und")]
    status, body = save_analysis(s, "owner_a", op_a, items)
    expect(status == 200 and body[0]["version_number"] == 1 and body[0]["created_new"], "analysis not saved: %s" % status)
    status, body = save_analysis(s, "owner_a", op_a, items)
    expect(status == 200 and not body[0]["created_new"], "the same save must be a no-op")
    status, rows = s.api.get("romax_opportunity_analysis_items?select=id,description,quantity,source_reference&organization_id=eq."
                             + world["orgs"]["a"]["org"], s.token("owner_a"))
    expect(status == 200 and len(rows) == 3, "unexpected analysis items")
    expect(sum(1 for r in rows if (r["source_reference"] or {}).get("type") == "document_proposal") == 2, "document origins lost")
    print("PASS analysis: unreviewed, rejected, invented and foreign origins refused; saved once with 2 document origins; repeat is a no-op")


def cotizar(s, args):
    world = s.load("world.json")
    org, op = world["orgs"]["a"]["org"], world["orgs"]["a"]["op"]
    token = s.token("owner_a")
    status, rows = s.api.get("romax_opportunity_analysis_items?select=id&organization_id=eq." + org, token)
    expect(status == 200 and rows, "no analysis items")
    for row in rows:
        status, body = s.api.rpc("romax_decide_item_price", {"p_item_id": row["id"], "p_kind": "manual", "p_rate_id": None,
                                                              "p_manual_price": "100.00", "p_reason": "Precio ficticio de ensayo"}, token)
        expect(status == 200, "price decision refused: %s %s" % (status, json.dumps(body)[:200]))
    status, body = s.api.rpc("romax_save_quote_draft_v2", {"p_opportunity_id": op, "p_expected_version": 0, "p_simulation": True}, token)
    expect(status == 200 and body[0]["created_new"], "quotation not saved: %s %s" % (status, json.dumps(body)[:200]))
    status, quotes = s.api.get("romax_opportunity_quote_versions?select=quote_status,is_simulation,total&organization_id=eq." + org, token)
    expect(status == 200 and len(quotes) == 1 and quotes[0]["is_simulation"] and quotes[0]["quote_status"] == "draft",
           "the quotation must be one simulated draft")
    print("PASS quotation: %d manual price decisions, one SIMULATED draft, nothing sent" % len(rows))


def aislamiento(s, args):
    world = s.load("world.json")
    a, b = world["orgs"]["a"], world["orgs"]["b"]
    for table in ("romax_opportunity_analyses", "romax_opportunity_analysis_items", "romax_opportunity_quote_versions",
                  "romax_opportunity_attachments"):
        status, rows = s.api.get("%s?select=id&organization_id=eq.%s" % (table, a["org"]), s.token("owner_b"))
        expect(status == 200 and rows == [], "company B sees %s of company A" % table)
    status, body = s.api.rpc("romax_extract_read_jobs", {"p_org": a["org"], "p_op": a["op"], "p_offset": 0, "p_limit": 50}, s.token("owner_b"))
    expect(status >= 400 or body == [], "company B lists readings of company A")
    d = world["docs"]["xlsx_a"]
    status, body = s.api.rpc("romax_extract_request_read", {"p_org": a["org"], "p_op": a["op"], "p_doc": d["doc"],
                                                            "p_request": str(uuid.uuid4()), "p_ack": True, "p_retry": False}, s.token("owner_b"))
    expect(status >= 400, "company B asked for a reading of company A's document")
    for label in ("scanner", "worker", "reader"):
        status, _ = s.api.get("romax_opportunity_analyses?select=id", s.token(label))
        expect(status >= 400 or _ == [], "the %s account reads company data" % label)
    print("PASS isolation: company B and the three service accounts see and do nothing of company A")


def limpiar(s, args):
    world = s.load("world.json")
    for label, user in ((world or {}).get("accounts") or {}).items():
        status, _ = s.api.http("DELETE", "/auth/v1/admin/users/" + user, s.api.service)
        print("account %s: %s" % (label, "deleted" if status in (200, 204) else "status %s" % status))
    print("Remaining in the TEST project: migrations, fictitious companies and documents. They are removed with the project.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--state", default="/var/lib/romax-install/integrado")
    parser.add_argument("--operator", default="/etc/romax/operador.env")
    parser.add_argument("--hashes-file", default="/etc/romax/allowed-hashes.txt")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("claves").add_argument("--online", action="store_true")
    for name in ("preparar", "base", "analizar", "cotizar", "aislamiento", "limpiar"):
        sub.add_parser(name)
    for name in ("autorizar", "solicitar", "esperar", "revisar", "estado"):
        p = sub.add_parser(name)
        p.add_argument("label", choices=("xlsx_a", "txt_a", "txt_b"))
        if name == "solicitar":
            p.add_argument("--expect", choices=("queued", "refused"), default="queued")
        if name == "esperar":
            p.add_argument("--timeout", type=int, default=900)
            p.add_argument("--poll", type=int, default=10)
    args = parser.parse_args()
    try:
        session = Session(args.state, args.operator)
        globals()[args.cmd](session, args)
    except (Check, setup.SetupError, service_config.ConfigError) as exc:
        sys.exit("FAIL %s: %s" % (args.cmd, exc))


if __name__ == "__main__":
    main()
