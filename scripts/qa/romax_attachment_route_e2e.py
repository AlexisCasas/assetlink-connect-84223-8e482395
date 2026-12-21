"""The single route against a real local database. Synthetic files only.

Each case ends by checking what the database actually stored. The reader runs
in-process so that faults can be injected while it works; when
ROMAX_QA_TXT_IMAGE_ID is set, one clean file also goes through the real
isolated container.
"""
import datetime as dt
import hashlib
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "workers", "romax-extraction"))
import text_reader
from attachment_pipeline import PROFILES, Refused, process
from broker import Scope
from clamav_guard import ScanFailure
from secure_pipeline import TXT, container_runner

DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"  # disposable local stack only
if os.path.exists("supabase/.temp/project-ref"):
    sys.exit("refusing to run against a linked project")


def uid(n):
    return "e7e00000-0000-4000-8000-%012d" % n


ORG, OWNER, OP = uid(1), uid(2), uid(3)


def psql(sql, role=None, ok=True, **variables):
    args = ["psql", DB, "-qAt", "-v", "ON_ERROR_STOP=1"]
    for key, value in variables.items():
        args += ["-v", "%s=%s" % (key, value)]
    if role:
        sql = "SET ROLE %s;\n%s" % (role, sql)
    done = subprocess.run(args, input=sql, capture_output=True, text=True, timeout=60)
    if (done.returncode == 0) is not ok:
        raise AssertionError("unexpected database result: %s %s" % (done.stdout, done.stderr))
    return done.stdout.strip() if ok else done.stderr


def refusal(message):
    for text, code in (("Source blocked by antivirus", "infected"), ("Current scan receipt required", "receipt"),
                       ("permission denied", "permission")):
        if text in message:
            return Refused(code)
    return Refused("source")


def call(role, sql, **variables):
    """One RPC as one role. A refusal from the database becomes Refused."""
    try:
        return json.loads(psql(sql, role, **variables))
    except AssertionError as exc:
        raise refusal(str(exc)) from None


class Issuer:
    """Holds only the romax_scanner identity."""

    def source(self, scope):
        return call("romax_scanner", "SELECT public.romax_scan_source(:'org',:'op',:'job');",
                    org=scope.org, op=scope.opportunity, job=scope.job)

    def record(self, scope, source, verdict, details):
        return call("romax_scanner",
                    "SELECT public.romax_scan_record(:'org',:'op',:'doc',:'hash',:size,:'verdict',:'engine',:'db',:'published');",
                    org=scope.org, op=scope.opportunity, doc=scope.document, hash=source["hash"], size=source["size"],
                    verdict=verdict, engine=details["engine_version"], db=details["database_version"],
                    published=details["database_published_at"])


class Queue:
    """Holds only the service_role identity."""
    before_finish = None

    def claim(self, scope):
        return call("service_role", "SELECT public.romax_extract_claim(:'org',:'op',:'job');",
                    org=scope.org, op=scope.opportunity, job=scope.job)

    def check(self, scope, lease):
        return call("service_role", "SELECT public.romax_scan_check(:'org',:'op',:'job',:'lease');",
                    org=scope.org, op=scope.opportunity, job=scope.job, lease=lease)

    def finish(self, scope, lease, digest, result):
        if self.before_finish and result["evidence"]:
            self.before_finish()
        return call("service_role",
                    "SELECT public.romax_extract_finish(:'org',:'op',:'job',:'lease',:'hash',:'status',"
                    "NULLIF(:'reason',''),:'evidence'::jsonb,:'candidates'::jsonb);",
                    org=scope.org, op=scope.opportunity, job=scope.job, lease=lease, hash=digest,
                    status=result["status"], reason=result["reason"] or "",
                    evidence=json.dumps(result["evidence"]), candidates=json.dumps(result["candidates"]))


class Storage:
    def __init__(self):
        self.data = {}

    def chunks(self, bucket, path, deadline):
        yield self.data[path]


storage = Storage()


def seed():
    psql("""
INSERT INTO auth.users(id,email) VALUES (:'owner','scan-e2e@qa.invalid');
INSERT INTO public.organizations(id,name,organization_type,status) VALUES (:'org','Synthetic scan e2e','provider_company','active');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES (:'org',:'owner','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,subject,source_system,source_thread_id,source_message_id)
VALUES (:'op',:'org','Synthetic scan e2e','gmail','thread-e2e','source-e2e');
""", org=ORG, owner=OWNER, op=OP)


