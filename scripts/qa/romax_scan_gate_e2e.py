"""Scan receipt end to end: real local database + real queue brokers. Synthetic files only.

Proves that no broker hands bytes to a reader unless the database accepted a
receipt for those exact bytes. Container isolation is tested elsewhere, so here
the reader runs in-process and every call to it is recorded.
"""
import hashlib
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "workers", "romax-extraction"))
import pdf_broker
import text_broker
import text_reader
import xlsx_broker
from broker import Failure, Scope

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


class Refused(Exception):
    pass


class Control:
    def claim(self, scope):
        try:
            return json.loads(psql("SELECT public.romax_extract_claim(:'org',:'op',:'job');", "service_role",
                                   org=scope.org, op=scope.opportunity, job=scope.job))
        except AssertionError as exc:
            raise Refused(str(exc)) from None

    def finish(self, scope, lease, digest, result):
        return json.loads(psql(
            "SELECT public.romax_extract_finish(:'org',:'op',:'job',:'lease',:'hash',:'status',"
            "NULLIF(:'reason',''),:'evidence'::jsonb,:'candidates'::jsonb);", "service_role",
            org=scope.org, op=scope.opportunity, job=scope.job, lease=lease, hash=digest,
            status=result["status"], reason=result["reason"] or "",
            evidence=json.dumps(result["evidence"]), candidates=json.dumps(result["candidates"])))


class Storage:
    def __init__(self):
        self.data, self.reads = {}, 0

    def chunks(self, bucket, path, deadline):
        self.reads += 1
        yield self.data[path]


reader_calls = []


def recording_reader(image, data, timeout):
    reader_calls.append(hashlib.sha256(data).hexdigest())
    return json.dumps(text_reader.extract(data, "text/plain")).encode()


pdf_broker._run_container = text_broker._run_container = xlsx_broker._run_container = recording_reader
storage, control = Storage(), Control()


def seed():
    psql("""
INSERT INTO auth.users(id,email) VALUES (:'owner','scan-e2e@qa.invalid');
INSERT INTO public.organizations(id,name,organization_type,status) VALUES (:'org','Synthetic scan e2e','provider_company','active');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES (:'org',:'owner','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,subject,source_system,source_thread_id,source_message_id)
VALUES (:'op',:'org','Synthetic scan e2e','gmail','thread-e2e','source-e2e');
""", org=ORG, owner=OWNER, op=OP)


def document(n, mime):
    data = ("Objeto: Servicio ficticio %d\nAlcance: Revision sintetica\n" % n).encode()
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


def broker_for(mime):
    fixtures = {hashlib.sha256(d).hexdigest() for d in storage.data.values()}
    if mime == pdf_broker.MIME:
        return pdf_broker.PdfQABroker(control, storage, "unused", fixtures), pdf_broker.PARSER, pdf_broker.CONFIG
    if mime == xlsx_broker.MIME:
        return xlsx_broker.XlsxQABroker(control, storage, "unused", fixtures), xlsx_broker.PARSER, xlsx_broker.CONFIG
    built = text_broker.TextQABroker(control, storage, "unused", fixtures, mime)
    return built, built.parser, built.config


def enqueue(item, mime, request):
    broker, parser, config = broker_for(mime)
    job = json.loads(psql(
        "SELECT public.romax_extract_enqueue(:'org',:'op',:'owner',:'doc',:'parser',:'config',:'request',true,false);",
        "service_role", org=ORG, op=OP, owner=OWNER, doc=item["doc"], parser=parser, config=config,
        request=uid(request)))["job_id"]
    return broker, Scope(ORG, OP, item["doc"], job)


def record(item, verdict="clean", role="romax_scanner", ok=True):
    return psql("SELECT public.romax_scan_record(:'org',:'op',:'doc',:'hash',:size,:'verdict','1.4.0','100',now());",
                role, ok, org=ORG, op=OP, doc=item["doc"], hash=item["hash"], size=item["size"], verdict=verdict)


def blocked(broker, scope, expected, label):
    before = (storage.reads, len(reader_calls))
    try:
        broker.execute(scope, enabled=True)
    except Refused as exc:
        assert expected in str(exc), (label, str(exc))
    else:
        raise AssertionError(label + ": the claim was accepted")
    assert (storage.reads, len(reader_calls)) == before, label + ": the file was read"
    print("PASS", label)


def main():
    seed()
    psql("GRANT romax_scanner TO postgres;")  # this throwaway database only
    try:
        request = 1000
        for n, mime in enumerate((pdf_broker.MIME, xlsx_broker.MIME, text_broker.DOCX, text_broker.TXT)):
            item = document(n, mime)
            request += 1
            blocked(*enqueue(item, mime, request), "Current scan receipt required", "no receipt: " + mime)

        other, target = document(10, text_broker.TXT), document(11, text_broker.TXT)
        record(other)
        blocked(*enqueue(target, text_broker.TXT, 1010), "Current scan receipt required", "receipt of another file")

        expired = document(12, text_broker.TXT)
        psql("""INSERT INTO romax_scan_private.receipts(organization_id,opportunity_id,attachment_id,source_attempt_id,source_hash,source_size,verdict,engine_version,database_version,database_published_at)
VALUES (:'org',:'op',:'doc',:'attempt',:'hash',:size,'clean','1.4.0','90',now()-interval '49 hours');""",
             org=ORG, op=OP, doc=expired["doc"], attempt=expired["attempt"], hash=expired["hash"], size=expired["size"])
        blocked(*enqueue(expired, text_broker.TXT, 1012), "Current scan receipt required", "expired receipt")

        infected = document(13, text_broker.TXT)
        record(infected)
        record(infected, "infected")
        blocked(*enqueue(infected, text_broker.TXT, 1013), "Source blocked by antivirus", "detection")

        denied = document(14, text_broker.TXT)
        for role in ("service_role", "authenticated", "anon"):
            assert "permission denied" in record(denied, role=role, ok=False), role
        broker, scope = enqueue(denied, text_broker.TXT, 1014)
        for role in ("authenticated", "anon", "romax_scanner"):
            assert "permission denied" in psql("SELECT public.romax_extract_claim(:'org',:'op',:'job');", role, False,
                                               org=ORG, op=OP, job=scope.job), role
        blocked(broker, scope, "Current scan receipt required", "permissions")

        changed = document(15, text_broker.TXT)
        record(changed)
        broker, scope = enqueue(changed, text_broker.TXT, 1015)
        storage.data[changed["path"]] = changed["data"].replace(b"ficticio", b"alterado")
        calls = len(reader_calls)
        broker.execute(scope, enabled=True)
        assert len(reader_calls) == calls, "a modified file reached the reader"
        assert psql("SELECT status||':'||error_code FROM romax_extract_private.jobs WHERE id=:'job';",
                    job=scope.job) == "failed:source_changed"
        print("PASS modified file")

        good = document(16, text_broker.TXT)
        record(good)
        broker, scope = enqueue(good, text_broker.TXT, 1016)
        assert broker.execute(scope, enabled=True)["status"] == "succeeded"
        assert reader_calls == [good["hash"]], "only the certified bytes may ever be read"
        assert int(psql("SELECT count(*) FROM romax_extract_private.evidence_blocks e JOIN romax_extract_private.runs r ON r.id=e.run_id WHERE r.job_id=:'job';", job=scope.job)) > 0
        print("PASS certified file is read and published")
    finally:
        psql("REVOKE romax_scanner FROM postgres;")
    print("ROMAX_SCAN_GATE_E2E=PASS")


if __name__ == "__main__":
    main()
