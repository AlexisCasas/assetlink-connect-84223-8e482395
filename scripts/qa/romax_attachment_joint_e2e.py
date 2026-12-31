"""Joint test: disposable database and Storage, real ClamAV, isolated reader containers.

Nothing on that path is replaced: files live in the local Storage service, the
verdict comes from a running clamd and every read happens inside a container.
Synthetic files only. Each case ends by checking what the database stored.

The queue signs in with the local service key, the issuer with its own database
login and the person who asks for a reading with a real Auth session.
"""
import datetime as dt
import functools
import hashlib
import json
import os
import secrets
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "workers", "romax-extraction"))
import broker
import pdf_fixtures
import text_fixtures
import xlsx_fixtures
from attachment_pipeline import Refused, process
from broker import BUCKET, Scope
from clamav_guard import ScanFailure, scan as clamav_scan
from secure_pipeline import DOCX, PDF, TXT, XLSX, container_runner

API, ANON, SERVICE = os.environ["API_URL"], os.environ["ANON_KEY"], os.environ["SERVICE_ROLE_KEY"]
DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
if not API.startswith("http://127.0.0.1:") or os.path.exists("supabase/.temp/project-ref"):
    sys.exit("only a disposable local stack is allowed")

SOCKET = os.environ["ROMAX_CLAMD_SOCKET"]
CLAMD_UID = int(os.environ["ROMAX_CLAMD_UID"])
IMAGES = {mime: os.environ["ROMAX_QA_%s_IMAGE_ID" % kind]
          for mime, kind in ((TXT, "TXT"), (DOCX, "DOCX"), (PDF, "PDF"), (XLSX, "XLSX"))}
ISSUER_PASSWORD = secrets.token_hex(24)
ISSUER_DB = "postgresql://romax_qa_issuer:%s@127.0.0.1:54322/postgres" % ISSUER_PASSWORD
EICAR = b"X5O!P%@AP[4" + b"\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
real_scan = functools.partial(clamav_scan, socket_path=SOCKET, service_uid=CLAMD_UID)
reads = []


# --- database, API and Storage -------------------------------------------------

def psql(sql, ok=True, db=DB, **variables):
    args = ["psql", db, "-qAt", "-v", "ON_ERROR_STOP=1"]
    for key, value in variables.items():
        args += ["-v", "%s=%s" % (key, value)]
    done = subprocess.run(args, input=sql, capture_output=True, text=True, timeout=60)
    if (done.returncode == 0) is not ok:
        raise AssertionError("unexpected database result: %s %s" % (done.stdout, done.stderr))
    return done.stdout.strip() if ok else done.stderr