def document(n, mime, data=None):
    data = data or ("Objeto: Servicio ficticio %d\nAlcance: Revision sintetica\n" % n).encode()
    doc, attempt, digest = uid(100 + n), uid(200 + n), hashlib.sha256(data).hexdigest()
    path = "/".join(("quarantine", ORG, OP, doc, attempt))
    storage.data[path] = data
    psql("""
INSERT INTO public.romax_opportunity_attachments(id,organization_id,opportunity_id,source_system,source_message_id,source_attachment_id,source_locator_kind,source_received_at,source_direction,discovered_by,filename,mime_type,size_bytes,availability_status,processing_status,scan_status,checksum_sha256)
VALUES (:'doc',:'org',:'op','gmail','message-e2e',:'doc','attachment_id','2026-01-01T00:00:00Z','incoming',:'owner','synthetic',:'mime',:size,'released_unscanned','downloaded','pending',:'hash');
INSERT INTO romax_docs_private.download_attempts(id,organization_id,opportunity_id,attachment_id,actor_id,connection_at,lease_until,object_path,state,checksum_sha256,size_bytes,finished_at)
VALUES (:'attempt',:'org',:'op',:'doc',:'owner','2026-01-01T00:00:00Z',now()+interval '180 seconds',:'path','quarantined',:'hash',:size,now());
INSERT INTO storage.objects(bucket_id,name,metadata) VALUES ('romax-request-attachments',:'path',jsonb_build_object('size',:size));
""", doc=doc, org=ORG, op=OP, owner=OWNER, mime=mime, size=len(data), hash=digest, attempt=attempt, path=path)
    return {"doc": doc, "attempt": attempt, "hash": digest, "size": len(data), "path": path, "data": data}


def signed(hours_ago=0):
    return (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=hours_ago)).isoformat()


def scanner(hours_ago=0, database="100"):
    def scan(data, digest):
        return {"verdict": "clean", "sha256": digest, "engine_version": "1.4.0",
                "database_version": database, "database_published_at": signed(hours_ago)}
    return scan


def virus(data, digest):
    exc = ScanFailure("malware_detected")
    exc.details = {"engine_version": "1.4.0", "database_version": "100", "database_published_at": signed()}
    raise exc


def unavailable(data, digest):
    raise ScanFailure("scanner_unavailable")


calls = []


def reader(during=None):
    def run(mime, data):
        calls.append(hashlib.sha256(data).hexdigest())
        if during:
            during()
        return json.dumps(text_reader.extract(data, mime)).encode()
    return run


counter = [2000]


def job_for(item):
    counter[0] += 1
    parser, config = PROFILES[TXT]
    job = json.loads(psql(
        "SELECT public.romax_extract_enqueue(:'org',:'op',:'owner',:'doc',:'parser',:'config',:'request',true,false);",
        "service_role", org=ORG, op=OP, owner=OWNER, doc=item["doc"], parser=parser, config=config,
        request=uid(counter[0])))["job_id"]
    return Scope(ORG, OP, item["doc"], job)


def state(scope):
    return psql("SELECT status||':'||coalesce(error_code,'') FROM romax_extract_private.jobs WHERE id=:'job';", job=scope.job)


def stored(scope):
    return int(psql("SELECT count(*) FROM romax_extract_private.evidence_blocks e "
                    "JOIN romax_extract_private.runs r ON r.id=e.run_id WHERE r.job_id=:'job';", job=scope.job))


def close(scope):
    """Cases that leave a job waiting give its queue slot back."""
    if state(scope).startswith("queued"):
        psql("SELECT public.romax_extract_cancel(:'org',:'op',:'owner',:'job');", "service_role",
             org=ORG, op=OP, owner=OWNER, job=scope.job)


def route(scope, item, scan=None, run=None, queue=None):
    return process(scope, queue=queue or Queue(), issuer=Issuer(), storage=storage, scan=scan or scanner(),
                   run=run or reader(), enabled=True, allowed_hashes={item["hash"]})


def case(label, n, expected_state, reads, mutate=None, data=None, **options):
    """Run one file through the route and prove that nothing was stored."""
    item = document(n, TXT, data)
    scope = job_for(item)
    if mutate:
        mutate(item)
    before = len(calls)
    outcome = route(scope, item, **{k: v(item) for k, v in options.items()})
    assert outcome["stored"] is False, (label, outcome)
    assert stored(scope) == 0, label + ": content was saved"
    assert state(scope) == expected_state, (label, state(scope), outcome)
    assert len(calls) - before == reads, (label, "reader calls", len(calls) - before)
    close(scope)
    print("PASS", label)


def alter(item):
    storage.data[item["path"]] = item["data"].replace(b"ficticio", b"alterado")


def revoke(item):
    receipt = psql("SELECT id FROM romax_scan_private.receipts WHERE attachment_id=:'doc' AND verdict='clean';", doc=item["doc"])
    psql("SELECT public.romax_scan_revoke(:'receipt','synthetic withdrawal');", "romax_scanner", receipt=receipt)


def detect(item):
    Issuer().record(Scope(ORG, OP, item["doc"], uid(9999)), item, "infected",
                    {"engine_version": "1.4.0", "database_version": "101", "database_published_at": signed()})


def main():
    seed()
    psql("GRANT romax_scanner TO postgres;")  # this throwaway database only
    try:
        good = document(20, TXT)
        scope = job_for(good)
        assert route(scope, good) == {"status": "succeeded", "reason": None, "stored": True}
        assert state(scope) == "succeeded:" and stored(scope) > 0 and calls == [good["hash"]]
        print("PASS clean unchanged file completes")

        case("no receipt: scanner unavailable", 21, "queued:", 0, scan=lambda i: unavailable)
        case("modified before scan", 22, "queued:", 0, mutate=alter)
        case("stale signatures", 23, "queued:", 0, scan=lambda i: scanner(49))
        case("virus", 24, "failed:unsafe_structure", 0, scan=lambda i: virus)

        def alter_after_scan(item):
            def scan(data, digest):
                alter(item)
                return scanner()(data, digest)
            return scan
        case("modified between scan and read", 25, "failed:source_changed", 0, scan=alter_after_scan)
        case("modified during reading", 26, "failed:source_changed", 1, run=lambda i: reader(lambda: alter(i)))
        case("detection during reading", 27, "failed:unsafe_structure", 1, run=lambda i: reader(lambda: detect(i)))
        case("revocation during reading", 28, "queued:worker_error", 1, run=lambda i: reader(lambda: revoke(i)))

        def late(action):
            def queue(item):
                port = Queue()
                port.before_finish = lambda: action(item)
                return port
            return queue
        case("detection after the last check: database refuses", 29, "failed:unsafe_structure", 1, queue=late(detect))
        case("revocation after the last check: database refuses", 30, "queued:worker_error", 1, queue=late(revoke))

        denied = document(31, TXT)
        scope = job_for(denied)
        job = dict(org=ORG, op=OP, job=scope.job)
        for role in ("service_role", "authenticated", "anon"):
            for sql in ("SELECT public.romax_scan_source(:'org',:'op',:'job');",
                        "SELECT public.romax_scan_revoke(:'job','synthetic');"):
                assert "permission denied" in psql(sql, role, False, **job), (role, sql)
            assert "permission denied" in psql(
                "SELECT public.romax_scan_record(:'org',:'op',:'job',repeat('a',64),1,'clean','1','1',now());",
                role, False, **job), role
        for role in ("romax_scanner", "authenticated", "anon"):
            for sql in ("SELECT public.romax_extract_claim(:'org',:'op',:'job');",
                        "SELECT public.romax_scan_check(:'org',:'op',:'job',:'job');"):
                assert "permission denied" in psql(sql, role, False, **job), (role, sql)
        close(scope)
        print("PASS permissions")

        item = document(33, TXT)
        scope = job_for(item)
        Issuer().record(scope, item, "clean", scanner()(item["data"], item["hash"]))
        revoke(item)
        try:
            Queue().claim(scope)
        except Refused as exc:
            assert exc.code == "receipt"
        else:
            raise AssertionError("a revoked receipt allowed a claim")
        assert "was revoked" in psql("SELECT public.romax_scan_record(:'org',:'op',:'doc',:'hash',:size,'clean','1.4.0','100',now());",
                                     "romax_scanner", False, org=ORG, op=OP, doc=item["doc"], hash=item["hash"], size=item["size"])
        found = psql("SELECT id FROM romax_scan_private.receipts WHERE verdict='infected' LIMIT 1;")
        assert "cannot be revoked" in psql("SELECT public.romax_scan_revoke(:'r','synthetic');", "romax_scanner", False, r=found)
        assert "immutable" in psql("DELETE FROM romax_scan_private.revocations;", ok=False)
        close(scope)
        print("PASS revocation is permanent and a detection cannot be withdrawn")

        item = document(34, TXT)
        psql("INSERT INTO romax_extract_private.reading_switch VALUES (:'org',true);", org=ORG)
        # These scenarios predate the one-document gate; the gate has its own tests.
        psql("DELETE FROM romax_extract_private.document_gate;")
        claims = "SELECT set_config('request.jwt.claim.sub','%s',false) \\g /dev/null\nSET ROLE authenticated;\n" % OWNER
        asked = json.loads(psql(claims + "SELECT public.romax_extract_request_read(:'org',:'op',:'doc',:'request',true,false);",
                                org=ORG, op=OP, doc=item["doc"], request=uid(3999)))
        scope = Scope(ORG, OP, item["doc"], asked["job_id"])
        assert state(scope) == "queued:"
        assert route(scope, item)["stored"] is True and stored(scope) > 0
        psql("DELETE FROM romax_extract_private.reading_switch;")
        print("PASS the owner's request from the application goes through the same route")

        image = os.environ.get("ROMAX_QA_TXT_IMAGE_ID")
        if image:
            isolated = document(32, TXT)
            scope = job_for(isolated)
            assert route(scope, isolated, run=container_runner({TXT: image}))["stored"] is True
            assert stored(scope) > 0
            print("PASS clean file through the real isolated container")
        elif os.environ.get("ROMAX_REQUIRE_ISOLATION"):
            raise AssertionError("isolation was required but no reader image was provided")
    finally:
        psql("REVOKE romax_scanner FROM postgres;")
    print("ROMAX_ATTACHMENT_ROUTE_E2E=PASS")


if __name__ == "__main__":
    main()