def http(method, path, key, token=None, body=None, content="application/json", extra=None):
    headers = {"apikey": key, "Authorization": "Bearer " + (token or key), "Content-Type": content}
    headers.update(extra or {})
    request = urllib.request.Request(API + path, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()


def rpc(name, args, key, token=None):
    status, raw = http("POST", "/rest/v1/rpc/" + name, key, token, json.dumps(args).encode())
    return status, json.loads(raw) if raw else None


def refusal(message):
    for text, code in (("Source blocked by antivirus", "infected"), ("Current scan receipt required", "receipt"),
                       ("permission denied", "permission")):
        if text in message:
            return Refused(code)
    return Refused("source")


def refused(status, body, message):
    assert status >= 400 and message in json.dumps(body), (status, body, message)


class Storage:
    """The local Storage service, read with the worker's key."""

    def put(self, path, data):
        status, raw = http("POST", "/storage/v1/object/%s/%s" % (BUCKET, path), SERVICE, body=data,
                           content="application/octet-stream", extra={"x-upsert": "true"})
        assert status == 200, (status, raw)

    def chunks(self, bucket, path, deadline):
        status, raw = http("GET", "/storage/v1/object/%s/%s" % (bucket, path), SERVICE)
        assert status == 200, status
        yield raw


class Queue:
    """service_role only, through the API."""

    def _call(self, name, args):
        status, body = rpc(name, args, SERVICE)
        if status >= 400:
            raise refusal(json.dumps(body))
        return body

    def claim(self, s):
        return self._call("romax_extract_claim", {"p_org": s.org, "p_op": s.opportunity, "p_job": s.job})

    def check(self, s, lease):
        return self._call("romax_scan_check", {"p_org": s.org, "p_op": s.opportunity, "p_job": s.job, "p_lease": lease})

    def finish(self, s, lease, digest, result):
        return self._call("romax_extract_finish", {
            "p_org": s.org, "p_op": s.opportunity, "p_job": s.job, "p_lease": lease, "p_source_hash": digest,
            "p_status": result["status"], "p_reason": result["reason"],
            "p_evidence": result["evidence"], "p_candidates": result["candidates"]})


class Issuer:
    """Its own database login, member of romax_scanner and of nothing else."""

    def _call(self, sql, **variables):
        try:
            return json.loads(psql(sql, db=ISSUER_DB, **variables))
        except AssertionError as exc:
            raise refusal(str(exc)) from None

    def source(self, s):
        return self._call("SELECT public.romax_scan_source(:'org',:'op',:'job');",
                          org=s.org, op=s.opportunity, job=s.job)

    def record(self, s, source, verdict, d):
        return self._call(
            "SELECT public.romax_scan_record(:'org',:'op',:'doc',:'hash',:size,:'verdict',:'engine',:'signatures',:'published');",
            org=s.org, op=s.opportunity, doc=s.document, hash=source["hash"], size=source["size"], verdict=verdict,
            engine=d["engine_version"], signatures=d["database_version"], published=d["database_published_at"])

    def revoke(self, receipt):
        return psql("SELECT public.romax_scan_revoke(:'r','synthetic withdrawal');", db=ISSUER_DB, r=receipt)


storage = Storage()


# --- synthetic world -----------------------------------------------------------

def person(label):
    email, password = "joint-%s@qa.invalid" % label, secrets.token_urlsafe(24)
    status, raw = http("POST", "/auth/v1/admin/users", SERVICE,
                       body=json.dumps({"email": email, "password": password, "email_confirm": True}).encode())
    assert status == 200, (status, raw)
    status, raw = http("POST", "/auth/v1/token?grant_type=password", ANON,
                       body=json.dumps({"email": email, "password": password}).encode())
    assert status == 200, status
    session = json.loads(raw)
    return {"id": session["user"]["id"], "token": session["access_token"]}


def company(label, owner):
    org, op = str(uuid.uuid4()), str(uuid.uuid4())
    psql("""
INSERT INTO public.organizations(id,name,organization_type,status) VALUES (:'org',:'name','provider_company','active');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES (:'org',:'owner','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,subject,source_system,source_thread_id,source_message_id)
VALUES (:'op',:'org',:'name','gmail',:'op',:'op');
""", org=org, op=op, owner=owner["id"], name="Synthetic joint " + label)
    return {"org": org, "op": op, "owner": owner}


def text(label):
    return ("Objeto: Servicio ficticio %s\nAlcance: Revision sintetica\n" % label).encode()


def document(who, data, mime=TXT):
    doc, attempt, digest = str(uuid.uuid4()), str(uuid.uuid4()), hashlib.sha256(data).hexdigest()
    path = "/".join(("quarantine", who["org"], who["op"], doc, attempt))
    storage.put(path, data)
    psql("""
INSERT INTO public.romax_opportunity_attachments(id,organization_id,opportunity_id,source_system,source_message_id,source_attachment_id,source_locator_kind,source_received_at,source_direction,discovered_by,filename,mime_type,size_bytes,availability_status,processing_status,scan_status,checksum_sha256)
VALUES (:'doc',:'org',:'op','gmail','message-joint',:'doc','attachment_id','2026-01-01T00:00:00Z','incoming',:'owner','synthetic',:'mime',:size,'released_unscanned','downloaded','pending',:'hash');
INSERT INTO romax_docs_private.download_attempts(id,organization_id,opportunity_id,attachment_id,actor_id,connection_at,lease_until,object_path,state,checksum_sha256,size_bytes,finished_at)
VALUES (:'attempt',:'org',:'op',:'doc',:'owner','2026-01-01T00:00:00Z',now()+interval '180 seconds',:'path','quarantined',:'hash',:size,now());
""", doc=doc, org=who["org"], op=who["op"], owner=who["owner"]["id"], mime=mime, size=len(data), hash=digest,
         attempt=attempt, path=path)
    return {"who": who, "doc": doc, "hash": digest, "size": len(data), "path": path, "data": data, "mime": mime}


def ask(item, token=None, org=None, op=None):
    """The request the application makes, with a signed-in session."""
    who = item["who"]
    return rpc("romax_extract_request_read", {
        "p_org": org or who["org"], "p_op": op or who["op"], "p_doc": item["doc"],
        "p_request": str(uuid.uuid4()), "p_ack": True, "p_retry": False},
        ANON, token or who["owner"]["token"])


def job_for(item):
    status, body = ask(item)
    assert status == 200, (status, body)
    return Scope(item["who"]["org"], item["who"]["op"], item["doc"], body["job_id"])


# --- observation ---------------------------------------------------------------

def state(s):
    return psql("SELECT status||':'||coalesce(error_code,'') FROM romax_extract_private.jobs WHERE id=:'job';", job=s.job)


def stored(s):
    return int(psql("SELECT count(*) FROM romax_extract_private.evidence_blocks e "
                    "JOIN romax_extract_private.runs r ON r.id=e.run_id WHERE r.job_id=:'job';", job=s.job))


def receipts(item):
    return psql("SELECT coalesce(string_agg(verdict,',' ORDER BY verdict),'') FROM romax_scan_private.receipts "
                "WHERE attachment_id=:'doc';", doc=item["doc"])


def close(s):
    if state(s).startswith("queued"):
        status, body = rpc("romax_extract_cancel", {
            "p_org": s.org, "p_op": s.opportunity, "p_actor": owners[s.org], "p_job": s.job}, SERVICE)
        assert status == 200, (status, body)


owners = {}


def reader(before=None, after=None, images=IMAGES):
    """The isolated reader. `after` runs once the container has already answered."""
    run = container_runner(images)

    def wrapped(mime, data):
        if before:
            before()
        reads.append(hashlib.sha256(data).hexdigest())
        output = run(mime, data)
        if after:
            after()
        return output
    return wrapped


def route(s, item, scan=None, run=None):
    return process(s, queue=Queue(), issuer=Issuer(), storage=storage, scan=scan or real_scan,
                   run=run or reader(), enabled=True, allowed_hashes={item["hash"]})


def nothing_saved(label, item, expected, containers, **options):
    s = job_for(item)
    before = len(reads)
    outcome = route(s, item, **options)
    assert outcome["stored"] is False and stored(s) == 0, (label, outcome)
    assert state(s) == expected, (label, state(s), outcome)
    assert len(reads) - before == containers, (label, "containers", len(reads) - before)
    close(s)
    print("PASS", label)
    return s, outcome


def must_refuse_claim(s, code):
    try:
        Queue().claim(s)
    except Refused as exc:
        assert exc.code == code, exc.code
    else:
        raise AssertionError("the claim was accepted")


# --- cases ---------------------------------------------------------------------

def review_to_analysis(a, b, saved):
    """The person's side after the reading: review proposals, keep their origin in the analysis, no price anywhere."""
    s, item = next((s, i) for s, i in saved if i["mime"] == XLSX)
    other = next(i for _, i in saved if i["mime"] == TXT)
    token = a["owner"]["token"]
    scope = {"p_org": a["org"], "p_op": a["op"]}
    status, jobs = rpc("romax_extract_read_jobs", dict(scope, p_offset=0, p_limit=50), ANON, token)
    job = next(x for x in jobs if x["job_id"] == s.job)
    run, generation, partial = job["run_id"], job["generation"], job["status"] == "partial"
    status, found = rpc("romax_extract_read_candidates", dict(scope, p_run=run, p_after=0, p_limit=50), ANON, token)
    assert status == 200 and len(found) >= 4, (status, found)
    first, second, third, fourth = [c["ordinal"] for c in found[:4]]
    assert all(c["decision"] == "pending" for c in found), "nothing is reviewed until a person does it"

    def review(ordinal, decision, correction=None, reason=None):
        status, body = rpc("romax_extract_review_human", dict(
            scope, p_doc=item["doc"], p_generation=generation, p_run=run, p_candidate=ordinal, p_expected=0,
            p_request=str(uuid.uuid4()), p_decision=decision, p_correction=correction, p_reason=reason,
            p_partial_ack=partial), ANON, token)
        assert status == 200, (status, body)

    def origin(ordinal, doc=None, run_id=None):
        return {"type": "document_proposal", "attachment_id": doc or item["doc"], "run_id": run_id or run,
                "candidate": ordinal, "revision": 1, "decision": "accepted", "filename": "alcance-ficticio.xlsx",
                "location": {"sheet": "Metrados", "sheet_index": 1, "cells": "A2:F2"}}

    def save(who, op, items, tok=None):
        return rpc("romax_save_opportunity_analysis_v3", {
            "p_opportunity_id": op, "p_requested_service": "Servicio escrito a mano", "p_scope_of_work": "Alcance escrito a mano",
            "p_missing_information": [], "p_technical_considerations": [], "p_risks": [], "p_items": items},
            ANON, tok or who["owner"]["token"])

    def row(description, ref=None, quantity=None, unit=None):
        return {"item_type": "other", "description": description, "quantity": quantity, "unit_code": unit,
                "technical_specification": None, "suggested_cost_item_id": None, "source_reference": ref}

    written = row("Partida escrita a mano", None, 7, "und")
    # Before any review no proposal can be used as an origin: pending proposals never pass.
    status, body = save(a, a["op"], [written, row("Pendiente", origin(first))])
    assert status == 400 and "Document origin not reviewed" in json.dumps(body), (status, body)
    review(first, "accepted")
    review(second, "corrected", {"description": "Descripcion corregida por una persona"}, "Correccion sintetica")
    review(third, "rejected", None, "Rechazo sintetico")
    # Rejected and pending proposals, or proposals of another file, another request or another company, are refused.
    for label, ref in (("rejected", origin(third)), ("pending", origin(fourth)),
                       ("another attachment", origin(first, doc=other["doc"])),
                       ("invented run", origin(first, run_id=str(uuid.uuid4()))), ("invented candidate", origin(499))):
        status, body = save(a, a["op"], [written, row(label, ref)])
        assert status == 400 and "Document origin not reviewed" in json.dumps(body), (label, status, body)
    status, body = save(b, b["op"], [row("Forged", origin(first))])
    assert status >= 400, ("another company must not borrow this origin", status, body)
    status, body = save(a, a["op"], [row("No owner", origin(first))], tok=person("outsider")["token"])
    assert status >= 400, ("a stranger cannot save an analysis", status, body)
    print("PASS origin: only proposals a person accepted or corrected can be an origin; no other file, request or company")

    items = [written, row("Partida aceptada", origin(first), 12.5, "m2"), row("Partida corregida", dict(origin(second), decision="corrected"))]
    status, body = save(a, a["op"], items)
    assert status == 200 and body[0]["version_number"] == 1 and body[0]["created_new"], (status, body)
    rows = psql("SELECT string_agg(description||'|'||coalesce(trim_scale(quantity)::text,'')||'|'||coalesce(unit_code,'')||'|'||"
                "coalesce(source_reference->>'type','')||'|'||coalesce(source_reference->>'candidate',''),';' ORDER BY description) "
                "FROM public.romax_opportunity_analysis_items WHERE organization_id=:'org';", org=a["org"])
    assert rows == ("Partida aceptada|12.5|m2|document_proposal|%d;Partida corregida|||document_proposal|%d;"
                    "Partida escrita a mano|7|und||") % (first, second), rows
    status, body = save(a, a["op"], items)
    assert status == 200 and body[0]["version_number"] == 1 and not body[0]["created_new"], ("the same save is a no-op", body)
    # Reviewing again later never rewrites a saved analysis; a later rejection only blocks new saves with that origin.
    assert int(psql("SELECT count(*) FROM public.romax_item_price_decisions WHERE organization_id=:'org';", org=a["org"])) == 0
    assert int(psql("SELECT count(*) FROM public.romax_opportunity_quote_versions WHERE organization_id=:'org';", org=a["org"])) == 0
    print("PASS analysis: written item intact, document origin kept with its proposal, no price decision, no quotation")

    # Text lines (service, scope, risks...) keep their origin through v4, under the same rule as items.
    def source(ordinal):
        return dict(origin(ordinal), field="risks", line="Riesgo ficticio del documento")

    def save_lines(who, op, sources, tok=None):
        return rpc("romax_save_opportunity_analysis_v4", {
            "p_opportunity_id": op, "p_requested_service": "Servicio escrito a mano", "p_scope_of_work": "Alcance escrito a mano",
            "p_missing_information": [], "p_technical_considerations": [], "p_risks": ["Riesgo ficticio del documento"],
            "p_items": items, "p_document_sources": sources}, ANON, tok or who["owner"]["token"])

    for label, ordinal in (("rejected", third), ("pending", fourth), ("invented", 499)):
        status, body = save_lines(a, a["op"], [source(ordinal)])
        assert status == 400 and "Document origin not reviewed" in json.dumps(body), (label, status, body)
    status, body = save_lines(b, a["op"], [source(first)])
    assert status >= 400, ("another company cannot write into this analysis", status, body)

    def versions():
        return psql("SELECT count(*)||'/'||count(*) FILTER (WHERE document_sources<>'[]'::jsonb) "
                    "FROM public.romax_opportunity_analyses WHERE organization_id=:'org';", org=a["org"])

    assert versions() == "1/0", ("a refused save leaves nothing behind", versions())
    answers = []
    threads = [threading.Thread(target=lambda: answers.append(save_lines(a, a["op"], [source(first)]))) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(answers) == 4 and all(status == 200 for status, _ in answers), answers
    assert {body[0]["version_number"] for _, body in answers} == {2}, answers
    assert sum(body[0]["created_new"] for _, body in answers) == 1 and versions() == "2/1", (answers, versions())
    status, raw = http("GET", "/rest/v1/romax_opportunity_analyses?select=id,document_sources&version_number=eq.2"
                              "&organization_id=eq." + a["org"], ANON, token)
    reopened = json.loads(raw)
    assert status == 200 and reopened[0]["document_sources"] == [source(first)], (status, reopened)
    forged = json.dumps({"document_sources": [source(third)]}).encode()
    status, raw = http("PATCH", "/rest/v1/romax_opportunity_analyses?id=eq." + reopened[0]["id"], ANON, token, forged)
    assert status >= 400, ("a direct write cannot forge an origin", status, raw)
    erased = json.dumps({"document_sources": []}).encode()
    status, raw = http("PATCH", "/rest/v1/romax_opportunity_analyses?id=eq." + reopened[0]["id"], ANON, token, erased)
    assert status >= 400, ("a stored origin cannot be erased", status, raw)
    status, raw = http("GET", "/rest/v1/romax_opportunity_analyses?select=id&organization_id=eq." + a["org"],
                       ANON, b["owner"]["token"])
    assert status == 200 and json.loads(raw) == [], ("another company sees nothing", status, raw)
    print("PASS text origins: saved once under concurrency, reopened intact, refused when unreviewed, forged or foreign")


def partial_unsupported_repeated(a, b):
    """A partial reading, a file no reader accepts and a request sent twice."""
    good = xlsx_fixtures.sheet([xlsx_fixtures.head(), xlsx_fixtures.row(
        2, xlsx_fixtures.cell("B2", "Trabajo ficticio sin cantidad"))])
    hidden = xlsx_fixtures.sheet([xlsx_fixtures.head(), xlsx_fixtures.row(
        2, xlsx_fixtures.cell("B2", "Fila de hoja oculta"), xlsx_fixtures.cell("D2", "8", "n"))])
    item = document(a, xlsx_fixtures.workbook([("Visible", good, "visible"), ("Oculta", hidden, "hidden")]), XLSX)
    request = {"p_org": a["org"], "p_op": a["op"], "p_doc": item["doc"], "p_request": str(uuid.uuid4()),
               "p_ack": True, "p_retry": False}
    status, body = rpc("romax_extract_request_read", request, ANON, a["owner"]["token"])
    again = rpc("romax_extract_request_read", request, ANON, a["owner"]["token"])
    assert status == 200 and again[0] == 200 and again[1]["job_id"] == body["job_id"], (body, again)
    s = Scope(a["org"], a["op"], item["doc"], body["job_id"])
    outcome = route(s, item)
    assert outcome["status"] == "partial" and outcome["stored"] is True and state(s).startswith("partial"), outcome
    before = len(reads)
    assert route(s, item)["stored"] is False and len(reads) == before, "a finished job is not read again"
    scope = {"p_org": a["org"], "p_op": a["op"]}
    status, jobs = rpc("romax_extract_read_jobs", dict(scope, p_offset=0, p_limit=50), ANON, a["owner"]["token"])
    job = next(x for x in jobs if x["job_id"] == s.job)
    status, found = rpc("romax_extract_read_candidates", dict(scope, p_run=job["run_id"], p_after=0, p_limit=50),
                        ANON, a["owner"]["token"])
    assert status == 200 and len(found) == 1 and "oculta" not in json.dumps(found), (status, found)
    assert found[0]["proposal"].get("quantity") in (None, ""), ("a missing quantity is not invented", found)

    def review(decision, ack, token, reason=None):
        return rpc("romax_extract_review_human", dict(
            scope, p_doc=item["doc"], p_generation=job["generation"], p_run=job["run_id"],
            p_candidate=found[0]["ordinal"], p_expected=0, p_request=str(uuid.uuid4()), p_decision=decision,
            p_correction=None, p_reason=reason, p_partial_ack=ack), ANON, token)

    status, body = review("accepted", False, a["owner"]["token"])
    assert status >= 400, ("a partial reading needs its warning acknowledged", body)
    status, body = review("accepted", True, b["owner"]["token"])
    assert status >= 400, ("another company cannot review", body)
    answers = []
    threads = [threading.Thread(target=lambda d=d: answers.append(review(d, True, a["owner"]["token"], "Motivo sintetico")))
               for d in ("accepted", "rejected")]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(status == 200 for status, _ in answers) == [False, True], ("one of two opposite reviews wins", answers)
    print("PASS partial reading: visible rows only, missing data left empty, warning required, one review wins")

    image = document(a, b"\x89PNG\r\n\x1a\nsynthetic", "image/png")
    status, body = ask(image)
    assert status >= 400, ("an image has no reader", status, body)
    assert psql("SELECT count(*) FROM romax_extract_private.jobs WHERE attachment_id=:'doc';", doc=image["doc"]) == "0"
    print("PASS unsupported file: refused before any job")
    return s, item


def clean_files(a):
    samples = [(text("limpio"), TXT), (text_fixtures.document(), DOCX),
               (pdf_fixtures.document(), PDF), (xlsx_fixtures.workbook(), XLSX)]
    saved = []
    for data, mime in samples:
        item = document(a, data, mime)
        s = job_for(item)
        assert route(s, item) == {"status": "succeeded", "reason": None, "stored": True}, mime
        assert state(s) == "succeeded:" and stored(s) > 0 and receipts(item) == "clean" and reads[-1] == item["hash"]
        engine = psql("SELECT engine_version||'/'||database_version FROM romax_scan_private.receipts "
                      "WHERE attachment_id=:'doc';", doc=item["doc"])
        saved.append((s, item))
        print("PASS clean %s: scanned by ClamAV %s, receipt, container, saved" % (mime.split("/")[-1][-20:], engine))
    s, item = saved[0]
    scope = {"p_org": a["org"], "p_op": a["op"]}
    status, jobs = rpc("romax_extract_read_jobs", dict(scope, p_offset=0, p_limit=50), ANON, a["owner"]["token"])
    assert status == 200 and s.job in json.dumps(jobs), (status, jobs)
    return saved


def virus(a):
    item = document(a, EICAR)
    s, _ = nothing_saved("EICAR: blocked before any reader", item, "failed:unsafe_structure", 0)
    assert receipts(item) == "infected"
    must_refuse_claim(s, "infected")
    twin = document(a, EICAR)
    refused(*ask(twin), "Source blocked by antivirus")
    print("PASS EICAR: the same bytes cannot be requested again")


def modified(a):
    def alter(item):
        storage.put(item["path"], item["data"].replace(b"ficticio", b"alterado"))

    item = document(a, text("cambiado antes"))
    s = job_for(item)
    alter(item)
    assert route(s, item)["stored"] is False and state(s) == "queued:" and receipts(item) == ""
    close(s)
    print("PASS modified before the scan: not scanned, not read")

    item = document(a, text("cambiado despues"))

    def scan_then_alter(data, digest):
        verdict = real_scan(data, digest)
        alter(item)
        return verdict
    nothing_saved("modified after the scan: rejected", item, "failed:source_changed", 0, scan=scan_then_alter)
    assert receipts(item) == "clean"

    item = document(a, text("cambiado durante"))
    nothing_saved("modified while the container was reading: rejected", item, "failed:source_changed", 1,
                  run=reader(after=lambda: alter(item)))


def receipt_rules(a):
    # Expired. The database will not create an old receipt, so one is aged in directly.
    item = document(a, text("vencido"))
    s = job_for(item)
    old = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=49)).isoformat()
    try:
        Issuer().record(s, item, "clean", {"engine_version": "1.0.0", "database_version": "1",
                                           "database_published_at": old})
    except Refused:
        pass
    else:
        raise AssertionError("an expired verdict was certified")
    psql("""
INSERT INTO romax_scan_private.receipts(organization_id,opportunity_id,attachment_id,source_attempt_id,source_hash,source_size,verdict,engine_version,database_version,database_published_at)
SELECT organization_id,opportunity_id,attachment_id,id,checksum_sha256,size_bytes,'clean','1.0.0','1',:'old'
FROM romax_docs_private.download_attempts WHERE attachment_id=:'doc';
""", old=old, doc=item["doc"])
    must_refuse_claim(s, "receipt")
    assert stored(s) == 0
    close(s)
    print("PASS expired receipt: refused")

    later = dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=7)
    nothing_saved("signatures too old for the engine clock: nothing read",
                  document(a, text("firmas")), "queued:", 0, scan=functools.partial(real_scan, now=later))

    item = document(a, text("revocado"))
    s = job_for(item)
    Issuer().record(s, item, "clean", real_scan(item["data"], item["hash"]))
    Issuer().revoke(psql("SELECT id FROM romax_scan_private.receipts WHERE attachment_id=:'doc';", doc=item["doc"]))
    must_refuse_claim(s, "receipt")
    assert route(s, item)["stored"] is False and stored(s) == 0
    close(s)
    print("PASS revoked receipt: refused, and scanning again does not revive it")

    item = document(a, text("revocado durante"))

    def revoke():
        Issuer().revoke(psql("SELECT id FROM romax_scan_private.receipts WHERE attachment_id=:'doc';", doc=item["doc"]))
    nothing_saved("receipt revoked while reading: nothing saved", item, "queued:worker_error", 1,
                  run=reader(after=revoke))

    same = text("mismo contenido")
    certified, other = document(a, same), document(a, same)
    s = job_for(certified)
    Issuer().record(s, certified, "clean", real_scan(same, certified["hash"]))
    close(s)
    s = job_for(other)
    must_refuse_claim(s, "receipt")
    try:
        Issuer().record(s, {"hash": "0" * 64, "size": other["size"]}, "clean",
                        real_scan(same, certified["hash"]))
    except Refused:
        pass
    else:
        raise AssertionError("a receipt for other bytes was accepted")
    close(s)
    print("PASS receipt of another file: refused, even with identical content")

    nothing_saved("verdict about other bytes: not certified", document(a, text("otro veredicto")), "queued:", 0,
                  scan=lambda data, digest: real_scan(b"synthetic", hashlib.sha256(b"synthetic").hexdigest()))


def permissions(a, b, admin, saved):
    s, item = saved[0]
    mine = document(a, text("permisos"))
    pending = job_for(mine)
    job = {"p_org": a["org"], "p_op": a["op"], "p_job": pending.job}
    record = {"p_org": a["org"], "p_op": a["op"], "p_doc": mine["doc"], "p_hash": mine["hash"],
              "p_size": mine["size"], "p_verdict": "clean", "p_engine": "1.0.0", "p_database": "1",
              "p_database_published": dt.datetime.now(dt.timezone.utc).isoformat()}
    who = (("anonymous", ANON, None), ("signed-in owner", ANON, a["owner"]["token"]), ("worker", SERVICE, None))
    for label, key, token in who:
        refused(*rpc("romax_scan_record", record, key, token), "permission denied")
        refused(*rpc("romax_scan_source", job, key, token), "permission denied")
    refused(*rpc("romax_extract_claim", job, ANON, a["owner"]["token"]), "permission denied")
    for sql in ("SELECT public.romax_extract_claim(:'org',:'op',:'job');",
                "SELECT public.romax_scan_check(:'org',:'op',:'job',:'job');",
                "SELECT count(*) FROM romax_scan_private.receipts;",
                "SELECT count(*) FROM romax_extract_private.evidence_blocks;"):
        assert "permission denied" in psql(sql, False, db=ISSUER_DB, org=a["org"], op=a["op"], job=pending.job)
    assert receipts(mine) == ""
    print("PASS services: each identity is refused the other's functions")

    refused(*ask(mine, token=b["owner"]["token"]), "Access denied")
    refused(*ask(mine, token=b["owner"]["token"], org=b["org"], op=b["op"]), "Access denied")
    refused(*ask(mine, token=admin["token"]), "Access denied")
    run = psql("SELECT id FROM romax_extract_private.runs WHERE job_id=:'job';", job=s.job)
    evidence = {"p_org": a["org"], "p_op": a["op"], "p_run": run, "p_after": 0, "p_limit": 50}
    status, body = rpc("romax_extract_read_evidence", evidence, ANON, a["owner"]["token"])
    assert status == 200 and "Servicio ficticio" in json.dumps(body), (status, body)
    refused(*rpc("romax_extract_read_evidence", evidence, ANON, b["owner"]["token"]), "Access denied")
    refused(*rpc("romax_extract_read_jobs", {"p_org": a["org"], "p_op": a["op"], "p_offset": 0, "p_limit": 50},
                 ANON, b["owner"]["token"]), "Access denied")
    for label, token in (("owner", a["owner"]["token"]), ("foreign", b["owner"]["token"]), ("anonymous", None)):
        status, raw = http("GET", "/storage/v1/object/%s/%s" % (BUCKET, item["path"]), ANON, token)
        assert status >= 400 and item["data"] not in raw, (label, status)
    print("PASS people: another organization and a non-owner are refused; no session downloads the file")

    must_refuse_claim(Scope(b["org"], b["op"], mine["doc"], pending.job), "source")
    try:
        Issuer().source(Scope(b["org"], b["op"], mine["doc"], pending.job))
    except Refused:
        pass
    else:
        raise AssertionError("the issuer followed a job into another organization")
    close(pending)
    foreign = document(b, item["data"])
    s = job_for(foreign)
    must_refuse_claim(s, "receipt")
    close(s)
    off = company("off", a["owner"])
    refused(*ask(document(off, text("apagado"))), "Reading is disabled")
    print("PASS organizations: no job or receipt crosses over; switched off means refused")


def limits(a):
    """The reader images, with the product's container flags and a hostile program inside."""
    original = broker.docker_command

    def hostile(code):
        def command(image, name, conf=None):
            args = original(image, name, conf)
            return args[:-1] + ["--entrypoint", "python", args[-1], "-c", code]
        return command

    probe = "import socket\nfor t in (('172.17.0.1',54322),('1.1.1.1',443)):\n" \
            " try:\n  socket.create_connection(t,timeout=3); print('reached',t)\n" \
            " except OSError: print('blocked')"
    socket.create_connection(("172.17.0.1", 54322), timeout=3).close()  # the host can reach the database
    try:
        broker.docker_command = hostile(probe)
        assert broker._run_container(IMAGES[TXT], b"x", 30).split() == [b"blocked", b"blocked"]
        print("PASS network: the reader reaches neither the database nor the internet")

        broker.docker_command = hostile("x=b'x'*(64<<20); print('ok')")
        assert broker._run_container(IMAGES[TXT], b"x", 30).strip() == b"ok"
        broker.docker_command = hostile("x=b'x'*(400<<20); print('ok')")
        nothing_saved("memory: 400 MB is killed at the 256 MB limit", document(a, text("memoria")),
                      "queued:worker_error", 1)

        broker.docker_command = hostile("import time; time.sleep(150)")
        started = time.monotonic()
        nothing_saved("time: the reader is stopped at 60 seconds", document(a, text("tiempo")),
                      "queued:timeout", 1)
        assert 55 <= time.monotonic() - started <= 100
    finally:
        broker.docker_command = original


def antivirus_failures(a):
    with open(os.environ["ROMAX_CLAMD_PIDFILE"]) as handle:
        pid = int(handle.read().strip())
    wrong = functools.partial(clamav_scan, socket_path=SOCKET, service_uid=CLAMD_UID + 1)
    nothing_saved("antivirus identity not trusted: nothing read", document(a, text("identidad")),
                  "queued:", 0, scan=wrong)
    item = document(a, text("colgado"))
    os.kill(pid, signal.SIGSTOP)
    try:
        nothing_saved("antivirus hung: nothing read", item, "queued:", 0,
                      scan=functools.partial(real_scan, timeout=3))
    finally:
        os.kill(pid, signal.SIGCONT)
    assert receipts(item) == ""
    os.kill(pid, signal.SIGKILL)
    time.sleep(2)
    item = document(a, text("caido"))
    _, outcome = nothing_saved("antivirus stopped: nothing read", item, "queued:", 0)
    assert outcome["reason"] == "scanner_unavailable" and receipts(item) == ""


def main():
    psql("CREATE ROLE romax_qa_issuer LOGIN PASSWORD '%s'; GRANT romax_scanner TO romax_qa_issuer;" % ISSUER_PASSWORD)
    a = company("A", person("owner-a"))
    b = company("B", person("owner-b"))
    admin = person("admin-a")
    psql("INSERT INTO public.organization_members(organization_id,user_id,role,is_active) "
         "VALUES (:'org',:'user','admin',true);", org=a["org"], user=admin["id"])
    for who in (a, b):
        owners[who["org"]] = who["owner"]["id"]
        psql("INSERT INTO romax_extract_private.reading_switch VALUES (:'org',true);", org=who["org"])
        # These scenarios predate the one-document gate; the gate has its own tests.
        psql("DELETE FROM romax_extract_private.document_gate;")
    try:
        saved = clean_files(a)
        review_to_analysis(a, b, saved)
        saved.append(partial_unsupported_repeated(a, b))
        virus(a)
        modified(a)
        receipt_rules(a)
        permissions(a, b, admin, saved)
        limits(a)
        antivirus_failures(a)  # last: it stops the daemon
        jobs = psql("SELECT count(DISTINCT r.job_id) FROM romax_extract_private.evidence_blocks e "
                    "JOIN romax_extract_private.runs r ON r.id=e.run_id;")
        assert int(jobs) == len(saved), ("only the clean files may have content", jobs)
    finally:
        psql("DELETE FROM romax_extract_private.reading_switch; DROP ROLE romax_qa_issuer;")
    print("ROMAX_ATTACHMENT_JOINT_E2E=PASS")


if __name__ == "__main__":
    main()
